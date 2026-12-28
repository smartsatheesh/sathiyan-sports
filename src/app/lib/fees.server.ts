import { createHmac, timingSafeEqual } from "crypto";
import { SITE_URL as PUBLIC_SITE_URL } from "./site";
import { siteUrlFor } from "./tenant";
import { isDefaultClub } from "./clubs";
import mongoose from "mongoose";
import { connectToMongoose } from "@/app/server/mongodb";
import Subscription from "@/app/models/Subscription";
import User from "@/app/models/User";
import Payment from "@/app/models/Payment";
import { getClubSettings, getPublicClub } from "@/app/lib/clubs.server";
import { clubFilter, clubOf, DEFAULT_CLUB } from "@/app/lib/clubs";
import { PaymentError, submitPaymentProof } from "@/app/lib/payments.server";
import { getISTDayStart, getISTTodayStart, toISTDateString } from "@/app/lib/istDate";
import { daysBetweenYmd, isYmd, nextPeriodStartYmd, periodEndYmd } from "@/app/lib/feePeriod";
import {
  calculateMembershipPrice,
  feeCategoryLabel,
  programFor,
  programLabel,
  SiteSettings,
  SUBSCRIPTION_MONTHS,
  SubscriptionType,
} from "@/app/lib/pricing";
import { accountReceiver, champTypeLabel, memberCategory, receiverFor } from "@/app/lib/categories";
import { normalizeUtr, isValidUtr } from "@/app/lib/upi";
import { latestPaidTill, syncUserFeeStatus } from "@/app/lib/feeStatus.server";

// Membership fees are stored as one Subscription document per paid period.
// "Paid till" = latest endDate (inclusive) of a Paid period; a member is due once that day passes.
// Periods follow calendar months (lib/feePeriod.ts) but every date is admin-editable.

export const SITE_URL = process.env.NEXTAUTH_URL?.replace(/\/$/, "") || PUBLIC_SITE_URL;
const DAY = 24 * 60 * 60 * 1000;
const DUE_SOON_DAYS = 7;
// Overdue longer than this is treated as "probably left" and kept out of the Due list
export const LAPSED_AFTER_DAYS = 45;

export const MONTHS_TO_TYPE: Record<number, SubscriptionType> = {
  1: "monthly",
  3: "quarterly",
  6: "half yearly",
  12: "yearly",
};

export type FeeState = "overdue" | "lapsed" | "due_soon" | "paid" | "awaiting_verification" | "never_paid";

export interface FeeMember {
  userId: string;
  champId: string;
  name: string;
  mobile: string;
  /** Champion type exactly as registered: kids / adult / veteran / ladies */
  champType: string;
  /** "Kids" / "Adult" / "Veteran" / "Ladies" as registered — the fee board's filter and label */
  champTypeLabel: string;
  /** "Kids" / "Ladies" / "Veteran" / "Adult" — who pays which price (women registered as adults pay the ladies rate) */
  categoryLabel: string;
  /** A woman registered as adult or veteran: billed at the ladies rate */
  ladiesRate: boolean;
  /** Preferred sport exactly as registered */
  sport: string;
  /** "Football · Kids" — the app-wide category name (lib/categories.ts) */
  category: string;
  program: string;
  gender: string;
  /** The member's negotiated monthly fee, when the owner has set one (else null: programme price applies) */
  customFee: number | null;
  paidTill: string | null;
  /** "YYYY-MM-DD" the next fee is due: the day after paid-till (fees run 1st to month end, so usually the 1st) */
  dueOn: string | null;
  nextStart: string; // "YYYY-MM-DD" the next period would start on by default
  daysLeft: number | null; // days until paid-till (negative = past)
  daysToDue: number | null; // days until the due date (negative = days overdue)
  state: FeeState;
  monthlyFee: number;
  planFees: Record<number, number>; // months -> price
  lastAmount: number | null;
  lastPaidOn: string | null;
  /** Who took the latest payment (null for periods recorded before the field existed) */
  lastReceivedBy: string | null;
  feeReminderAt: string | null;
  payLink: string;
}

