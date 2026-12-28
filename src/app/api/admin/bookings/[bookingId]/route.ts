import { NextRequest, NextResponse } from 'next/server';
import mongoose from 'mongoose';
import { connectToMongoose } from '@/app/server/mongodb';
import Booking from "../../../../models/Booking";
import { canManageBookings, canSeeMoney, isOwner } from '@/app/lib/roles';
import { requireRole } from '@/app/lib/roles.server';
import { getSiteSettings } from '@/app/lib/settings.server';
import { getISTDayStart, getISTTodayStart, toISTDateString } from '@/app/lib/istDate';
import { isYmd } from '@/app/lib/feePeriod';
import { accountReceiver, receiverFor } from '@/app/lib/categories';
import { bookingPayMethod, isPaidBooking } from '@/app/lib/bookingPayment';

const CRICKET_DEFAULT_SLOT = '12:00 AM - 01:00 AM';

// A coach changes slots, dates and booking status — never the money side (not sent back either)
const MONEY_FIELDS = ['totalAmount', 'decorationAmount', 'discount', 'refundAmount', 'paymentStatus', 'paymentId', 'paymentMethod', 'transactionId', 'utr', 'paidAt', 'paidOn', 'receivedBy'];

// the lists the Booking model itself allows
const allowed = (field: string): string[] => (Booking as any).schema.path(field).enumValues;
const SPORTS = allowed('sport');
const COURTS = allowed('court');
const BOOKING_STATUSES = allowed('bookingStatus');
const EVENT_TYPES = allowed('eventType');
const PAYMENT_STATUSES = allowed('paymentStatus');
const DAY_MS = 24 * 60 * 60 * 1000;

const normalizePaymentStatus = (paymentStatus?: string) => {
  if (!paymentStatus) return paymentStatus;

  const normalized = paymentStatus.toLowerCase();
  if (normalized === 'completed' || normalized === 'confirmed') {
    return 'paid';
  }

  return normalized;
};

// DELETE - Delete a specific booking
export async function DELETE(
  req: NextRequest,
  { params }: { params: { bookingId: string } }
) {
  try {
    // Deleting is the owner's job; coaches cancel instead
    const auth = await requireRole(isOwner);
    if (!auth.ok) return auth.response;

    // Connect to database
    await connectToMongoose();

    const { bookingId } = params;

    // Validate bookingId
    if (!bookingId) {
      return NextResponse.json({ message: 'Booking ID is required' }, { status: 400 });
    }

    // Find and delete the booking
    const deletedBooking = await (Booking.findByIdAndDelete as any)(bookingId);

    if (!deletedBooking) {
      return NextResponse.json({ message: 'Booking not found' }, { status: 404 });
    }

    return NextResponse.json({
      success: true,
      message: 'Booking deleted successfully',
      booking: deletedBooking
    });

  } catch (error) {
    console.error("Error deleting booking:", error);
    return NextResponse.json(
      { 
        success: false,
        message: "Error deleting booking", 
        error: error instanceof Error ? error.message : "Unknown error" 
      },
      { status: 500 }
    );
  }
}

/** A refusal the owner can act on; shown inside the edit dialog. */
class Refused extends Error {}

