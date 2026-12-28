import { connectToMongoose } from "@/app/server/mongodb";
import Payment from "@/app/models/Payment";
import Booking from "@/app/models/Booking";
import Subscription from "@/app/models/Subscription";
import Player from "@/app/models/Player";
import Tournament from "@/app/models/Tournament";
import { findBlockingConflicts } from "@/app/lib/bookingConflicts";
import { getISTDayStart, getISTTodayStart } from "@/app/lib/istDate";
import { getClubSettings } from "@/app/lib/clubs.server";
import { accountReceiver } from "@/app/lib/categories";
import { normalizeUtr, isValidUtr } from "@/app/lib/upi";
import { syncUserFeeStatus } from "@/app/lib/feeStatus.server";
import { DEFAULT_CLUB } from "@/app/lib/clubs";

export type PaymentKind = "booking" | "subscription" | "tournament";

export class PaymentError extends Error {
  constructor(message: string, public status = 400) {
    super(message);
  }
}

interface Target {
  amount: number;
  reference: string;
  payerName: string;
  payerPhone: string;
  alreadyPaid: boolean;
  club?: string; // membership fees belong to the member's club
}

/** A booking plus the other courts booked with it (multi-court checkout), cancelled ones aside. */
async function bookingGroup(booking: any): Promise<any[]> {
  if (!booking.groupRef) return [booking];
  const members = await (Booking.find as any)({ groupRef: booking.groupRef, bookingStatus: { $ne: "cancelled" } });
  return members.length ? members : [booking];
}

// The amount always comes from the stored record, never from the browser.
async function loadTarget(kind: PaymentKind, refId: string): Promise<Target> {
  if (kind === "booking") {
    const b = await (Booking.findById as any)(refId).lean();
    if (!b) throw new PaymentError("Booking not found", 404);
    // a multi-court booking is paid as one: the amount is the sum of its courts
    const group = await bookingGroup(b);
    return {
      amount: group.reduce((sum: number, g: any) => sum + Number(g.totalAmount || 0), 0),
      reference: b.groupRef || b.bookingReference || "",
      payerName: b.customerName || "",
      payerPhone: b.customerPhone || "",
      alreadyPaid: ["completed", "paid", "refunded"].includes(b.paymentStatus),
    };
  }
  if (kind === "subscription") {
    const s = await (Subscription.findById as any)(refId).lean();
    if (!s) throw new PaymentError("Subscription not found", 404);
    return {
      amount: Number(s.amount || 0),
      reference: s.champId || "",
      payerName: s.userName || "",
      payerPhone: s.userMobile || "",
      alreadyPaid: s.paymentStatus === "Paid",
      club: s.club || DEFAULT_CLUB,
    };
  }
  const p = await (Player.findById as any)(refId).lean();
  if (!p) throw new PaymentError("Registration not found", 404);
  const t = await (Tournament.findById as any)(p.tournamentId).select("name").lean();
  return {
    amount: Number(p.registrationFee || 0),
    reference: t?.name || "Tournament",
    payerName: p.name || "",
    payerPhone: p.phone || p.mobile || "",
    alreadyPaid: p.paymentStatus === "completed",
  };
}

async function markTargetSubmitted(kind: PaymentKind, refId: string, utr: string) {
  if (kind === "booking") {
    const b = await (Booking.findById as any)(refId).lean();
    const ids = b ? (await bookingGroup(b)).map((g: any) => g._id) : [refId];
    await (Booking.updateMany as any)(
      { _id: { $in: ids } },
      { paymentStatus: "pending_verification", paymentMethod: "upi", upiTransactionId: utr, updatedAt: new Date() }
    );
  } else if (kind === "tournament") {
    await (Player.findByIdAndUpdate as any)(refId, {
      paymentStatus: "pending_verification",
      paymentChoice: "pay_now",
      transactionId: utr,
    });
  }
  // Subscriptions keep their status until confirmed; the Payment record tracks the proof.
}

/** Customer submits a UPI reference (UTR) for something they owe. */
export async function submitPaymentProof(kind: PaymentKind, refId: string, rawUtr: string) {
  const utr = normalizeUtr(rawUtr);
  if (!isValidUtr(utr)) {
    throw new PaymentError("Please enter the 12-digit UPI reference number (UTR) from your payment app");
  }

  await connectToMongoose();
  const target = await loadTarget(kind, refId);
  if (kind === "tournament" && !(target.amount > 0)) {
    throw new PaymentError("This registration is free: there is nothing to pay", 409);
  }
  if (target.alreadyPaid) throw new PaymentError("This is already marked as paid", 409);

  const pending = await (Payment.findOne as any)({ kind, refId, status: "submitted" }).lean();
  if (pending) throw new PaymentError("A payment for this is already waiting for verification", 409);

  try {
    const payment = await (Payment.create as any)({ kind, refId, utr, ...target, method: "upi" });
    await markTargetSubmitted(kind, refId, utr);
    return payment;
  } catch (err: any) {
    if (err?.code === 11000) {
      throw new PaymentError("This UPI reference number has already been used", 409);
    }
    throw err;
  }
}