// ----- pay-link tokens (let a member pay without logging in) -----

function sign(userId: string): string {
  const secret = process.env.NEXTAUTH_SECRET;
  if (!secret) throw new Error("NEXTAUTH_SECRET is not set");
  return createHmac("sha256", secret).update(`fee:${userId}`).digest("hex").slice(0, 20);
}

export function payTokenFor(userId: string): string {
  return `${userId}.${sign(userId)}`;
}

export function userIdFromPayToken(token: string): string | null {
  const [userId, sig] = String(token || "").split(".");
  if (!userId || !sig || !mongoose.isValidObjectId(userId)) return null;
  const expected = Buffer.from(sign(userId));
  const given = Buffer.from(sig);
  return expected.length === given.length && timingSafeEqual(expected, given) ? userId : null;
}

// "?v=" only changes the address WhatsApp caches its link preview under: bump it when the logo
// or the preview text changes, so reminders stop showing the old picture. The page ignores it.
const PAY_LINK_PREVIEW_VERSION = 2;
export const payLinkFor = (userId: string, club?: string | null) =>
  `${isDefaultClub(club) ? SITE_URL : siteUrlFor(club)}/pay/${payTokenFor(userId)}?v=${PAY_LINK_PREVIEW_VERSION}`;

// ----- pricing helpers -----

/** The member's fee for `months`: their negotiated monthly fee if they have one, else the programme price. */
export function feeFor(settings: SiteSettings, user: any, months: number, opts: { standard?: boolean } = {}): number {
  return calculateMembershipPrice(settings, {
    monthlyFee: opts.standard ? null : user.monthlyFee,
    champType: user.champType || "adult",
    preferredSport: user.preferredSport,
    coachingProgram: user.coachingProgram,
    gender: user.gender,
    preferredTimeSlot: user.preferredTimeSlot,
    subscriptionType: MONTHS_TO_TYPE[months] || "monthly",
    mode: user.mode,
  });
}

/** Where the next period should start, given the current paid-till date (IST day start). */
export function nextPeriodStart(paidTill: Date | null): Date {
  const ymd = nextPeriodStartYmd(paidTill ? toISTDateString(paidTill) : null, toISTDateString(new Date()));
  return getISTDayStart(ymd);
}

/** Default end of a period: the last day of its final calendar month (IST day start). */
export function periodEnd(start: Date, months: number): Date {
  return getISTDayStart(periodEndYmd(toISTDateString(start), months));
}

/** A "YYYY-MM-DD" from the admin → IST day start, or a clear error. */
function parseDay(value: unknown, label: string): Date {
  if (!isYmd(value)) throw new PaymentError(`${label} must be a date`);
  return getISTDayStart(value);
}

/** A "received by" name from the admin: trimmed, at most 60 characters, "" when missing. */
const cleanName = (v: unknown) => String(v ?? "").trim().slice(0, 60);

function checkRange(start: Date, end: Date) {
  const days = daysBetweenYmd(toISTDateString(start), toISTDateString(end));
  if (days < 0) throw new PaymentError("The period must end on or after the day it starts");
  if (days > 400) throw new PaymentError("A period cannot be longer than a year");
}

// ----- the fee board -----

export interface FeeBoard {
  members: FeeMember[];
  collectedThisMonth: number;
  /** This month's collections per receiver, biggest first ("Not recorded" for older periods) */
  collectedBy: { name: string; total: number }[];
  /** Names offered in the "Received by" field (Settings → Money → people) */
  people: string[];
  /** Who receives when the signed-in account is not one of the people (Settings → Money) */
  defaultReceiver: string;
  /** Every receiver seen in the club's paid periods, for the filter */
  receivers: string[];
  /** Every fee payment taken this month (by payment date), newest first */
  monthPayments: { userId: string; amount: number; receivedBy: string | null; paidOn: string | null }[];
}

