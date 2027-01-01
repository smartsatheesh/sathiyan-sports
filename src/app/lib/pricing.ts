// Single source of truth for prices. Values are edited by the owner in /admin/settings and
// stored in the Settings collection; DEFAULT_SETTINGS is the fallback and the seed.
// This module is shared by client and server, so keep it free of server-only imports.

export const SUBSCRIPTION_TYPES = ["monthly", "quarterly", "half yearly", "yearly"] as const;
export type SubscriptionType = (typeof SUBSCRIPTION_TYPES)[number];

export const SUBSCRIPTION_MONTHS: Record<SubscriptionType, number> = {
  monthly: 1,
  quarterly: 3,
  "half yearly": 6,
  yearly: 12,
};

export type PlanPrices = Record<SubscriptionType, number>;

export interface CourtPrice {
  sport: string;
  weekday: number; // price per hour (a 30-minute slot costs half); per person per hour when perPerson
  weekend: number; // weekend & holiday price per hour
  /** A venue hired by the hour (Functions and Events): booked in 30-minute slots like a court, from 1 hour, never in weekday 2-hour blocks. */
  perHour: boolean;
  active: boolean;
  /** Weekdays are sold in blocks of this many hours (e.g. 2 = "1 hour + 1 hour free"). */
  weekdayBlockHours?: number;
  /** Priced per person per hour (cricket nets). */
  perPerson?: boolean;
  minPeople?: number;
  maxPeople?: number;
  /** Short note shown with the price, e.g. "per court, up to 4 players" */
  note?: string;
  /** Hours kept for coaching or members' batches: customers can't book them (the owner can) */
  blocked?: BlockedHours[];
}

/** A daily time range, "HH:mm" on the hour or half-hour, `start` before `end` ("24:00" = midnight). */
export interface BlockedHours {
  start: string;
  end: string;
  label: string; // what it is kept for: "Coaching", "Members' batches"
}

// What the booking page used to hard-code: coaching on the turf and the courts, and the
// members' morning batches on the badminton courts. Editable per sport in Settings.
const DEFAULT_BLOCKED: Record<string, BlockedHours[]> = {
  "Shuttle Badminton": [
    { start: "05:00", end: "08:00", label: "Members' batches" },
    { start: "17:00", end: "19:00", label: "Coaching" },
  ],
  Cricket: [{ start: "17:00", end: "18:00", label: "Coaching" }],
  Football: [{ start: "17:00", end: "18:00", label: "Coaching" }],
};
/** The turf and the function venue are booked for at least an hour. */
export const ONE_HOUR_MINIMUM = ["Cricket", "Football", "Functions and Events"];

/** A monthly coaching programme (separate from court booking prices). */
export interface CoachingProgram {
  key: string; // stable id stored on the member, e.g. "badminton"
  name: string; // e.g. "Badminton coaching"
  monthly: number; // kids coaching, per person per month
  adultMonthly?: number; // adults & veterans (membership) per month (defaults to `monthly`)
  ladiesMonthly?: number; // ladies (membership) per month (defaults to `adultMonthly`)
  sport?: string; // members with this preferred sport default to this programme
}

/**
 * Who pays which price. Kids are coached; everyone else holds a membership. Women who were
 * registered as "adult" before the ladies category existed get the ladies rate automatically.
 */
export type FeeCategory = "kids" | "ladies" | "adult";
export const CHAMP_TYPES = ["kids", "adult", "veteran", "ladies"] as const;
export const CHAMP_TYPE_LABELS: Record<string, string> = { kids: "Kids", adult: "Adult", veteran: "Veteran", ladies: "Ladies" };

export function feeCategory(champType?: string, gender?: string): FeeCategory {
  if (champType === "kids") return "kids";
  if (champType === "ladies" || String(gender || "").toLowerCase() === "female") return "ladies";
  return "adult";
}

/** "Kids" / "Ladies" / "Veteran" / "Adult" for a member. */
export function feeCategoryLabel(champType?: string, gender?: string): string {
  const cat = feeCategory(champType, gender);
  if (cat === "kids") return "Kids";
  if (cat === "ladies") return "Ladies";
  return champType === "veteran" ? "Veteran" : "Adult";
}

