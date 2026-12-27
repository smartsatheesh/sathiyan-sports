import mongoose from "mongoose";
import Expense from "@/app/models/Expense";
import Subscription from "@/app/models/Subscription";
import Booking from "@/app/models/Booking";
import Player from "@/app/models/Player";
import Payment from "@/app/models/Payment";
import { getSiteSettings } from "@/app/lib/settings.server";
import { getISTDayStart, toISTDateString } from "@/app/lib/istDate";
import { PAID_BOOKING_STATUSES } from "@/app/lib/bookingPayment";
import { slotStartMin, time12 } from "@/app/lib/bookingSlots";
import { isYmd } from "@/app/lib/feePeriod";
import {
  bookingCategory,
  incomeKind,
  IncomeKind,
  isIncomeCategory,
  LEGACY_INCOME_CATEGORIES,
  memberCategory,
  NOT_RECORDED,
  receiverFor,
  TOURNAMENT_CATEGORY,
} from "@/app/lib/categories";

// The money ledger behind /admin/expenses ("Money"): every rupee in and out, month by month,
// plus the running reserve cash. Money in = member fees (by payment date), court bookings (by
// the day the money came in: `paidOn`, or the play date for bookings paid before that field
// existed), tournament entry fees (paid registrations, by registration date) and manual
// income entries (reserve money, land sale, sponsorship…). Money out = expense entries.
// Reserve cash = opening balance (Settings) + every month's net since the opening month.
// A report (one month, or any date range) also lists money in by *source* under the app-wide
// category names of lib/categories.ts — fees as "<Preferred Sport> · <Champion Type>", bookings
// as "<sport> booking", tournament entries — with what the app counted beside the manual
// entries of the same category, and who received the money (fees, bookings and entries alike), so
// cash can be tallied line by line and person by person. Whatever has no receiver is listed as
// `unrecorded`, and `setReceivers` fills it in from the Money page.

const IST_OFFSET_MS = 330 * 60 * 1000;
const IST_TZ = "+05:30";
const MONTH_RE = /^\d{4}-(0[1-9]|1[0-2])$/;
const DAY_MS = 24 * 60 * 60 * 1000;
const MAX_RANGE_DAYS = 800;

export type EntryType = "expense" | "income";

export interface MonthTotals {
  fees: number;
  bookings: number;
  tournaments: number;
  otherIncome: number; // manual income entries
  spent: number; // expense entries
}

const emptyTotals = (): MonthTotals => ({ fees: 0, bookings: 0, tournaments: 0, otherIncome: 0, spent: 0 });
export const incomeOf = (t: MonthTotals) => t.fees + t.bookings + t.tournaments + t.otherIncome;
export const netOf = (t: MonthTotals) => incomeOf(t) - t.spent;

/** [start, end) of a calendar month in India time, from "YYYY-MM". */
export function istMonthRange(month: string): { start: Date; end: Date } {
  const [y, m] = month.split("-").map(Number);
  return {
    start: new Date(Date.UTC(y, m - 1, 1) - IST_OFFSET_MS),
    end: new Date(Date.UTC(y, m, 1) - IST_OFFSET_MS),
  };
}

export function previousMonth(month: string): string {
  const [y, m] = month.split("-").map(Number);
  const d = new Date(Date.UTC(y, m - 2, 1));
  return `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, "0")}`;
}

export function monthOf(date: Date): string {
  const d = new Date(date.getTime() + IST_OFFSET_MS);
  return `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, "0")}`;
}

const PAID_BOOKING = { paymentStatus: { $in: PAID_BOOKING_STATUSES }, bookingStatus: { $ne: "cancelled" } };
// A paid booking counts on the day its money came in
const BOOKING_MONEY_DATE = { $ifNull: ["$paidOn", "$date"] };
const paidBookingsIn = (start: Date, end: Date) => [
  { $match: PAID_BOOKING },
  { $addFields: { moneyDate: BOOKING_MONEY_DATE } },
  { $match: { moneyDate: { $gte: start, $lt: end } } },
];
const PAID_PLAYER = { paymentStatus: "completed", registrationFee: { $gt: 0 } };