/** Fee board for one club (each club has its own members, prices and collections). */
export async function getFeeBoard(club: string = DEFAULT_CLUB): Promise<FeeBoard> {
  await connectToMongoose();
  const settings = await getClubSettings(club);
  const today = getISTTodayStart();

  const users = await (User.find as any)({ role: "customer", subscribed: { $in: ["yes", "Yes"] }, ...clubFilter(club) })
    .select("champId name mobile phone champType preferredSport coachingProgram gender preferredTimeSlot mode feeReminderAt monthlyFee")
    .lean();
  // Periods are matched by member, so Sathiyan's older periods (no club field) still count
  const userIds = users.map((u: any) => u._id);

  const latestPaid = await (Subscription.aggregate as any)([
    { $match: { paymentStatus: "Paid", userId: { $in: userIds } } },
    { $sort: { endDate: -1 } },
    {
      $group: {
        _id: "$userId",
        paidTill: { $first: "$endDate" },
        lastAmount: { $first: "$amount" },
        lastPaidOn: { $first: "$lastPaymentDate" },
        lastReceivedBy: { $first: "$receivedBy" },
      },
    },
  ]);
  const paidByUser = new Map<string, any>(latestPaid.map((r: any) => [String(r._id), r]));

  // Members who have submitted a UPI proof we haven't checked yet
  const awaiting = await (Payment.find as any)({ kind: "subscription", status: "submitted" }).select("refId").lean();
  const awaitingSubs = await (Subscription.find as any)({ _id: { $in: awaiting.map((p: any) => p.refId) } })
    .select("userId")
    .lean();
  const awaitingUsers = new Set(awaitingSubs.map((s: any) => String(s.userId)));

  const members: FeeMember[] = users.map((u: any) => {
    const id = String(u._id);
    const paid = paidByUser.get(id);
    // compare calendar days, so older periods saved at UTC midnight still count exactly
    const paidTill: Date | null = paid?.paidTill ? getISTDayStart(new Date(paid.paidTill)) : null;
    const daysLeft = paidTill ? Math.round((paidTill.getTime() - today.getTime()) / DAY) : null;
    // The fee is due the day after the paid period ends (the 1st for calendar-month periods):
    // "due today" on the 1st, overdue from the 2nd
    const daysToDue = daysLeft === null ? null : daysLeft + 1;

    let state: FeeState;
    if (awaitingUsers.has(id)) state = "awaiting_verification";
    else if (!paidTill) state = "never_paid";
    else if (daysToDue! < -LAPSED_AFTER_DAYS) state = "lapsed";
    else if (daysToDue! < 0) state = "overdue";
    else if (daysToDue! <= DUE_SOON_DAYS) state = "due_soon";
    else state = "paid";

    return {
      userId: id,
      champId: u.champId || "",
      name: u.name || "",
      mobile: u.mobile || u.phone || "",
      champType: u.champType || "adult",
      champTypeLabel: champTypeLabel(u.champType),
      categoryLabel: feeCategoryLabel(u.champType, u.gender),
      ladiesRate: feeCategoryLabel(u.champType, u.gender) === "Ladies" && (u.champType || "adult") !== "ladies",
      sport: u.preferredSport || "",
      category: memberCategory(u.preferredSport, u.champType),
      program: programLabel(programFor(settings, u), u.champType),
      gender: u.gender || "",
      customFee: u.monthlyFee > 0 ? u.monthlyFee : null,
      paidTill: paidTill ? paidTill.toISOString() : null,
      dueOn: paidTill ? toISTDateString(new Date(paidTill.getTime() + DAY)) : null,
      nextStart: toISTDateString(nextPeriodStart(paidTill)),
      daysLeft,
      daysToDue,
      state,
      monthlyFee: feeFor(settings, u, 1),
      planFees: { 1: feeFor(settings, u, 1), 3: feeFor(settings, u, 3), 6: feeFor(settings, u, 6), 12: feeFor(settings, u, 12) },
      lastAmount: paid?.lastAmount ?? null,
      lastPaidOn: paid?.lastPaidOn ? new Date(paid.lastPaidOn).toISOString() : null,
      lastReceivedBy: paid?.lastReceivedBy || null,
      feeReminderAt: u.feeReminderAt ? new Date(u.feeReminderAt).toISOString() : null,
      payLink: payLinkFor(id, club),
    };
  });

  const monthStart = getISTDayStart(`${toISTDateString(today).slice(0, 7)}-01`);
  const monthMatch = { paymentStatus: "Paid", lastPaymentDate: { $gte: monthStart }, userId: { $in: userIds } };
  const [monthPaid, collected, byReceiver, receivers] = await Promise.all([
    // every payment taken this month, so the page can total them by champion type, sport and receiver
    (Subscription.find as any)(monthMatch).select("userId amount receivedBy lastPaymentDate").sort({ lastPaymentDate: -1 }).lean(),
    (Subscription.aggregate as any)([{ $match: monthMatch }, { $group: { _id: null, total: { $sum: "$amount" } } }]),
    (Subscription.aggregate as any)([
      { $match: monthMatch },
      { $group: { _id: { $ifNull: ["$receivedBy", "Not recorded"] }, total: { $sum: "$amount" } } },
      { $sort: { total: -1, _id: 1 } },
    ]),
    (Subscription.distinct as any)("receivedBy", { paymentStatus: "Paid", userId: { $in: userIds }, receivedBy: { $type: "string", $ne: "" } }),
  ]);

  return {
    members,
    monthPayments: monthPaid.map((p: any) => ({
      userId: String(p.userId),
      amount: Number(p.amount) || 0,
      receivedBy: p.receivedBy ? String(p.receivedBy) : null,
      paidOn: p.lastPaymentDate ? new Date(p.lastPaymentDate).toISOString() : null,
    })),
    collectedThisMonth: collected[0]?.total || 0,
    collectedBy: byReceiver.map((r: any) => ({ name: String(r._id), total: Number(r.total) || 0 })),
    people: settings.expenses.people,
    defaultReceiver: settings.expenses.defaultReceiver,
    receivers: (receivers as string[]).map(String).sort(),
  };
}