/** Admin confirms or rejects a submitted proof; confirming updates the linked record. */
export async function decidePayment(paymentId: string, action: "confirm" | "reject", adminName: string, note = "") {
  await connectToMongoose();
  const payment = await (Payment.findById as any)(paymentId);
  if (!payment) throw new PaymentError("Payment not found", 404);
  if (payment.status !== "submitted") throw new PaymentError(`Payment is already ${payment.status}`, 409);

  const refId = String(payment.refId);

  if (action === "confirm") {
    if (payment.kind === "booking") {
      const booking = await (Booking.findById as any)(refId);
      if (!booking) throw new PaymentError("Booking no longer exists", 404);

      // Confirming blocks the slots, so make sure nobody else holds any of them now
      // (every court of a multi-court booking is checked before any is confirmed)
      const group = await bookingGroup(booking);
      for (const b of group) {
        if (b.bookingStatus === "confirmed") continue;
        const id = String(b._id);
        const conflicts = [
          ...(await findBlockingConflicts(b.sport, getISTDayStart(b.date), b.timeSlots || [], b.court, id)),
          ...(b.nextDayDate ? await findBlockingConflicts(b.sport, getISTDayStart(b.nextDayDate), b.nextDayTimeSlots || [], b.court, id) : []),
        ];
        if (conflicts.length > 0) {
          const where = b.court ? ` on court ${b.court}` : "";
          throw new PaymentError(`Slot${where} is now taken by another confirmed booking. Reject or contact the customer.`, 409);
        }
      }
      // the money came in today, to whoever confirmed it (bookings are Sathiyan's)
      const money = (await getClubSettings(DEFAULT_CLUB)).expenses;
      const receiver = accountReceiver(adminName, money.people, money.defaultReceiver);
      for (const b of group) {
        b.paymentStatus = "completed";
        b.bookingStatus = "confirmed";
        b.paidOn = getISTTodayStart();
        if (!b.receivedBy && receiver) b.receivedBy = receiver;
        b.updatedAt = new Date();
        await b.save();
      }
    } else if (payment.kind === "subscription") {
      const sub = await (Subscription.findById as any)(refId);
      if (!sub) throw new PaymentError("Subscription no longer exists", 404);
      if (!sub.subscriptionPeriodId) sub.subscriptionPeriodId = `legacy-${sub._id}`; // older periods predate the field
      sub.paymentStatus = "Paid";
      sub.status = "active";
      sub.paymentMethod = "UPI";
      sub.transactionId = payment.utr;
      sub.lastPaymentDate = new Date();
      // whoever confirms the UPI payment received it, so the fee is never "Not recorded"
      if (!sub.receivedBy) {
        const club = sub.club || DEFAULT_CLUB;
        const money = (await getClubSettings(club)).expenses;
        sub.receivedBy = club === DEFAULT_CLUB ? accountReceiver(adminName, money.people, money.defaultReceiver) : adminName;
      }
      await sub.save();
      await (Subscription.updateMany as any)(
        { userId: sub.userId, _id: { $ne: sub._id }, status: "active", endDate: { $lte: sub.startDate } },
        { status: "expired" }
      );
      await syncUserFeeStatus(String(sub.userId));
    } else {
      await (Player.findByIdAndUpdate as any)(refId, { paymentStatus: "completed" });
    }
  } else {
    if (payment.kind === "booking") {
      const b = await (Booking.findById as any)(refId).lean();
      const ids = b ? (await bookingGroup(b)).map((g: any) => g._id) : [refId];
      await (Booking.updateMany as any)({ _id: { $in: ids } }, { paymentStatus: "pending", updatedAt: new Date() });
    } else if (payment.kind === "tournament") {
      await (Player.findByIdAndUpdate as any)(refId, { paymentStatus: "pending" });
    } else {
      // Member-initiated period that was never paid
      await (Subscription.updateOne as any)(
        { _id: refId, paymentStatus: "Pending" },
        { status: "cancelled", paymentStatus: "Cancelled" }
      );
    }
  }

  payment.status = action === "confirm" ? "confirmed" : "rejected";
  payment.decidedBy = adminName;
  payment.decidedAt = new Date();
  if (note) payment.note = note;
  // Free the UTR after a rejection so the customer can resubmit a corrected one
  if (action === "reject") {
    payment.rejectedUtr = payment.utr;
    payment.utr = undefined;
  }
  await payment.save();
  return payment;
}