/** Money in and out grouped by IST month ("YYYY-MM") for every source, within [start, end). */
export async function totalsByMonth(start: Date, end: Date): Promise<Record<string, MonthTotals>> {
  const byMonth = (field: string) => ({ $dateToString: { format: "%Y-%m", date: `$${field}`, timezone: IST_TZ } });
  const [ledger, fees, bookings, tournaments] = await Promise.all([
    (Expense.aggregate as any)([
      { $match: { date: { $gte: start, $lt: end } } },
      { $group: { _id: { month: byMonth("date"), type: { $ifNull: ["$type", "expense"] } }, total: { $sum: "$amount" } } },
    ]),
    (Subscription.aggregate as any)([
      { $match: { paymentStatus: "Paid", lastPaymentDate: { $gte: start, $lt: end } } },
      { $group: { _id: byMonth("lastPaymentDate"), total: { $sum: "$amount" } } },
    ]),
    (Booking.aggregate as any)([
      ...paidBookingsIn(start, end),
      { $group: { _id: byMonth("moneyDate"), total: { $sum: "$totalAmount" } } },
    ]),
    (Player.aggregate as any)([
      { $match: { ...PAID_PLAYER, registeredAt: { $gte: start, $lt: end } } },
      { $group: { _id: byMonth("registeredAt"), total: { $sum: "$registrationFee" } } },
    ]),
  ]);

  const out: Record<string, MonthTotals> = {};
  const at = (m: string) => (out[m] ||= emptyTotals());
  for (const r of ledger) {
    if (r._id.type === "income") at(r._id.month).otherIncome += r.total || 0;
    else at(r._id.month).spent += r.total || 0;
  }
  for (const r of fees) at(r._id).fees += r.total || 0;
  for (const r of bookings) at(r._id).bookings += r.total || 0;
  for (const r of tournaments) at(r._id).tournaments += r.total || 0;
  return out;
}

function sumTotals(months: Record<string, MonthTotals>): MonthTotals {
  const t = emptyTotals();
  for (const m of Object.values(months)) {
    t.fees += m.fees; t.bookings += m.bookings; t.tournaments += m.tournaments; t.otherIncome += m.otherIncome; t.spent += m.spent;
  }
  return t;
}

/** Reserve cash at an instant: opening balance + net of everything from the opening month until then. */
async function balanceAt(end: Date, opening: { openingBalance: number; openingMonth: string }) {
  const start = opening.openingMonth ? istMonthRange(opening.openingMonth).start : new Date(0);
  if (end <= start) return opening.openingBalance;
  return opening.openingBalance + netOf(sumTotals(await totalsByMonth(start, end)));
}

function sumBy(rows: any[], key: string): { name: string; total: number }[] {
  const totals: Record<string, number> = {};
  for (const r of rows) {
    const k = r[key] || "Other";
    totals[k] = (totals[k] || 0) + (r.amount || 0);
  }
  return Object.entries(totals)
    .map(([name, total]) => ({ name, total }))
    .sort((a, b) => b.total - a.total);
}

export interface IncomeSource {
  name: string; // an app-wide category: "Football · Kids", "Football booking", "Reserve money"…
  kind: IncomeKind; // membership / booking / other
  app: number; // counted by the app: fees, bookings, tournament entries
  entered: number; // money-in entries typed into the ledger
  total: number;
}

export interface IncomeReceiver {
  name: string; // who received the money ("Not recorded" when nobody was named)
  fees: number; // member fees they took (Subscription.receivedBy)
  bookings: number; // booking money they took (Booking.receivedBy)
  entered: number; // money-in entries they received (Expense.paidBy)
  total: number;
}

/** A fee payment or paid booking that nobody is recorded as having received. */
export interface UnrecordedItem {
  kind: "fee" | "booking";
  id: string;
  title: string; // "Vihana · S26086" / "Cricket booking · Viswa"
  detail: string; // "Fee for 1 Nov – 30 Nov 2026 · UPI" / "Played 12 Dec 2026, 8:00 PM – 10:00 PM"
  amount: number;
  date: string; // "YYYY-MM-DD" (IST) the money came in
}

/**
 * One payment the app counted as money in — a member's fee, a paid booking or a tournament
 * entry: what stands behind every "In the app" figure of the Money page, so a figure can be
 * opened and followed back to where it was recorded.
 */