export async function getMemberHistory(userId: string) {
  await connectToMongoose();
  return (Subscription.find as any)({ userId })
    .select("subscriptionType amount startDate endDate paymentStatus status paymentMethod transactionId lastPaymentDate notes receivedBy")
    .sort({ startDate: -1 })
    .limit(24)
    .lean();
}

// ----- creating periods -----

async function buildPeriod(user: any, months: number, amount: number, startDate?: Date, endDate?: Date) {
  const type = MONTHS_TO_TYPE[months];
  if (!type) throw new PaymentError("Choose 1, 3, 6 or 12 months");
  const prevCount = await (Subscription.countDocuments as any)({ userId: user._id });
  const start = startDate || nextPeriodStart(await latestPaidTill(String(user._id)));
  const end = endDate || periodEnd(start, SUBSCRIPTION_MONTHS[type]);
  checkRange(start, end);

  return {
    userId: user._id,
    club: clubOf(user),
    champId: user.champId,
    userName: user.name,
    userEmail: user.email || "not-provided",
    userMobile: user.mobile || user.phone || "not-provided",
    subscriptionType: type,
    mode: user.mode === "flexible" ? "flexible" : "fixed",
    amount,
    duration: SUBSCRIPTION_MONTHS[type],
    startDate: start,
    endDate: end,
    nextDueDate: end,
    preferredSport: user.preferredSport,
    preferredTimeSlot: user.preferredTimeSlot,
    subscriptionPeriodId: `${user.champId}-${Date.now()}`,
    isRenewal: prevCount > 0,
    renewalNumber: prevCount + 1,
    createdBy: user._id,
  };
}