/** Monthly fee for a member of this category. */
export function programMonthlyFee(program: CoachingProgram, champType?: string, gender?: string): number {
  const cat = feeCategory(champType, gender);
  if (cat === "kids") return program.monthly;
  if (cat === "ladies") return program.ladiesMonthly ?? program.adultMonthly ?? program.monthly;
  return program.adultMonthly ?? program.monthly;
}

/** What the programme is called for this member: kids are coached ("Badminton coaching"), the rest are members ("Badminton membership"). */
export function programLabel(program: CoachingProgram, champType?: string): string {
  return champType === "kids" ? program.name : program.name.replace(/\bcoaching\b/i, "membership");
}

export interface Holiday {
  date: string; // yyyy-MM-dd
  name: string;
}

/** Slot length for court sports; prices are per hour. */
export const SLOT_HOURS = 0.5;
/**
 * v1: court prices per 30-minute slot. v2: per hour.
 * v3: owner's 2026-11 price list (turf blocks, nets, ₹300 badminton, holidays).
 * v4: coaching priced per programme (badminton/football/cricket/fitness) instead of one tuition fee.
 * v5: separate adult/veteran price per programme (₹1,200 for sport coaching).
 * v6: Karate and Silambam join the ₹600 fitness programme.
 * v7: Academic tuition joins it too.
 * v8: adults & veterans in badminton and football pay ₹1,500 (Dec 2026); members from before keep
 *     ₹1,200 as their negotiated fee (User.monthlyFee, pinned with `npm run fees:pin:apply`).
 * v9: money-in categories for fees and bookings are derived from the registration and /bookslot
 *     options (lib/categories.ts), so the saved list only holds "other" money; "Sathiyan" and
 *     "Staff" join the people who pay / receive.
 * v10: hours kept for coaching and members' batches are a setting per sport (`blocked`) instead
 *     of being hard-coded in the booking page; saved courts get the old hours.
 * v11: Functions and Events are booked by start time and length like the courts (no named
 *     sessions), and "Decoration" joins the extras as an optional add-on for them.
 */
export const PRICING_VERSION = 11;

const FITNESS_NAME = "Yoga / Taekwondo / Fitness / Karate / Silambam / Academic Tuition";
// Earlier default names of that programme, renamed on load unless the owner customised it
const OLD_FITNESS_NAMES = ["Yoga / Taekwondo / Fitness", "Yoga / Taekwondo / Fitness / Karate / Silambam"];

export interface Extra {
  key: string; // stable id, e.g. "ball"
  name: string;
  price: number;
}

export const EVENTS_SPORT = "Functions and Events";
export const DECORATION_KEY = "decoration";
// Which bookings an extra can be added to. Balls are counted; decoration is added once per
// booking, and a price of 0 means "agreed with the customer" (the owner types the amount).
const EXTRA_RULES: Record<string, { sports: string[]; once?: boolean }> = {
  ball: { sports: ["Cricket", "Football"] },
  [DECORATION_KEY]: { sports: [EVENTS_SPORT], once: true },
};
const DEFAULT_DECORATION: Extra = { key: DECORATION_KEY, name: "Decoration", price: 0 };

export interface SiteSettings {
  pricingVersion?: number;
  courts: CourtPrice[];
  extras: Extra[];
  weekendDays: number[]; // 0 = Sunday … 6 = Saturday
  holidays: Holiday[]; // charged at the weekend price
  membership: {
    programs: CoachingProgram[]; // coaching fees per programme, per person per month
    flexibleSurchargePerMonth: number;
  };
  tournamentDefaultFee: number;
  expenses: {
    people: string[]; // who paid (expenses) / who received (income)
    /**
     * Who received money taken through the app (a fee at desk registration or on the fee board, a
     * booking marked paid, a UPI payment confirmed) when the signed-in account is not one of the
     * people. A name on `people`; the account's own name always comes first.
     */
    defaultReceiver: string;
    categories: string[]; // expense categories
    incomeCategories: string[]; // manual money-in categories (reserve, land sale, sponsorship…)
    openingBalance: number; // cash in hand at the start of openingMonth; reserve cash counts from there
    openingMonth: string; // "YYYY-MM"; "" = from the very first entry
  };
  upi: { vpa: string; payeeName: string };
  whatsappNumber: string; // 10-digit or with 91 prefix
}