export interface IncomeItem {
  kind: "fee" | "booking" | "tournament";
  id: string;
  title: string; // "Vihana · S26086" / "Cricket booking · Viswa" / "Arjun / Kumar · Winter Cup"
  detail: string; // "Fee for 1 Nov – 30 Nov 2026 · UPI" / "Played 12 Dec 2026, 8:00 PM – 10:00 PM"
  amount: number;
  date: string; // "YYYY-MM-DD" (IST) the money came in
  category: string; // the "Money in by source" line it is counted under
  receivedBy: string; // who took the money; "" = nobody named (a tournament entry never has a person)
  /**
   * Fees only: the month the paid period began in against the month the money came in —
   * "earlier" = a fee for a previous month paid late, "later" = paid ahead.
   */
  paidFor?: FeeTiming;
  /** What finds it where it was recorded: the ChampID on the fee board, the play date in Bookings */
  find?: string;
  /**
   * Fees only: the member is no longer subscribed, so the fee board does not list them — the
   * payment is changed (or removed) from the member editor, Users → edit.
   */
  offBoard?: boolean;
}

export type FeeTiming = "current" | "earlier" | "later";
export type FeeTimingTotals = Record<FeeTiming, { total: number; count: number }>;

/** A fee is late when its period began in a month before the one the money came in; ahead when it begins in a later one. */
export function feeTiming(periodStart: Date | string | null | undefined, paidOn: Date | string | null | undefined): FeeTiming {
  if (!periodStart || !paidOn) return "current";
  const period = monthOf(new Date(periodStart));
  const paid = monthOf(new Date(paidOn));
  return period < paid ? "earlier" : period > paid ? "later" : "current";
}

const KIND_ORDER: Record<IncomeKind, number> = { membership: 0, booking: 1, other: 2 };

const dayText = (d: Date | string | null | undefined, year = true) =>
  d ? new Intl.DateTimeFormat("en-IN", { day: "numeric", month: "short", ...(year && { year: "numeric" }), timeZone: "Asia/Kolkata" }).format(new Date(d)) : "";

/** "8:00 PM – 10:00 PM" for a run of stored "HH:mm - HH:mm" slots; named sessions are listed as they are. */
function slotSpan(slots: string[]): string {
  const list = slots.map((s) => String(s || "").trim()).filter(Boolean);
  if (!list.length) return "";
  const first = slotStartMin(list[0]);
  const end = /-\s*(\d{2}):(\d{2})$/.exec(list[list.length - 1]);
  return first === null || !end ? list.join(", ") : `${time12(first)} – ${time12(Number(end[1]) * 60 + Number(end[2]))}`;
}

/**
 * Money in for [start, end) by source and by receiver. Fees take the member's registration
 * ("<Preferred Sport> · <Champion Type>"), bookings their /bookslot sport, so the rows carry the
 * same names as the money-in categories. Fees, bookings and entries all go to whoever received
 * them; tournament entries have no receiver. Every figure is added up from `items` — one row per
 * fee, booking and tournament entry — so the list behind a figure always adds up to it.
 */
