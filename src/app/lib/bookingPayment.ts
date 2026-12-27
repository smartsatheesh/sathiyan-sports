// The money side of a court booking, shared by the admin booking editor, its API, UPI
// confirmation and the Money page. Pure: safe to import from client and server.
//
// A booking is money in once its payment status is paid (and it is not cancelled). The day the
// money came in is `paidOn` (set when it is marked paid, editable by the owner); bookings paid
// before that field existed fall back to their play date. `receivedBy` is who took the money —
// a name from Settings → Money → people, like a member fee's.

/** Payment statuses that mean the money has come in ("completed" and "confirmed" are legacy values). */
export const PAID_BOOKING_STATUSES = ["paid", "completed", "confirmed"];
export const isPaidBooking = (paymentStatus?: string | null) =>
  PAID_BOOKING_STATUSES.includes(String(paymentStatus || "").toLowerCase());

/** What the owner chooses between when taking the money. */
export const BOOKING_PAY_METHODS = [
  { value: "cash", label: "Cash" },
  { value: "upi", label: "UPI" },
] as const;

const METHOD_ALIASES: Record<string, string> = {
  cash: "cash",
  upi: "upi",
  gpay: "upi",
  "g pay": "upi",
  "google pay": "upi",
  phonepe: "upi",
  paytm: "upi",
  online: "upi",
  whatsapp: "whatsapp",
  netbanking: "netbanking",
  card: "card",
  wallet: "wallet",
};

/** "Cash", "UPI", "GPay"… → the stored value; "" → null (not set); anything else → undefined (refuse). */
export function bookingPayMethod(value: unknown): string | null | undefined {
  const v = String(value ?? "").trim().toLowerCase();
  if (!v) return null;
  return METHOD_ALIASES[v];
}

/** The stored method as the form shows it: "upi" for the older "gpay", "" when not set. */
export const payMethodValue = (stored?: string | null) => (stored === "gpay" ? "upi" : stored || "");

/**
 * A discount the owner gives on a booking: whole rupees, never more than the amount it is taken
 * from. Anything that is not a positive number is no discount.
 */
export function bookingDiscount(value: unknown, amount: number): number {
  const typed = Math.round(Number(value));
  if (value === null || value === undefined || value === "" || !Number.isFinite(typed) || typed <= 0) return 0;
  return Math.min(typed, Math.max(0, Math.round(Number(amount) || 0)));
}

/** What the customer pays once the discount is taken off. */
export const afterDiscount = (amount: number, discount: unknown) => Math.max(0, Math.round(amount) - bookingDiscount(discount, amount));

/**
 * Share one amount between several parts in proportion to their size (courts booked together):
 * whole rupees, the last part takes what is left so the shares always add up, and no share is
 * larger than its part.
 */
export function spreadAmount(total: number, parts: number[]): number[] {
  const whole = parts.reduce((a, b) => a + b, 0);
  let left = Math.max(0, Math.min(Math.round(total), whole));
  const shares = parts.map((part) => {
    const share = Math.min(part, left, whole > 0 ? Math.round((part / whole) * total) : 0);
    left -= share;
    return share;
  });
  // rounding can leave a rupee or two: give it to the parts that still have room, last first
  for (let i = parts.length - 1; i >= 0 && left > 0; i--) {
    const more = Math.min(left, parts[i] - shares[i]);
    shares[i] += more;
    left -= more;
  }
  return shares;
}