// Fixed-date Tamil Nadu holidays. Festivals that follow the lunar calendar (Ramzan, Bakrid,
// Vinayakar Chathurthi, Ayudha Pooja, Deepavali, Good Friday…) are added by the owner each year.
const TN_FIXED_HOLIDAYS: Holiday[] = [
  { date: "2026-12-25", name: "Christmas" },
  { date: "2027-01-01", name: "New Year's Day" },
  { date: "2027-01-15", name: "Pongal" },
  { date: "2027-01-16", name: "Thiruvalluvar Day" },
  { date: "2027-01-17", name: "Uzhavar Thirunal" },
  { date: "2027-01-26", name: "Republic Day" },
  { date: "2027-04-14", name: "Tamil New Year" },
  { date: "2027-05-01", name: "May Day" },
  { date: "2027-08-15", name: "Independence Day" },
  { date: "2027-10-02", name: "Gandhi Jayanthi" },
  { date: "2027-12-25", name: "Christmas" },
];

// ----- money-in categories -----
// Money-in categories for membership fees ("Football · Kids") and bookings ("Football booking")
// are built from the registration and /bookslot options in lib/categories.ts, so they are the
// same names everywhere. This list is only the *other* money the owner can edit in Settings.
export const DEFAULT_INCOME_CATEGORIES = ["Tournament income", "Sponsorship", "Reserve money", "Land sale", "Other income"];
// v8 kept its own per-sport names in the saved list for a few days; they are derived now
const V8_DERIVED_INCOME = [
  "Badminton membership", "Football membership", "Cricket membership", "Kids coaching", "Fitness & classes",
  "Badminton court booking", "Football turf booking", "Cricket turf booking", "Cricket nets booking", "Body Zorb booking", "Functions & events",
];
const DEFAULT_PEOPLE = ["Satheesh", "Sasi", "Maha", "Anu", "Sathiyan", "Staff"];
// Money taken by an account that is not one of the people goes to Sasi (the owner's choice,
// Dec 2026; it used to go to "Staff"). Changed in Settings → Money.
const DEFAULT_RECEIVER = "Sasi";
/** The name as the people list spells it, "" when it is not on the list. */
const listedPerson = (people: string[], name: unknown) => {
  const n = String(name ?? "").trim().toLowerCase();
  return (n && people.find((p) => p.toLowerCase() === n)) || "";
};

export const DEFAULT_SETTINGS: SiteSettings = {
  pricingVersion: PRICING_VERSION,
  courts: [
    { sport: "Cricket", weekday: 500, weekend: 800, perHour: false, active: true, weekdayBlockHours: 2, blocked: DEFAULT_BLOCKED.Cricket },
    { sport: "Football", weekday: 500, weekend: 800, perHour: false, active: true, weekdayBlockHours: 2, blocked: DEFAULT_BLOCKED.Football },
    { sport: "Shuttle Badminton", weekday: 300, weekend: 300, perHour: false, active: true, note: "per court, up to 4 players", blocked: DEFAULT_BLOCKED["Shuttle Badminton"] },
    { sport: "Cricket Nets", weekday: 50, weekend: 50, perHour: false, active: true, perPerson: true, minPeople: 2, maxPeople: 12 },
    { sport: "Functions and Events", weekday: 2000, weekend: 2500, perHour: true, active: true },
    { sport: "Body Zorb", weekday: 2000, weekend: 2000, perHour: false, active: true },
  ],
  extras: [{ key: "ball", name: "Ball", price: 80 }, DEFAULT_DECORATION],
  weekendDays: [0, 5, 6],
  holidays: TN_FIXED_HOLIDAYS,
  membership: {
    programs: [
      { key: "badminton", name: "Badminton coaching", monthly: 2000, adultMonthly: 1500, ladiesMonthly: 800, sport: "Shuttle Badminton" },
      { key: "football", name: "Football coaching", monthly: 2000, adultMonthly: 1500, ladiesMonthly: 800, sport: "Football" },
      { key: "cricket", name: "Cricket coaching", monthly: 2000, adultMonthly: 1500, ladiesMonthly: 800, sport: "Cricket" },
      { key: "fitness", name: FITNESS_NAME, monthly: 600, adultMonthly: 600 },
    ],
    flexibleSurchargePerMonth: 0,
  },
  tournamentDefaultFee: 600,
  expenses: {
    people: DEFAULT_PEOPLE,
    defaultReceiver: DEFAULT_RECEIVER,
    categories: [
      "Sathiyan sports",
      "Common",
      "Seimurai",
      "Sathiyan salary",
      "Electricity bill",
      "Construction & renovation",
      "Tournament",
      "Ad hoc",
    ],
    incomeCategories: DEFAULT_INCOME_CATEGORIES,
    openingBalance: 0,
    openingMonth: "",
  },
  upi: { vpa: "sathiyansportacademy202525-1@okaxis", payeeName: "Sathiyan Multi Sport Club" },
  whatsappNumber: "9342090194",
};