/**
 * Who took the money, as one of the names in Settings → Money → people, so the tally never
 * splits one person across two spellings ("Sasikumar" the account vs "Sasi" on the list). A
 * typed name must be on Sathiyan's list; with nothing typed it is the signed-in staff member's
 * own name on the list, else the fallback from Settings (Sasi unless changed, "Staff" when that
 * name is not listed). Partner clubs keep free text (their list may be empty).
 */
function resolveReceiver(typed: string | undefined, adminName: string, money: { people: string[]; defaultReceiver?: string }, club: string): string {
  const people = money.people;
  const name = cleanName(typed);
  if (!isDefaultClub(club)) return name || adminName;
  if (name) {
    const person = receiverFor(name, people);
    if (!person) throw new PaymentError(`Choose who received the money: ${people.join(", ")}`);
    return person;
  }
  return accountReceiver(adminName, people, money.defaultReceiver);
}

/** Admin records a fee collected at the desk (cash or UPI already received). */
export async function recordFeePayment(opts: {
  userId: string;
  months: number;
  amount?: number;
  method: "cash" | "upi";
  utr?: string;
  /** "YYYY-MM-DD" IST; defaults to the day after paid-till (or the 1st of this month) */
  startDate?: string;
  /** "YYYY-MM-DD" IST; defaults to the last day of the plan's final month */
  endDate?: string;
  /** "YYYY-MM-DD" IST the money was actually received; defaults to today */
  paidOn?: string;
  adminName: string;
  /** Who took the money: a name from Settings → Money → people; defaults to the admin recording it */
  receivedBy?: string;
  /** Club the admin is acting for; members of other clubs are refused. */
  club: string;
}) {
  await connectToMongoose();
  const user = await (User.findById as any)(opts.userId).lean();
  if (!user || clubOf(user) !== opts.club) throw new PaymentError("Member not found", 404);

  const settings = await getClubSettings(opts.club);
  const amount = Number.isFinite(opts.amount) && opts.amount! >= 0 ? opts.amount! : feeFor(settings, user, opts.months);

  let utr: string | undefined;
  if (opts.method === "upi" && opts.utr) {
    utr = normalizeUtr(opts.utr);
    if (!isValidUtr(utr)) throw new PaymentError("UTR must be 12 digits");
    if (await (Payment.exists as any)({ utr })) throw new PaymentError("This UPI reference number has already been used", 409);
  }

  const period = await buildPeriod(
    user,
    opts.months,
    amount,
    opts.startDate ? parseDay(opts.startDate, "Period start") : undefined,
    opts.endDate ? parseDay(opts.endDate, "Period end") : undefined
  );
  const paidOn = opts.paidOn ? parseDay(opts.paidOn, "Payment date") : new Date();
  const receivedBy = resolveReceiver(opts.receivedBy, opts.adminName, settings.expenses, opts.club);
  const sub = await (Subscription.create as any)({
    ...period,
    paymentStatus: "Paid",
    status: "active",
    paymentMethod: opts.method === "upi" ? "UPI" : "Cash",
    transactionId: utr,
    lastPaymentDate: paidOn,
    receivedBy,
    notes: receivedBy === opts.adminName ? `Recorded by ${opts.adminName}` : `Received by ${receivedBy}, recorded by ${opts.adminName}`,
    updatedBy: user._id,
  });

  // Audit trail alongside customer-submitted UPI payments
  await (Payment.create as any)({
    kind: "subscription",
    refId: sub._id,
    club: opts.club,
    reference: user.champId,
    payerName: user.name,
    payerPhone: user.mobile || user.phone || "",
    amount,
    method: opts.method,
    utr,
    status: "confirmed",
    decidedBy: opts.adminName,
    decidedAt: paidOn,
    note: `Received by ${receivedBy}`,
  });

  await (Subscription.updateMany as any)(
    { userId: user._id, _id: { $ne: sub._id }, status: "active", endDate: { $lte: sub.startDate } },
    { status: "expired" }
  );
  if (String(user.subscribed || "").toLowerCase() !== "yes") {
    await (User.findByIdAndUpdate as any)(user._id, { subscribed: "yes" });
  }
  await rememberNegotiatedFee(user, settings, sub.startDate, sub.endDate, amount);
  await syncUserFeeStatus(String(user._id));
  return sub;
}