async function incomeBreakdown(start: Date, end: Date, incomeEntries: any[]): Promise<{
  sources: IncomeSource[];
  byReceiver: IncomeReceiver[];
  unrecorded: UnrecordedItem[];
  items: IncomeItem[];
  feeTiming: FeeTimingTotals;
}> {
  const [fees, bookings, tournaments] = await Promise.all([
    (Subscription.aggregate as any)([
      { $match: { paymentStatus: "Paid", lastPaymentDate: { $gte: start, $lt: end } } },
      { $lookup: { from: "users", localField: "userId", foreignField: "_id", as: "member" } },
      { $unwind: { path: "$member", preserveNullAndEmptyArrays: true } },
      { $project: { amount: 1, preferredSport: 1, receivedBy: 1, startDate: 1, endDate: 1, lastPaymentDate: 1, paymentMethod: 1, userName: 1, champId: 1, "member.name": 1, "member.champId": 1, "member.champType": 1, "member.preferredSport": 1, "member.subscribed": 1 } },
    ]),
    (Booking.aggregate as any)([
      ...paidBookingsIn(start, end),
      { $project: { sport: 1, court: 1, totalAmount: 1, receivedBy: 1, moneyDate: 1, date: 1, nextDayDate: 1, timeSlots: 1, nextDayTimeSlots: 1, customerName: 1 } },
    ]),
    (Player.aggregate as any)([
      { $match: { ...PAID_PLAYER, registeredAt: { $gte: start, $lt: end } } },
      { $lookup: { from: "tournaments", localField: "tournamentId", foreignField: "_id", as: "tournament" } },
      { $project: { name: 1, partnerName: 1, partner: 1, teamName: 1, category: 1, registrationFee: 1, registeredAt: 1, "tournament.name": 1 } },
    ]),
  ]);

  const items: IncomeItem[] = [];
  for (const f of fees) {
    if (!(f.amount > 0)) continue; // a ₹0 payment (a free month, a leftover record) is no money
    const champId = f.member?.champId || f.champId || "";
    const name = String(f.member?.name || f.userName || "Member").trim();
    items.push({
      kind: "fee",
      id: String(f._id),
      title: [name, champId].filter(Boolean).join(" · "),
      detail: [`Fee for ${dayText(f.startDate, false)} – ${dayText(f.endDate)}`, f.paymentMethod].filter(Boolean).join(" · "),
      amount: f.amount,
      date: toISTDateString(f.lastPaymentDate),
      category: memberCategory(f.member?.preferredSport || f.preferredSport, f.member?.champType),
      receivedBy: f.receivedBy || "",
      paidFor: feeTiming(f.startDate, f.lastPaymentDate),
      find: champId || name,
      ...(f.member && !/^yes$/i.test(String(f.member.subscribed || "")) && { offBoard: true }),
    });
  }
  for (const b of bookings) {
    if (!(b.totalAmount > 0)) continue;
    const time = [slotSpan(b.timeSlots || []), slotSpan(b.nextDayTimeSlots || [])].filter(Boolean).join(" and ");
    items.push({
      kind: "booking",
      id: String(b._id),
      title: [bookingCategory(b.sport) + (b.court ? ` (${b.court})` : ""), String(b.customerName || "").trim()].filter(Boolean).join(" · "),
      detail: `Played ${dayText(b.date)}${time ? `, ${time}` : ""}`,
      amount: b.totalAmount,
      date: toISTDateString(b.moneyDate),
      category: bookingCategory(b.sport),
      receivedBy: b.receivedBy || "",
      find: b.date ? toISTDateString(b.date) : "",
    });
  }
  for (const t of tournaments) {
    const who = [String(t.teamName || t.name || "Entry").trim(), String(t.partnerName || t.partner || "").trim()].filter(Boolean).join(" / ");
    items.push({
      kind: "tournament",
      id: String(t._id),
      title: [who, t.tournament?.[0]?.name].filter(Boolean).join(" · "),
      detail: ["Tournament entry fee", t.category].filter(Boolean).join(" · "),
      amount: t.registrationFee,
      date: toISTDateString(t.registeredAt),
      category: TOURNAMENT_CATEGORY,
      receivedBy: "",
      find: String(t.name || "").trim(),
    });
  }
  items.sort((a, b) => a.date.localeCompare(b.date) || a.title.localeCompare(b.title));

  const rows = new Map<string, IncomeSource>();
  const add = (name: string, key: "app" | "entered", amount: number) => {
    if (!amount) return;
    const r = rows.get(name) || { name, kind: incomeKind(name), app: 0, entered: 0, total: 0 };
    r[key] += amount || 0;
    r.total = r.app + r.entered;
    rows.set(name, r);
  };
  const people = new Map<string, IncomeReceiver>();
  const receive = (name: string, key: "fees" | "bookings" | "entered", amount: number) => {
    if (!amount) return;
    const r = people.get(name) || { name, fees: 0, bookings: 0, entered: 0, total: 0 };
    r[key] += amount || 0;
    r.total = r.fees + r.bookings + r.entered;
    people.set(name, r);
  };
  const timing: FeeTimingTotals = { current: { total: 0, count: 0 }, earlier: { total: 0, count: 0 }, later: { total: 0, count: 0 } };

  for (const item of items) {
    add(item.category, "app", item.amount);
    if (item.kind === "tournament") continue; // no person
    receive(item.receivedBy || NOT_RECORDED, item.kind === "fee" ? "fees" : "bookings", item.amount);
    if (item.kind === "fee") {
      timing[item.paidFor || "current"].total += item.amount;
      timing[item.paidFor || "current"].count++;
    }
  }
  for (const e of incomeEntries) {
    add(LEGACY_INCOME_CATEGORIES[e.category] || e.category || "Other income", "entered", e.amount);
    receive(e.paidBy || NOT_RECORDED, "entered", e.amount);
  }
  return {
    sources: [...rows.values()].sort((a, b) => KIND_ORDER[a.kind] - KIND_ORDER[b.kind] || b.total - a.total || a.name.localeCompare(b.name)),
    byReceiver: [...people.values()].sort((a, b) => b.total - a.total),
    unrecorded: items
      .filter((i) => i.kind !== "tournament" && !i.receivedBy)
      .map((i) => ({ kind: i.kind as "fee" | "booking", id: i.id, title: i.title, detail: i.detail, amount: i.amount, date: i.date })),
    items,
    feeTiming: timing,
  };
}