/** The owner's "other money" list: v8's per-sport names are dropped (they are derived now); empty → defaults. */
function otherIncomeCategories(saved: string[] | undefined, version: number): string[] {
  const list = (saved || []).filter((c) => version >= 9 || !V8_DERIVED_INCOME.includes(c));
  if (!list.length) return DEFAULT_INCOME_CATEGORIES;
  return version < 9 ? [...list, ...DEFAULT_INCOME_CATEGORIES.filter((c) => !list.includes(c))] : list;
}

/** Merge stored (possibly partial/old) settings over defaults so new fields always exist. */
export function withDefaults(stored: Partial<SiteSettings> | null | undefined): SiteSettings {
  const s = (stored || {}) as Partial<SiteSettings> & { membership?: any };
  // Anything saved before the v3 court price list / v4 coaching prices is replaced by them
  const version = s.pricingVersion ?? 1;
  const current = version >= 3;
  // v9: "Sathiyan" and "Staff" can also pay or receive; lists saved before then get them appended
  const people: string[] = !s.expenses?.people?.length
    ? DEFAULT_SETTINGS.expenses.people
    : version < 9
      ? [...s.expenses.people, ...["Sathiyan", "Staff"].filter((p) => !s.expenses!.people.some((x) => x.toLowerCase() === p.toLowerCase()))]
      : s.expenses.people;
  return {
    ...DEFAULT_SETTINGS,
    ...s,
    pricingVersion: PRICING_VERSION,
    // v10: courts saved before blocked hours were a setting get the hours the booking page had
    courts: (current && s.courts?.length ? s.courts : DEFAULT_SETTINGS.courts).map((c) =>
      version < 10 && c.blocked === undefined ? { ...c, blocked: DEFAULT_BLOCKED[c.sport] || [] } : c
    ),
    // v11: lists saved before decoration was an extra get it (at ₹0 = price agreed each time)
    extras: !s.extras
      ? DEFAULT_SETTINGS.extras
      : version < 11 && !s.extras.some((e) => e.key === DECORATION_KEY)
        ? [...s.extras, DEFAULT_DECORATION]
        : s.extras,
    weekendDays: s.weekendDays ?? DEFAULT_SETTINGS.weekendDays,
    holidays: current && Array.isArray(s.holidays) ? s.holidays : DEFAULT_SETTINGS.holidays,
    membership: version >= 4 && Array.isArray(s.membership?.programs) && s.membership.programs.length
      ? {
          ...DEFAULT_SETTINGS.membership,
          ...s.membership,
          programs: s.membership.programs.map((saved: CoachingProgram) => {
            // v4 had no adult price: take the default for known programmes
            const dflt = DEFAULT_SETTINGS.membership.programs.find((d) => d.key === saved.key);
            let p = saved.adultMonthly !== undefined
              ? saved
              : { ...saved, adultMonthly: dflt?.adultMonthly ?? saved.monthly };
            // the ladies price (₹800 for the sport programmes) arrived later; known programmes get the default
            if (p.ladiesMonthly === undefined && dflt?.ladiesMonthly !== undefined) p = { ...p, ladiesMonthly: dflt.ladiesMonthly };
            // v8: the adult/veteran rate for badminton and football rose from ₹1,200 to ₹1,500 (a customised price stays)
            if (version < 8 && (p.key === "badminton" || p.key === "football") && p.adultMonthly === 1200) p = { ...p, adultMonthly: 1500 };
            // older defaults didn't list Karate, Silambam or academic tuition (keep any custom name)
            return version < 7 && p.key === "fitness" && OLD_FITNESS_NAMES.includes(p.name) ? { ...p, name: FITNESS_NAME } : p;
          }),
        }
      : DEFAULT_SETTINGS.membership,
    expenses: {
      people,
      // a saved name while it is still on the list, else Sasi, else "" (then "Staff" when listed)
      defaultReceiver: listedPerson(people, s.expenses?.defaultReceiver) || listedPerson(people, DEFAULT_RECEIVER),
      categories: s.expenses?.categories?.length ? s.expenses.categories : DEFAULT_SETTINGS.expenses.categories,
      incomeCategories: otherIncomeCategories(s.expenses?.incomeCategories, version),
      openingBalance: Number.isFinite(Number(s.expenses?.openingBalance)) ? Number(s.expenses!.openingBalance) : 0,
      openingMonth: /^\d{4}-(0[1-9]|1[0-2])$/.test(s.expenses?.openingMonth || "") ? s.expenses!.openingMonth : "",
    },
    upi: { ...DEFAULT_SETTINGS.upi, ...(s.upi || {}) },
  };
}