/**
 * The owner negotiates fees per member. When a payment for exactly one calendar month is recorded
 * (or corrected) at an amount other than the programme price, that amount becomes the member's
 * monthly fee, so reminders and the pay link ask for it from then on. Recording the standard
 * amount again clears the negotiated fee. Longer plans and part-month periods never change it.
 */
async function rememberNegotiatedFee(user: any, settings: SiteSettings, start: Date, end: Date, amount: number) {
  const s = toISTDateString(start);
  const e = toISTDateString(end);
  const oneMonth = s.slice(8) === "01" && periodEndYmd(s, 1) === e;
  if (!oneMonth || !Number.isFinite(amount) || amount <= 0) return;
  const standard = feeFor(settings, user, 1, { standard: true });
  const wanted = amount === standard ? null : amount;
  if ((user.monthlyFee || null) === wanted) return;
  await (User.findByIdAndUpdate as any)(user._id, wanted ? { monthlyFee: wanted } : { $unset: { monthlyFee: "" } });
}

/** Owner sets (or clears, with null) a member's negotiated monthly fee from the fee board. */
export async function setMemberFee(userId: string, club: string, fee: number | null) {
  await connectToMongoose();
  const user = await (User.findById as any)(userId).lean();
  if (!user || clubOf(user) !== club) throw new PaymentError("Member not found", 404);
  if (fee !== null && (!Number.isFinite(fee) || fee < 0 || fee > 1_000_000)) throw new PaymentError("Fee must be 0 or more");
  await (User.findByIdAndUpdate as any)(userId, fee ? { monthlyFee: fee } : { $unset: { monthlyFee: "" } });
}

/**
 * Admin corrects a recorded period: dates (members who joined mid-month, months entered late),
 * amount, how it was paid and when. The audit Payment row, if any, follows the amount/method.
 */
export async function editFeePeriod(opts: {
  userId: string;
  subscriptionId: string;
  startDate: string;
  endDate: string;
  amount: number;
  method: "cash" | "upi";
  paidOn?: string;
  adminName: string;
  /** Who took the money; left as it is when missing */
  receivedBy?: string;
}) {
  await connectToMongoose();
  const sub = await (Subscription.findOne as any)({ _id: opts.subscriptionId, userId: opts.userId });
  if (!sub) throw new PaymentError("Period not found", 404);

  const start = parseDay(opts.startDate, "Period start");
  const end = parseDay(opts.endDate, "Period end");
  checkRange(start, end);
  if (!Number.isFinite(opts.amount) || opts.amount < 0) throw new PaymentError("Amount must be 0 or more");

  // Older periods predate some schema rules (no subscriptionPeriodId, odd legacy values), so a
  // full-document save would fail validation on fields the admin never touched. Update only the
  // fields being corrected, and fill in a missing subscriptionPeriodId while we are here.
  const $set: Record<string, any> = {
    startDate: start,
    endDate: end,
    nextDueDate: end,
    amount: opts.amount,
    paymentMethod: opts.method === "upi" ? "UPI" : "Cash",
    notes: `${sub.notes ? `${sub.notes}. ` : ""}Edited by ${opts.adminName} on ${toISTDateString(new Date())}`,
    updatedAt: new Date(),
  };
  if (opts.paidOn) $set.lastPaymentDate = parseDay(opts.paidOn, "Payment date");
  // an untouched older name is kept as it is; a changed one must be on the list
  const typedReceiver = cleanName(opts.receivedBy);
  const receivedBy = !typedReceiver || typedReceiver === sub.receivedBy
    ? typedReceiver
    : resolveReceiver(typedReceiver, opts.adminName, (await getClubSettings(sub.club || DEFAULT_CLUB)).expenses, sub.club || DEFAULT_CLUB);
  if (receivedBy) $set.receivedBy = receivedBy;
  if (!sub.subscriptionPeriodId) $set.subscriptionPeriodId = `legacy-${sub._id}`;
  await (Subscription.updateOne as any)({ _id: sub._id }, { $set });
  Object.assign(sub, $set);
  const user = await (User.findById as any)(opts.userId).lean();
  if (user) await rememberNegotiatedFee(user, await getClubSettings(clubOf(user)), start, end, opts.amount);

  await (Payment.updateMany as any)(
    { kind: "subscription", refId: sub._id, status: "confirmed" },
    { amount: opts.amount, method: opts.method, ...(receivedBy && { note: `Received by ${receivedBy}` }) }
  );
  await syncUserFeeStatus(opts.userId);
  return sub;
}