/**
 * Names who received fee payments / paid bookings that have no receiver yet (the "Not recorded"
 * line of the Money page). Only fills a missing name — a recorded receiver is changed where the
 * payment was recorded (fee board, booking editor). Returns [how many were updated, error].
 */
export async function setReceivers(items: unknown, receivedBy: unknown): Promise<[number, string | null]> {
  const people = (await getSiteSettings()).expenses.people;
  const person = receiverFor(String(receivedBy || ""), people);
  if (!person) return [0, `Choose who received the money: ${people.join(", ")}`];
  if (!Array.isArray(items) || items.length === 0 || items.length > 500) return [0, "Choose the payments to update"];
  const missing = { $or: [{ receivedBy: { $exists: false } }, { receivedBy: null }, { receivedBy: "" }] };
  let done = 0;
  for (const item of items as { kind?: string; id?: string }[]) {
    if (!item || !mongoose.isValidObjectId(item.id)) continue;
    const _id = new mongoose.Types.ObjectId(String(item.id));
    if (item.kind === "fee") {
      // a targeted update: older periods fail full-document validation
      const r = await (Subscription.updateOne as any)({ _id, paymentStatus: "Paid", ...missing }, { $set: { receivedBy: person, updatedAt: new Date() } });
      if (r.modifiedCount) {
        done++;
        await (Payment.updateMany as any)({ kind: "subscription", refId: _id, status: "confirmed" }, { note: `Received by ${person}` });
      }
    } else if (item.kind === "booking") {
      const r = await (Booking.updateOne as any)({ _id, ...missing }, { $set: { receivedBy: person, updatedAt: new Date() } });
      if (r.modifiedCount) done++;
    }
  }
  return [done, null];
}

/** Entries, totals and breakdowns for [start, end): the part a month and a date range share. */
async function reportFor(start: Date, end: Date) {
  const [entries, months] = await Promise.all([
    (Expense.find as any)({ date: { $gte: start, $lt: end } }).sort({ date: -1, createdAt: -1 }).lean(),
    totalsByMonth(start, end),
  ]);
  const t = sumTotals(months);
  const expenses = entries.filter((e: any) => e.type !== "income");
  const incomeEntries = entries.filter((e: any) => e.type === "income");
  const { sources, byReceiver, unrecorded, items, feeTiming: timing } = await incomeBreakdown(start, end, incomeEntries);
  return {
    expenses,
    incomeEntries,
    totals: t,
    summary: {
      total: t.spent,
      byCategory: sumBy(expenses, "category"),
      byPerson: sumBy(expenses, "paidBy"),
      byMethod: sumBy(expenses.map((e: any) => ({ ...e, method: e.paymentMethod === "gpay" ? "UPI" : "Cash" })), "method"),
      income: {
        fees: t.fees,
        bookings: t.bookings,
        tournaments: t.tournaments,
        other: t.otherIncome,
        byCategory: sumBy(incomeEntries, "category"),
        sources,
        byReceiver,
        unrecorded,
        // every fee, booking and tournament entry behind the "In the app" figures
        items,
        // member fees by the month they were for: this one, an earlier one (paid late), a later one
        feeTiming: timing,
        total: incomeOf(t),
      },
      net: netOf(t),
    },
  };
}

export async function getMonthReport(month: string) {
  const { start, end } = istMonthRange(month);
  const settings = await getSiteSettings();
  const opening = settings.expenses;

  const [report, prevMonths, closing] = await Promise.all([
    reportFor(start, end),
    totalsByMonth(istMonthRange(previousMonth(month)).start, start),
    balanceAt(end, opening),
  ]);
  const prev = prevMonths[previousMonth(month)] || emptyTotals();
  const net = report.summary.net;
  // Reserve cash is only meaningful from the opening month onwards
  const tracked = !opening.openingMonth || month >= opening.openingMonth;

  return {
    expenses: report.expenses,
    incomeEntries: report.incomeEntries,
    summary: {
      ...report.summary,
      previousTotal: prev.spent,
      previousIncome: incomeOf(prev),
      reserve: {
        tracked,
        opening: tracked ? closing - net : null,
        closing: tracked ? closing : null,
        openingBalance: opening.openingBalance,
        openingMonth: opening.openingMonth,
      },
    },
  };
}