/** Weekday (0-6) of a yyyy-MM-dd date string, independent of server timezone. */
export function dayOfWeek(dateStr: string): number {
  const [y, m, d] = dateStr.slice(0, 10).split("-").map(Number);
  return new Date(Date.UTC(y, (m || 1) - 1, d || 1)).getUTCDay();
}

export function holidayOn(settings: SiteSettings, dateStr: string): Holiday | undefined {
  return settings.holidays.find((h) => h.date === dateStr.slice(0, 10));
}

/** Weekend pricing applies on weekend days and on listed public/local holidays. */
export function isWeekendDate(settings: SiteSettings, dateStr: string): boolean {
  return settings.weekendDays.includes(dayOfWeek(dateStr)) || Boolean(holidayOn(settings, dateStr));
}

export function getCourt(settings: SiteSettings, sport: string): CourtPrice | undefined {
  return settings.courts.find((c) => c.sport === sport);
}

export interface BookingPriceInput {
  sport: string;
  date: string; // yyyy-MM-dd of the first slot
  slots: string[]; // all selected slots (both days)
  extras?: Record<string, number>; // extra key -> quantity
  people?: number; // for per-person courts
}

/** The extra as offered with this sport (a ball with the turf sports, decoration with events), if any. */
export function extraFor(settings: SiteSettings, key: string, sport: string): Extra | undefined {
  return EXTRA_RULES[key]?.sports.includes(sport) ? settings.extras.find((e) => e.key === key) : undefined;
}

// every sport is booked in 30-minute slots
const bookingHours = (slots: string[]) => slots.length * SLOT_HOURS;

/** People counted for per-person courts (clamped to the court's limits). */
export function bookingPeople(court: CourtPrice, people?: number) {
  if (!court.perPerson) return 1;
  const min = court.minPeople || 1;
  const max = court.maxPeople || 50;
  return Math.min(max, Math.max(min, Math.floor(Number(people) || min)));
}

/** The blocked hours a slot ("17:30 - 18:00") starts in, if any. */
export function blockedFor(court: CourtPrice | undefined, slot: string): BlockedHours | undefined {
  const start = court?.blocked?.length ? slotStartHour(slot) : null;
  if (start === null) return undefined;
  const mins = Math.round(start * 60);
  const at = (t: string) => Number(t.slice(0, 2)) * 60 + Number(t.slice(3, 5));
  return court!.blocked!.find((b) => mins >= at(b.start) && mins < at(b.end));
}
const clock12 = (t: string) => {
  const h = Number(t.slice(0, 2)) % 24;
  return `${h % 12 === 0 ? 12 : h % 12}:${t.slice(3, 5)} ${h < 12 ? "AM" : "PM"}`;
};

