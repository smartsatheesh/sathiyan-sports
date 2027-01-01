// The booking day and the "start + how long" picker on /bookslot. Pure: client and server.
//
// A booking day is one line of 48 half-hour slots from 5:00 AM on the chosen date to 5:00 AM the
// next morning, so an evening that runs past midnight is one continuous run instead of two
// grids. Positions 0–37 are the chosen date (05:00 … 23:30) and 38–47 are the next calendar day
// (00:00 … 04:30). A run (start position + number of slots) expands into exactly the
// "HH:mm - HH:mm" labels the Booking model, the conflict check and the chatbot already use:
// the part before midnight goes in `timeSlots` for the date, the part after in
// `nextDayTimeSlots` for the next day (or in `timeSlots` of the next day when the whole run is
// after midnight) — the split the old page asked customers to make by hand.
import { BlockedHours, EVENTS_SPORT, getCourt, isWeekendDate, ONE_HOUR_MINIMUM, SiteSettings } from "./pricing";

export const TIMELINE_SLOTS = 48;
export const DAY_START_MIN = 5 * 60; // the booking day starts at 5:00 AM
export const NEXT_DAY_FROM = (24 * 60 - DAY_START_MIN) / 30; // 38: positions from here are after midnight
const SLOT_MS = 30 * 60 * 1000;
const pad = (n: number) => String(n).padStart(2, "0");
const hhmm = (mins: number) => `${pad(Math.floor((mins % 1440) / 60))}:${pad(mins % 60)}`;
const clockMin = (t: string) => {
  const [h, m] = t.split(":").map(Number);
  return h * 60 + m;
};

/** Minutes from midnight at which the slot at this position starts. */
export const posMinutes = (pos: number) => (DAY_START_MIN + pos * 30) % 1440;
/** Stored label of the slot at this position: "17:30 - 18:00" (the last one before midnight is "23:30 - 00:00"). */
export const slotAt = (pos: number) => `${hhmm(DAY_START_MIN + pos * 30)} - ${hhmm(DAY_START_MIN + pos * 30 + 30)}`;
export const isNextDay = (pos: number) => pos >= NEXT_DAY_FROM;

/** "17:30 - 18:00" → 1050. Null for anything else. */
export function slotStartMin(slot: string): number | null {
  const m = /^(\d{2}):(\d{2})\s*-\s*\d{2}:\d{2}$/.exec(String(slot || "").trim());
  if (!m) return null;
  const mins = Number(m[1]) * 60 + Number(m[2]);
  return mins < 1440 ? mins : null;
}

/**
 * True for exactly one half-hour as it is stored: "17:30 - 18:00" ("23:30 - 00:00" is the last
 * before midnight). A label that only starts like one ("18:00 - 23:30") is not a slot: it would
 * be priced as half an hour and block nothing after 18:30.
 */
export function isHalfHourSlot(slot: string): boolean {
  const m = /^(\d{2}):(\d{2})\s*-\s*(\d{2}):(\d{2})$/.exec(String(slot || "").trim());
  if (!m) return false;
  const start = Number(m[1]) * 60 + Number(m[2]);
  const end = Number(m[3]) * 60 + Number(m[4]);
  return start < 1440 && start % 30 === 0 && end === (start + 30) % 1440;
}

/**
 * Where a stored slot sits on the booking day. `nextDay` says which list it came from: the next
 * calendar day's early hours (00:00–04:30) are positions 38–47; the chosen date's own early hours
 * belong to the previous booking day and have no position here.
 */
export function posOf(slot: string, nextDay: boolean): number | null {
  const m = slotStartMin(slot);
  if (m === null || m % 30 !== 0) return null;
  if (nextDay) return m < DAY_START_MIN ? NEXT_DAY_FROM + m / 30 : null;
  return m >= DAY_START_MIN ? (m - DAY_START_MIN) / 30 : null;
}

/** 1050 → "5:30 PM" */
export function time12(mins: number): string {
  const m = ((mins % 1440) + 1440) % 1440;
  const h24 = Math.floor(m / 60);
  return `${h24 % 12 === 0 ? 12 : h24 % 12}:${pad(m % 60)} ${h24 < 12 ? "AM" : "PM"}`;
}
/** Start time of a position: "5:30 PM" */
export const posTime = (pos: number) => time12(DAY_START_MIN + pos * 30);

