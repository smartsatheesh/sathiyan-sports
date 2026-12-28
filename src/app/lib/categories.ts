// One set of category names for the whole app, built from what members choose at registration
// (Preferred Sport × Champion Type) and what customers book on /bookslot. The fee board's
// filters, the Money page (money-in categories and "Money in by source") and the admin bookings
// filter all use these, so a figure can be followed from registration or booking to the ledger
// under the same name. Pure: shared by client and server.
import { CHAMP_TYPES, CHAMP_TYPE_LABELS, CLASS_SPORTS } from "./pricing";

/** Preferred Sport options on the registration form, in the same order. */
export const REGISTRATION_SPORTS: string[] = ["Cricket", "Football", "Shuttle Badminton", ...CLASS_SPORTS, "Functions and Events"];
/** Sports on /bookslot, in the same order. */
export const BOOKING_SPORTS: string[] = ["Cricket", "Football", "Shuttle Badminton", "Cricket Nets", "Functions and Events", "Body Zorb"];

export const NO_SPORT = "No sport";
/** "Kids" / "Adult" / "Veteran" / "Ladies" exactly as registered (a missing type counts as Adult, as everywhere else). */
export const champTypeLabel = (champType?: string | null) => CHAMP_TYPE_LABELS[String(champType || "")] || "Adult";

/** "Football · Kids": a member's sport and champion type exactly as registered. */
export const memberCategory = (sport?: string | null, champType?: string | null) => `${sport || NO_SPORT} · ${champTypeLabel(champType)}`;
/** "Football booking": a court, turf or event booking of that /bookslot sport. */
export const bookingCategory = (sport: string) => `${sport} booking`;
export const TOURNAMENT_CATEGORY = "Tournament income";

export const MEMBER_CATEGORIES: string[] = REGISTRATION_SPORTS.flatMap((s) => CHAMP_TYPES.map((t) => memberCategory(s, t)));
export const BOOKING_CATEGORIES: string[] = BOOKING_SPORTS.map(bookingCategory);

export type IncomeKind = "membership" | "booking" | "other";
const MEMBER_RE = / · (Kids|Adult|Veteran|Ladies)$/;
/** Which group a money-in category belongs to (membership fee / booking / other money). */
export function incomeKind(category: string): IncomeKind {
  if (MEMBER_RE.test(category)) return "membership";
  if (/ booking$/.test(category)) return "booking";
  return "other";
}

/** "Football · Kids" → { sport: "Football", champType: "kids" } (for the entry form); null for anything else. */
export function parseMemberCategory(category: string): { sport: string; champType: string } | null {
  const m = String(category || "").match(/^(.*) · (Kids|Adult|Veteran|Ladies)$/);
  if (!m) return null;
  const champType = CHAMP_TYPES.find((t) => CHAMP_TYPE_LABELS[t] === m[2]) || "adult";
  return { sport: m[1], champType };
}
/** "Football booking" → "Football"; null for anything else. */
export const parseBookingCategory = (category: string): string | null => String(category || "").match(/^(.*) booking$/)?.[1] || null;

/** Every money-in category the ledger accepts: membership (sport × type), bookings, and the owner's "other" list. */
export function isIncomeCategory(category: string, other: string[]): boolean {
  return MEMBER_CATEGORIES.includes(category) || BOOKING_CATEGORIES.includes(category) || other.includes(category);
}

/** Names from before the uniform categories (Dec 2026, used for two days) → today's name. */
export const LEGACY_INCOME_CATEGORIES: Record<string, string> = {
  "Badminton membership": memberCategory("Shuttle Badminton", "adult"),
  "Football membership": memberCategory("Football", "adult"),
  "Cricket membership": memberCategory("Cricket", "adult"),
  "Badminton court booking": bookingCategory("Shuttle Badminton"),
  "Football turf booking": bookingCategory("Football"),
  "Cricket turf booking": bookingCategory("Cricket"),
  "Cricket nets booking": bookingCategory("Cricket Nets"),
  "Functions & events": bookingCategory("Functions and Events"),
};

// ----- who received the money -----

export const STAFF_RECEIVER = "Staff";
export const NOT_RECORDED = "Not recorded";

/**
 * The name on the "received by" list (Settings → Money → people) that a staff account or a typed
 * name stands for: "Sasikumar" → "Sasi", "Satheesh Kumar" → "Satheesh", "maha" → "Maha". Null when
 * nobody on the list matches.
 */
export function receiverFor(name: string | null | undefined, people: string[]): string | null {
  const n = String(name || "").trim().toLowerCase();
  if (!n) return null;
  const exact = people.find((p) => p.toLowerCase() === n);
  if (exact) return exact;
  const first = n.split(/\s+/)[0];
  // the longest listed name that the account name starts with ("sasi" in "sasikumar"), 3+ letters
  return people.filter((p) => p.length >= 3 && first.startsWith(p.toLowerCase())).sort((a, b) => b.length - a.length)[0] || null;
}

/**
 * Who money goes to when the signed-in account is not one of the people: the name chosen in
 * Settings → Money ("Received by, when the account is not on the list" — Sasi unless changed)
 * while it is on the list, else "Staff" when listed, else nobody.
 */
export function fallbackReceiver(people: string[], wanted?: string | null): string {
  const listed = (n?: string | null) => {
    const name = String(n || "").trim().toLowerCase();
    return (name && people.find((p) => p.toLowerCase() === name)) || "";
  };
  return listed(wanted) || listed(STAFF_RECEIVER);
}

/**
 * Default receiver for the signed-in staff member: their own name on the list ("Sasikumar" →
 * "Sasi"), else the fallback (see fallbackReceiver; pass `settings.expenses.defaultReceiver`).
 */
export function defaultReceiver(name: string | null | undefined, people: string[], fallback?: string | null): string {
  return receiverFor(name, people) || fallbackReceiver(people, fallback);
}

/**
 * Who received money that a signed-in account took without naming anyone (a fee marked paid at
 * desk registration, a UPI payment confirmed, a booking ticked as paid): the account's own name on
 * the list, else the fallback from Settings (Sasi unless changed; "Staff" when that name is not on
 * the list), else the account name — so nothing is left "Not recorded".
 */
export function accountReceiver(name: string | null | undefined, people: string[], fallback?: string | null): string {
  return defaultReceiver(name, people, fallback) || String(name || "").trim();
}