/**
 * A customer-facing reason the selection can't be booked as-is, or null. Shared by the booking
 * page, the booking API and (through it) the chatbot; the owner's bookings skip it.
 */
export function bookingRuleError(settings: SiteSettings, input: BookingPriceInput): string | null {
  const court = getCourt(settings, input.sport);
  if (!court) return "This sport is not available for booking";
  const weekend = isWeekendDate(settings, input.date);
  const block = court.weekdayBlockHours || 0;
  const hours = bookingHours(input.slots);
  if (!weekend && block > 0) {
    if (hours % block !== 0) {
      return `On weekdays ${input.sport.toLowerCase()} is booked in ${block}-hour blocks (pay 1 hour, get 1 hour free). Please choose ${block}, ${block * 2} or ${block * 3} hours.`;
    }
  }
  if (ONE_HOUR_MINIMUM.includes(input.sport) && hours < 1) {
    return `Minimum 1 hour (2 slots) required for ${input.sport}`;
  }
  // hours kept for coaching and members' batches
  const kept = input.slots.map((slot) => blockedFor(court, slot)).find(Boolean);
  if (kept) {
    return `${input.sport} can't be booked between ${clock12(kept.start)} and ${clock12(kept.end)} (${kept.label.toLowerCase()}). Please choose another time.`;
  }
  if (court.perPerson && input.people !== undefined && Number(input.people) < (court.minPeople || 1)) {
    return `Minimum ${court.minPeople} people for ${input.sport.toLowerCase()}`;
  }
  return null;
}

export function calculateBookingPrice(settings: SiteSettings, input: BookingPriceInput) {
  const court = getCourt(settings, input.sport);
  if (!court) return null;

  const weekend = isWeekendDate(settings, input.date);
  const hourlyRate = weekend ? court.weekend : court.weekday;
  const hours = bookingHours(input.slots);
  const people = bookingPeople(court, input.people);
  const slotTotal = Math.round(hourlyRate * hours * people);

  // only the extras offered with this sport count; decoration is added once, however many are asked for
  let extrasTotal = 0;
  let decoration = 0;
  for (const [key, qty] of Object.entries(input.extras || {})) {
    const extra = extraFor(settings, key, input.sport);
    const asked = Math.max(0, Math.floor(Number(qty) || 0));
    if (!extra || asked === 0) continue;
    const cost = extra.price * (EXTRA_RULES[key].once ? 1 : asked);
    extrasTotal += cost;
    if (key === DECORATION_KEY) decoration = cost;
  }

  return {
    hourlyRate,
    hours,
    people,
    weekend,
    holiday: holidayOn(settings, input.date)?.name,
    slotTotal,
    extrasTotal,
    /** the decoration part of `extrasTotal` (the owner may replace it with an agreed amount) */
    decoration,
    total: slotTotal + extrasTotal,
  };
}

/** Human price label for a court, e.g. "₹1,000 / 2 hrs (1 hr free)" or "₹50 per person / hr". */
export function courtPriceLabel(court: CourtPrice, which: "weekday" | "weekend"): string {
  const rate = court[which];
  const rupees = (n: number) => `₹${n.toLocaleString("en-IN")}`;
  if (which === "weekday" && court.weekdayBlockHours && court.weekdayBlockHours > 1) {
    return `${rupees(rate * court.weekdayBlockHours)} / ${court.weekdayBlockHours} hrs (1 hr free)`;
  }
  if (court.perPerson) {
    const min = court.minPeople || 1;
    return `${rupees(rate)} per person / hr${min > 1 ? ` (${rupees(rate * min)} for ${min})` : ""}`;
  }
  return `${rupees(rate)} / hr${court.note ? ` · ${court.note}` : ""}`;
}

/**
 * A court's price by the hour, for the home page's price cards: always the hourly rate as the
 * headline ("₹500" + "/ hr"), also where weekdays are booked in 2-hour blocks — the block is the
 * note under it ("Weekdays: booked 2 hours at a time, ₹1,000").
 */