// PATCH - Update a specific booking. Only the fields sent are changed, and an empty choice
// (no payment method, nobody picked as receiver) is "not set", never a reason to fail the save.
//
// Money side (owner only): the amount can be changed at any time — also on a confirmed or paid
// booking, for a negotiated price — and so can the discount given on it (`discount`; the amount
// is what is paid after it). When a booking becomes paid it records `paidOn` (today unless
// given) and `receivedBy` (the signed-in owner unless given); the Money page counts it from that.
export async function PATCH(
  req: NextRequest,
  { params }: { params: { bookingId: string } }
) {
  try {
    const auth = await requireRole(canManageBookings);
    if (!auth.ok) return auth.response;

    const { bookingId } = params;
    if (!bookingId || !mongoose.isValidObjectId(bookingId)) {
      return NextResponse.json({ success: false, message: 'Booking not found' }, { status: 404 });
    }
    await connectToMongoose();
    const body = await req.json().catch(() => ({}));
    const existing = await (Booking.findById as any)(bookingId).lean();
    if (!existing) {
      return NextResponse.json({ success: false, message: 'Booking not found' }, { status: 404 });
    }

    const money = canSeeMoney(auth.role);
    const has = (field: string) => body[field] !== undefined && body[field] !== null;
    const text = (field: string) => String(body[field] ?? '').trim();
    const set: Record<string, any> = {};
    const unset: Record<string, 1> = {};

    // ----- who, what, when -----
    if (has('customerName')) {
      if (!text('customerName')) throw new Refused('Customer name is required');
      set.customerName = text('customerName').slice(0, 120);
    }
    if (has('sport') && text('sport')) {
      if (!SPORTS.includes(text('sport'))) throw new Refused(`Choose a sport: ${SPORTS.join(', ')}`);
      set.sport = text('sport');
    }
    const sport: string = set.sport || existing.sport;
    if (sport !== 'Shuttle Badminton') {
      if (existing.court) unset.court = 1; // only badminton has courts
    } else if (has('court') && text('court')) {
      if (!COURTS.includes(text('court'))) throw new Refused(`Choose a court: ${COURTS.join(', ')}`);
      set.court = text('court');
    }
    if (has('date') && text('date')) {
      const ymd = text('date').slice(0, 10);
      if (!isYmd(ymd)) throw new Refused('Choose the booking date again');
      // An unchanged date is left exactly as stored; a changed one moves the after-midnight part along
      if (ymd !== toISTDateString(existing.date)) {
        set.date = getISTDayStart(ymd);
        if (existing.nextDayDate) {
          const moved = Math.round((set.date.getTime() - getISTDayStart(existing.date).getTime()) / DAY_MS);
          set.nextDayDate = new Date(getISTDayStart(existing.nextDayDate).getTime() + moved * DAY_MS);
        }
      }
    }
    if (Array.isArray(body.timeSlots)) {
      const slots = [...new Set(body.timeSlots.map((s: unknown) => String(s ?? '').trim()).filter(Boolean))];
      if (slots.length > 0) set.timeSlots = slots;
      else if (sport === 'Cricket' && !(existing.timeSlots || []).length) set.timeSlots = [CRICKET_DEFAULT_SLOT];
      // an empty list from the form never wipes the slots a booking has
    }
    if (has('bookingStatus') && text('bookingStatus')) {
      const status = text('bookingStatus').toLowerCase();
      if (!BOOKING_STATUSES.includes(status)) throw new Refused('Choose a booking status');
      set.bookingStatus = status;
    }
    if (has('notes')) set.notes = text('notes').slice(0, 1000);
    // a function: what it is, what it needs, and whether decoration was asked for
    if (has('eventType')) {
      if (text('eventType') && !EVENT_TYPES.includes(text('eventType'))) throw new Refused(`Choose the event type: ${EVENT_TYPES.join(', ')}`);
      if (text('eventType')) set.eventType = text('eventType');
      else if (existing.eventType) unset.eventType = 1;
    }
    if (has('specialRequirements')) set.specialRequirements = text('specialRequirements').slice(0, 1000);
    if (has('cancellationReason') && text('cancellationReason')) set.cancellationReason = text('cancellationReason').slice(0, 300);
    if (has('cancellationDate') && text('cancellationDate')) {
      const when = new Date(body.cancellationDate);
      if (!Number.isNaN(when.getTime())) set.cancellationDate = when;
    }

    // ----- money (the owner's) -----
    if (money) {
      if (has('totalAmount') && text('totalAmount') !== '') {
        const amount = Number(body.totalAmount);
        if (!Number.isFinite(amount) || amount < 0) throw new Refused('Enter the amount as a number, 0 or more');
        set.totalAmount = Math.round(amount);
      }
      // decoration with a function: on or off, and its part of the total while it is on
      if (typeof body.decoration === 'boolean') {
        set.decoration = body.decoration;
        if (!body.decoration && existing.decorationAmount !== undefined) unset.decorationAmount = 1;
      }
      if ((set.decoration ?? existing.decoration) && has('decorationAmount') && text('decorationAmount') !== '') {
        const decoration = Number(body.decorationAmount);
        if (!Number.isFinite(decoration) || decoration < 0) throw new Refused('Enter the decoration amount as a number, 0 or more');
        set.decorationAmount = Math.round(decoration);
      }
      // a discount given on the booking: the Total Amount sent with it is already what is paid
      // after the discount, so only the figure itself is kept here ('' or 0 = no discount)
      if (body.discount !== undefined) {
        const discount = body.discount === null || text('discount') === '' ? 0 : Number(body.discount);
        if (!Number.isFinite(discount) || discount < 0) throw new Refused('Enter the discount as a number, 0 or more');
        if (Math.round(discount) > 0) set.discount = Math.round(discount);
        else if (existing.discount !== undefined) unset.discount = 1;
      }
      if (has('refundAmount') && text('refundAmount') !== '') {
        const refund = Number(body.refundAmount);
        if (!Number.isFinite(refund) || refund < 0) throw new Refused('Enter the refund as a number, 0 or more');
        set.refundAmount = Math.round(refund);
      }
      if (has('paymentStatus') && text('paymentStatus')) {
        const status = normalizePaymentStatus(text('paymentStatus'))!;
        if (!PAYMENT_STATUSES.includes(status)) throw new Refused('Choose a payment status');
        set.paymentStatus = status;
      }
      if (has('paymentMethod')) {
        const method = bookingPayMethod(body.paymentMethod);
        if (method === undefined) throw new Refused('Choose how it was paid: Cash or UPI');
        if (method) set.paymentMethod = method;
        else if (existing.paymentMethod) unset.paymentMethod = 1;
      }

      const wasPaid = isPaidBooking(existing.paymentStatus);
      const nowPaid = isPaidBooking(set.paymentStatus ?? existing.paymentStatus);
      const moneySettings = (await getSiteSettings()).expenses;
      const people = moneySettings.people;

      // who received it: a name on the list (an untouched older name is kept as it is)
      const typed = has('receivedBy') ? text('receivedBy') : undefined;
      if (typed) {
        if (typed !== existing.receivedBy) {
          const person = receiverFor(typed, people);
          if (!person) throw new Refused(`Choose who received the money: ${people.join(', ')}`);
          set.receivedBy = person;
        }
      } else if (nowPaid && !wasPaid && !existing.receivedBy) {
        const me = accountReceiver(auth.name, people, moneySettings.defaultReceiver);
        if (me) set.receivedBy = me; // ticked as paid without naming anyone: the owner who ticked it
      } else if (typed === '' && existing.receivedBy) {
        unset.receivedBy = 1;
      }

      // the day the money came in
      const paidOn = has('paidOn') ? text('paidOn').slice(0, 10) : '';
      if (paidOn && !isYmd(paidOn)) throw new Refused('Choose the date the money was received again');
      if (nowPaid) {
        if (paidOn) set.paidOn = getISTDayStart(paidOn);
        else if (!wasPaid) set.paidOn = getISTTodayStart();
        // a booking paid before this field existed keeps counting on its play date
      } else if (wasPaid && existing.paidOn) {
        unset.paidOn = 1; // no longer paid: a later payment gets its own date
      }
    }

    for (const field of Object.keys(unset)) delete set[field];
    set.updatedAt = new Date();
    const updatedBooking = await (Booking.findByIdAndUpdate as any)(
      bookingId,
      { $set: set, ...(Object.keys(unset).length > 0 && { $unset: unset }) },
      { new: true, runValidators: true }
    ).lean();
    if (!updatedBooking) {
      return NextResponse.json({ success: false, message: 'Booking not found' }, { status: 404 });
    }
    if (!money) for (const field of MONEY_FIELDS) delete updatedBooking[field];

    return NextResponse.json({
      success: true,
      message: 'Booking updated successfully',
      booking: updatedBooking
    });

  } catch (error: any) {
    if (error instanceof Refused) {
      return NextResponse.json({ success: false, message: error.message }, { status: 400 });
    }
    if (error?.name === 'ValidationError' || error?.name === 'CastError') {
      const first: any = error.errors ? Object.values(error.errors)[0] : error;
      return NextResponse.json({ success: false, message: `Could not save: ${first?.message || error.message}` }, { status: 400 });
    }
    console.error("Error updating booking:", error);
    return NextResponse.json(
      {
        success: false,
        message: "Error updating booking",
        error: error instanceof Error ? error.message : "Unknown error"
      },
      { status: 500 }
    );
  }
}