// ----- the payment recorded for a member, as the member editor sees it -----

export interface RecordedFee {
  id: string;
  amount: number;
  /** the day the money came in, "YYYY-MM-DD" (India) */
  paidOn: string | null;
  startDate: string;
  endDate: string;
  receivedBy: string;
}

/**
 * The payment an edit of the member may also change: the member's latest paid period, while it
 * is still running or its money came in this month. Older payments are history — they stay as
 * they are whatever is edited on the member (the fee board corrects those).
 */
export async function recordedFeeOf(userId: string): Promise<RecordedFee | null> {
  if (!mongoose.isValidObjectId(userId)) return null;
  await connectToMongoose();
  const latest = await (Subscription.findOne as any)({ userId, paymentStatus: "Paid" })
    .sort({ endDate: -1 })
    .select("amount startDate endDate lastPaymentDate receivedBy")
    .lean();
  if (!latest) return null;
  const today = getISTTodayStart();
  const running = latest.endDate && new Date(latest.endDate).getTime() >= today.getTime();
  const paidOn = latest.lastPaymentDate ? toISTDateString(latest.lastPaymentDate) : null;
  const paidThisMonth = Boolean(paidOn) && paidOn!.slice(0, 7) === toISTDateString(today).slice(0, 7);
  if (!running && !paidThisMonth) return null;
  return {
    id: String(latest._id),
    amount: Number(latest.amount) || 0,
    paidOn,
    startDate: toISTDateString(latest.startDate),
    endDate: toISTDateString(latest.endDate),
    receivedBy: String(latest.receivedBy || ""),
  };
}

/**
 * Remove one period of a member: an entry made by mistake, or a fee recorded as paid that was
 * never paid. The member's own fields follow — with no paid period left the member is "not paid
 * yet" again, so a later edit of the member cannot bring the payment back.
 */
export async function removeFeePeriod(userId: string, subscriptionId: string, opts: { paidOnly?: boolean } = {}) {
  await connectToMongoose();
  if (!mongoose.isValidObjectId(userId) || !mongoose.isValidObjectId(subscriptionId)) return null;
  const removed = await (Subscription.findOneAndDelete as any)({
    _id: subscriptionId,
    userId,
    ...(opts.paidOnly && { paymentStatus: "Paid" }),
  });
  if (!removed) return null;
  if (await latestPaidTill(userId)) await syncUserFeeStatus(userId);
  else if (removed.paymentStatus === "Paid") {
    await (User.findByIdAndUpdate as any)(userId, { hasActiveSubscription: false, paymentStatus: "pending" });
  }
  return removed;
}