export function courtHourlyPrice(court: CourtPrice, which: "weekday" | "weekend"): { amount: string; unit: string; note: string } {
  const rate = court[which];
  const rupees = (n: number) => `₹${n.toLocaleString("en-IN")}`;
  if (court.perPerson) {
    const min = court.minPeople || 1;
    return { amount: rupees(rate), unit: "per person / hr", note: min > 1 ? `${rupees(rate * min)} for ${min}` : "" };
  }
  const block = which === "weekday" ? court.weekdayBlockHours || 0 : 0;
  return {
    amount: rupees(rate),
    unit: "/ hr",
    note: block > 1 ? `Weekdays: booked ${block} hours at a time, ${rupees(rate * block)}` : court.note || "",
  };
}

/** Parses "6:00 AM - 7:00 AM" or "06:00 - 07:00" and returns the start hour (fractional). */
export function slotStartHour(slot: string): number | null {
  const start = (slot || "").split("-")[0]?.trim();
  const match = start?.match(/^(\d{1,2}):(\d{2})\s*(AM|PM)?$/i);
  if (!match) return null;
  let hours = Number(match[1]);
  const minutes = Number(match[2]);
  const period = match[3]?.toUpperCase();
  if (period === "PM" && hours !== 12) hours += 12;
  if (period === "AM" && hours === 12) hours = 0;
  return hours + minutes / 60;
}

export interface MembershipPriceInput {
  champType?: string;
  gender?: string;
  preferredTimeSlot?: string;
  preferredSport?: string;
  coachingProgram?: string; // CoachingProgram.key
  /** A negotiated monthly fee for this member, replacing the programme price when set */
  monthlyFee?: number | null;
  subscriptionType: string;
  mode?: string; // fixed/standard | flexible
}

/** Classes in the ₹600 programme ("fitness" key); members can pick them as their activity. */
export const CLASS_SPORTS = ["Yoga", "Taekwondo", "Karate", "Silambam", "Fitness", "Academic Tuition"];
/** Everything a member can choose as their main activity (User/Subscription/Attendance). */
export const MEMBER_SPORTS = ["Cricket", "Football", "Shuttle Badminton", ...CLASS_SPORTS, "Functions and Events", "Body Zorb"];

/** The member's coaching programme: chosen key, else the one for their sport, else the first. */
export function programFor(
  settings: SiteSettings,
  member?: { coachingProgram?: string; preferredSport?: string }
): CoachingProgram {
  const programs = settings.membership.programs;
  return (
    programs.find((p) => p.key === member?.coachingProgram) ||
    programs.find((p) => p.sport && p.sport === member?.preferredSport) ||
    (CLASS_SPORTS.includes(member?.preferredSport || "") && programs.find((p) => p.key === "fitness")) ||
    programs[0] ||
    // a new partner club may not have set up its programmes yet
    { key: "none", name: "Membership", monthly: 0 }
  );
}

/** Fee for the member's programme and category (or their negotiated fee): monthly price × months. */
export function membershipPlanFor(settings: SiteSettings, input?: MembershipPriceInput): PlanPrices {
  const fee = input?.monthlyFee && input.monthlyFee > 0
    ? input.monthlyFee
    : programMonthlyFee(programFor(settings, input), input?.champType, input?.gender);
  return {
    monthly: fee,
    quarterly: fee * 3,
    "half yearly": fee * 6,
    yearly: fee * 12,
  };
}

export function calculateMembershipPrice(settings: SiteSettings, input: MembershipPriceInput): number {
  const type = (SUBSCRIPTION_TYPES as readonly string[]).includes(input.subscriptionType)
    ? (input.subscriptionType as SubscriptionType)
    : "monthly";
  const base = membershipPlanFor(settings, input)[type];
  const surcharge = input.mode === "flexible"
    ? settings.membership.flexibleSurchargePerMonth * SUBSCRIPTION_MONTHS[type]
    : 0;
  return base + surcharge;
}

/** Normalises a WhatsApp number to international format without '+', e.g. 919342090194. */
export function waNumber(raw: string): string {
  const digits = (raw || "").replace(/\D/g, "");
  return digits.length === 10 ? `91${digits}` : digits;
}