export type SlotState = "free" | "past" | "booked" | "blocked";
export interface SlotInfo {
  pos: number;
  state: SlotState;
  /** May be part of a booking: free for everyone; past and blocked hours too for the owner */
  open: boolean;
  /** What a blocked slot is kept for ("Coaching") */
  label?: string;
}

/** How many of the booking day's slots have already ended (IST), for the day starting 5 AM on `dateYmd`. */
export function pastSlotCount(dateYmd: string, now: Date = new Date()): number {
  const dayStart = Date.parse(`${dateYmd}T05:00:00+05:30`);
  if (Number.isNaN(dayStart)) return 0;
  return Math.max(0, Math.min(TIMELINE_SLOTS, Math.floor((now.getTime() - dayStart) / SLOT_MS)));
}

/** The 48 slots of a booking day with their state. `owner` may book over past and blocked hours. */
export function buildTimeline(opts: {
  bookedSame: string[]; // booked slots of the chosen date
  bookedNext: string[]; // booked early-morning slots of the next day
  blocked?: BlockedHours[];
  pastCount: number;
  owner?: boolean;
}): SlotInfo[] {
  const booked = new Set<number>();
  for (const s of opts.bookedSame) {
    const p = posOf(s, false);
    if (p !== null) booked.add(p);
  }
  for (const s of opts.bookedNext) {
    const p = posOf(s, true);
    if (p !== null) booked.add(p);
  }
  return Array.from({ length: TIMELINE_SLOTS }, (_, pos): SlotInfo => {
    if (booked.has(pos)) return { pos, state: "booked", open: false };
    if (pos < opts.pastCount) return { pos, state: "past", open: Boolean(opts.owner) };
    const min = posMinutes(pos);
    const block = (opts.blocked || []).find((b) => min >= clockMin(b.start) && min < clockMin(b.end));
    if (block) return { pos, state: "blocked", open: Boolean(opts.owner), label: block.label };
    return { pos, state: "free", open: true };
  });
}

export interface DurationRule {
  minSlots: number;
  stepSlots: number;
  maxSlots: number;
}
const MAX_SLOTS = 12; // 6 hours in one booking; the owner's "all slots" grid goes further
const EVENT_MAX_SLOTS = 36; // a function can take the day: up to 18 hours
const DURATION_CHOICES = [1, 2, 3, 4, 5, 6, 8, 10, 12, 16, 24, 36];

/**
 * Shortest booking, step and longest booking (in slots) for a sport on a date: the same rules
 * `bookingRuleError` enforces. The owner books any length on any day — 30 minutes upwards in
 * 30-minute steps, also on weekday turf — because the server skips those rules for the owner too.
 * Functions and Events run from 1 hour up to 18 hours.
 */
export function durationRule(settings: SiteSettings, sport: string, dateYmd: string, owner = false): DurationRule {
  const maxSlots = sport === EVENTS_SPORT ? EVENT_MAX_SLOTS : MAX_SLOTS;
  if (owner) return { minSlots: 1, stepSlots: 1, maxSlots };
  const court = getCourt(settings, sport);
  const block = dateYmd && !isWeekendDate(settings, dateYmd) ? court?.weekdayBlockHours || 0 : 0;
  if (block > 0) {
    const step = block * 2;
    return { minSlots: step, stepSlots: step, maxSlots: Math.max(step, Math.floor(maxSlots / step) * step) };
  }
  return { minSlots: ONE_HOUR_MINIMUM.includes(sport) ? 2 : 1, stepSlots: 1, maxSlots };
}

/** The lengths offered for a rule: weekday turf 2 h / 4 h / 6 h; otherwise 30 min steps to 3 h, then 4, 5 and 6 h (functions also 8, 12 and 18 h). */
export function durationChoices(rule: DurationRule): number[] {
  if (rule.stepSlots > 1) {
    const out: number[] = [];
    for (let n = rule.minSlots; n <= rule.maxSlots; n += rule.stepSlots) out.push(n);
    return out;
  }
  return DURATION_CHOICES.filter((n) => n >= rule.minSlots && n <= rule.maxSlots);
}

