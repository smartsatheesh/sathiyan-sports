import mongoose from "mongoose";
import { connectToMongoose } from "@/app/server/mongodb";
import User from "@/app/models/User";
import Subscription from "@/app/models/Subscription";
import { isStaff } from "./roles";

// Whose bookings are "mine" (My bookings, and cancelling one).
//
// A booking made while signed in carries the account (`Booking.userId`) and always belongs to
// it. Older bookings, and ones the desk or a guest made, are only tied to a phone number or an
// email — and anybody can register an account with any number, nothing verifies it. Going by the
// number alone therefore let a stranger register on someone's mobile, read that person's
// bookings and cancel them. So the number and email only count for an account the club knows:
//   - a staff account, or a member the club has taken a fee from (a Paid period), or
//   - an account that already existed when this rule came in (it keeps what it had),
// and never after the account changed its own mobile or email on the profile page — until the
// owner saves the member in Users → edit, which is the owner vouching for the new number.

/** Accounts registered before this rule came in (1 January 2027) keep matching by phone / email. */
export const CONTACT_MATCH_UNTIL = new Date("2027-01-01T00:00:00+05:30");

const BOOKING_FIELDS_FOR_CUSTOMER =
  "sport date timeSlots nextDayDate nextDayTimeSlots court players totalAmount discount paymentStatus bookingStatus bookingReference groupRef customerName eventType totalHours cancellationReason createdAt updatedAt";

/** What a customer is shown of a booking: never the desk's notes, who took the money or payment references. */
export const customerBookingFields = BOOKING_FIELDS_FOR_CUSTOMER;

/** The filter for the signed-in account's own bookings, or null when there is no such account. */
export async function ownBookingsFilter(userId: unknown): Promise<Record<string, unknown> | null> {
  const id = String(userId || "");
  if (!mongoose.isValidObjectId(id)) return null;
  await connectToMongoose();
  const me = await (User.findById as any)(id).select("mobile email role createdAt contactChangedAt").lean();
  if (!me) return null;

  const mine: Record<string, unknown>[] = [{ userId: me._id }];
  const known =
    !me.contactChangedAt &&
    (isStaff(me.role) ||
      (me.createdAt && new Date(me.createdAt) < CONTACT_MATCH_UNTIL) ||
      !!(await (Subscription.exists as any)({ userId: me._id, paymentStatus: "Paid" })));
  if (known) {
    // an empty email or mobile must never match other people's bookings
    const mobile = String(me.mobile || "").trim();
    const email = String(me.email || "").trim();
    if (mobile) mine.push({ customerPhone: mobile });
    if (email) mine.push({ customerEmail: email });
  }
  return { $or: mine };
}