/** "YYYY-MM-DD" IST dates, both inclusive → the same report as a month, without the reserve cash. */
export async function getRangeReport(from: string, to: string) {
  const start = getISTDayStart(from);
  const end = new Date(getISTDayStart(to).getTime() + DAY_MS);
  const settings = await getSiteSettings();
  const report = await reportFor(start, end);
  return {
    expenses: report.expenses,
    incomeEntries: report.incomeEntries,
    range: { from, to, days: Math.round((end.getTime() - start.getTime()) / DAY_MS) },
    summary: {
      ...report.summary,
      previousTotal: 0,
      previousIncome: 0,
      reserve: { tracked: false, opening: null, closing: null, openingBalance: settings.expenses.openingBalance, openingMonth: settings.expenses.openingMonth },
    },
  };
}

/** A reason the from/to pair can't be reported, or null. */
export function rangeError(from: unknown, to: unknown): string | null {
  if (!isYmd(from) || !isYmd(to)) return "from and to must be dates (YYYY-MM-DD)";
  const days = (getISTDayStart(to).getTime() - getISTDayStart(from).getTime()) / DAY_MS;
  if (days < 0) return "The end date is before the start date";
  if (days > MAX_RANGE_DAYS) return "Choose a shorter range (up to about two years)";
  return null;
}

/** Twelve rows (Jan–Dec) of money in / out / net and the reserve cash at each month end. */
export async function getYearReport(year: number) {
  const settings = await getSiteSettings();
  const yearStart = istMonthRange(`${year}-01`).start;
  const yearEnd = istMonthRange(`${year + 1}-01`).start;
  const [months, opening] = await Promise.all([
    totalsByMonth(yearStart, yearEnd),
    balanceAt(yearStart, settings.expenses),
  ]);
  const openingMonth = settings.expenses.openingMonth;
  let reserve = opening;
  const rows = [];
  for (let m = 1; m <= 12; m++) {
    const month = `${year}-${String(m).padStart(2, "0")}`;
    const t = months[month] || emptyTotals();
    const tracked = !openingMonth || month >= openingMonth;
    if (tracked) reserve += netOf(t);
    rows.push({ month, ...t, income: incomeOf(t), net: netOf(t), reserve: tracked ? reserve : null });
  }
  const totals = sumTotals(months);
  return {
    year,
    opening,
    openingMonth,
    months: rows,
    totals: { ...totals, income: incomeOf(totals), net: netOf(totals) },
  };
}

export const isMonth = (v: unknown) => typeof v === "string" && MONTH_RE.test(v);

/** Validates and normalises a ledger entry from the request body. Returns [data, error]. */
export async function parseExpense(
  body: any,
  /** Editing an entry: its own name / category stay valid even if no longer on the Settings lists */
  keep: { paidBy?: boolean; category?: boolean } = {}
): Promise<[any, string | null]> {
  const settings = await getSiteSettings();
  const type: EntryType = body.type === "income" ? "income" : "expense";
  const amount = Number(body.amount);
  if (!Number.isFinite(amount) || amount <= 0 || amount > 100_000_000) return [null, "Enter an amount"];
  const description = String(body.description || "").trim();
  if (!description) return [null, type === "income" ? "Say where the money came from" : "Say what the money was for"];
  if (!settings.expenses.people.includes(body.paidBy) && !keep.paidBy) {
    return [null, type === "income" ? "Choose who received it" : "Choose who paid"];
  }
  // Money in: a membership ("Football · Kids") or booking ("Football booking") category from the
  // registration / bookslot options, or one of the owner's other categories. Money out: Settings.
  const known = type === "income"
    ? isIncomeCategory(String(body.category), settings.expenses.incomeCategories)
    : settings.expenses.categories.includes(body.category);
  if (!known && !keep.category) return [null, "Choose a category"];
  const paymentMethod = body.paymentMethod === "gpay" || body.paymentMethod === "upi" ? "gpay" : "cash";
  const date = body.date ? new Date(body.date) : new Date();
  if (Number.isNaN(date.getTime())) return [null, "Invalid date"];

  return [
    {
      type,
      amount,
      description: description.slice(0, 200),
      paidBy: String(body.paidBy),
      category: String(body.category),
      paymentMethod,
      transactionId: paymentMethod === "gpay" ? String(body.transactionId || "").trim() || undefined : undefined,
      date,
    },
    null,
  ];
}