/** Number of open slots in a row from `start`. */
export function openRun(slots: SlotInfo[], start: number): number {
  let n = 0;
  while (start + n < slots.length && slots[start + n].open) n++;
  return n;
}
/** The lengths that fit from `start`. */
export const durationsFrom = (slots: SlotInfo[], start: number, rule: DurationRule) => {
  const run = openRun(slots, start);
  return durationChoices(rule).filter((n) => n <= run);
};
/** A booking can start here: the shortest allowed length fits. */
export const canStart = (slots: SlotInfo[], pos: number, rule: DurationRule) => openRun(slots, pos) >= rule.minSlots;

/** Why this slot can't be played in: "already booked", "kept for coaching", "has passed". Null when it is open. */
export function closedReason(slot: SlotInfo | undefined): string | null {
  if (!slot) return "the booking day ends at 5:00 AM";
  if (slot.open) return null;
  if (slot.state === "booked") return `${posTime(slot.pos)} is already booked`;
  if (slot.state === "blocked") return `${posTime(slot.pos)} is kept for ${(slot.label || "coaching").toLowerCase()}`;
  return `${posTime(slot.pos)} has passed`;
}
/** What stops a booking from running longer than `count` slots from `start`. */
export const limitReason = (slots: SlotInfo[], start: number, count: number) => closedReason(slots[start + count]);

/** A run → the slot labels to store: before midnight for the date, after midnight for the next day. */
export function expandRun(start: number, count: number): { same: string[]; next: string[] } {
  const same: string[] = [];
  const next: string[] = [];
  for (let pos = start; pos < start + count && pos < TIMELINE_SLOTS; pos++) (isNextDay(pos) ? next : same).push(slotAt(pos));
  return { same, next };
}

/** The run a stored selection is. Null when it is empty or not one continuous run on the booking day. */
export function runOf(same: string[], next: string[]): { start: number; count: number } | null {
  const positions = [...same.map((s) => posOf(s, false)), ...next.map((s) => posOf(s, true))];
  if (!positions.length || positions.some((p) => p === null)) return null;
  const sorted = [...new Set(positions as number[])].sort((a, b) => a - b);
  if (sorted.length !== positions.length) return null;
  for (let i = 1; i < sorted.length; i++) if (sorted[i] !== sorted[i - 1] + 1) return null;
  return { start: sorted[0], count: sorted.length };
}

/** "2 h", "1½ h", "30 min" for a number of slots. */
export function durationText(slots: number): string {
  if (slots === 1) return "30 min";
  const h = Math.floor(slots / 2);
  return `${h}${slots % 2 ? "½" : ""} h`;
}

/** Start and end of a run in words, and which day each falls on. */
export function runSummary(start: number, count: number) {
  return {
    from: posTime(start),
    to: posTime(start + count),
    hours: durationText(count),
    startsNextDay: isNextDay(start),
    endsNextDay: start + count > NEXT_DAY_FROM,
  };
}

/** The first of these slots on `dateYmd` (IST) that has already ended, or null. */
export function endedSlot(dateYmd: string, slots: string[], now: Date = new Date()): string | null {
  const dayStart = Date.parse(`${String(dateYmd).slice(0, 10)}T00:00:00+05:30`);
  if (Number.isNaN(dayStart)) return null;
  for (const slot of slots) {
    const m = slotStartMin(slot);
    if (m !== null && dayStart + (m + 30) * 60000 <= now.getTime()) return slot;
  }
  return null;
}

/** The earliest date a customer can pick: today's booking day in IST (yesterday's until 5 AM). "YYYY-MM-DD". */
export function currentBookingDay(now: Date = new Date()): string {
  const ist = new Date(now.getTime() + 330 * 60000 - DAY_START_MIN * 60000);
  return `${ist.getUTCFullYear()}-${pad(ist.getUTCMonth() + 1)}-${pad(ist.getUTCDate())}`;
}