/** The owner changes the amount of a recorded payment from the member editor; the audit Payment row follows. */
export async function changeFeeAmount(opts: { userId: string; subscriptionId: string; amount: number; adminName: string }) {
  await connectToMongoose();
  if (!Number.isFinite(opts.amount) || opts.amount < 0) throw new PaymentError("Amount must be 0 or more");
  if (!mongoose.isValidObjectId(opts.userId) || !mongoose.isValidObjectId(opts.subscriptionId)) throw new PaymentError("Payment not found", 404);
  const sub = await (Subscription.findOne as any)({ _id: opts.subscriptionId, userId: opts.userId, paymentStatus: "Paid" });
  if (!sub) throw new PaymentError("Payment not found", 404);
  const amount = Math.round(opts.amount);
  const before = Number(sub.amount) || 0;
  if (before === amount) return { before, amount };
  // a targeted update, as in editFeePeriod: older periods fail full-document validation
  await (Subscription.updateOne as any)(
    { _id: sub._id },
    {
      $set: {
        amount,
        notes: `${sub.notes ? `${sub.notes}. ` : ""}Amount changed from ₹${before} to ₹${amount} by ${opts.adminName || "the owner"} on ${toISTDateString(new Date())}`,
        updatedAt: new Date(),
        ...(!sub.subscriptionPeriodId && { subscriptionPeriodId: `legacy-${sub._id}` }),
      },
    }
  );
  await (Payment.updateMany as any)({ kind: "subscription", refId: sub._id, status: "confirmed" }, { amount });
  const user = await (User.findById as any)(opts.userId).lean();
  if (user) await rememberNegotiatedFee(user, await getClubSettings(clubOf(user)), sub.startDate, sub.endDate, amount);
  return { before, amount };
}

/** Member pays online: create a pending period and attach their UPI proof. */
export async function submitMemberFee(userId: string, months: number, rawUtr: string) {
  await connectToMongoose();
  const utr = normalizeUtr(rawUtr);
  if (!isValidUtr(utr)) throw new PaymentError("Please enter the 12-digit UPI reference number (UTR) from your payment app");
  if (await (Payment.exists as any)({ utr })) throw new PaymentError("This UPI reference number has already been used", 409);

  const user = await (User.findById as any)(userId).lean();
  if (!user) throw new PaymentError("Member not found", 404);

  const settings = await getClubSettings(clubOf(user));
  const amount = feeFor(settings, user, months);
  const period = await buildPeriod(user, months, amount);
  const sub = await (Subscription.create as any)({
    ...period,
    paymentStatus: "Pending",
    status: "pending",
    paymentMethod: "UPI",
    notes: "Paid online by member, awaiting verification",
  });

  try {
    return await submitPaymentProof("subscription", String(sub._id), utr);
  } catch (err) {
    await (Subscription.findByIdAndDelete as any)(sub._id);
    throw err;
  }
}

export async function getMemberFeeSummary(userId: string) {
  await connectToMongoose();
  const user = await (User.findById as any)(userId)
    .select("name champId champType gender preferredTimeSlot mode subscribed preferredSport coachingProgram club monthlyFee")
    .lean();
  if (!user) return null;

  const club = await getPublicClub(clubOf(user));
  const settings = await getClubSettings(clubOf(user));
  const paidTill = await latestPaidTill(userId);
  const pending = await (Subscription.findOne as any)({ userId, status: "pending", paymentStatus: "Pending" }).select("_id amount").lean();
  const awaiting = pending ? await (Payment.exists as any)({ kind: "subscription", refId: pending._id, status: "submitted" }) : null;
  const nextStart = nextPeriodStart(paidTill);

  return {
    firstName: String(user.name || "").split(" ")[0],
    subscribed: String(user.subscribed || "").toLowerCase() === "yes",
    champId: user.champId,
    champType: user.champType || "adult",
    champTypeLabel: champTypeLabel(user.champType),
    categoryLabel: feeCategoryLabel(user.champType, user.gender),
    sport: user.preferredSport || "",
    program: programLabel(programFor(settings, user), user.champType),
    paidTill: paidTill ? paidTill.toISOString() : null,
    nextStart: nextStart.toISOString(),
    awaitingVerification: Boolean(awaiting),
    options: [1, 3, 6, 12].map((m) => ({ months: m, amount: feeFor(settings, user, m), endDate: periodEnd(nextStart, m).toISOString() })),
    // fees go to the member's own club
    club: club ? { slug: club.slug, name: club.name, upi: club.upi, whatsappNumber: club.whatsappNumber } : null,
  };
}
