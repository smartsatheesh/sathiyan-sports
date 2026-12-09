// A member's training time: any number of 30-minute slots, picked on the registration form the
// way booking slots are. It is stored on User.preferredTimeSlot as text in the same 12-hour
// format the old 1-hour options used ("05:00 PM - 06:00 PM"), as one or more ranges joined by
// ", " ("06:00 AM - 07:30 AM, 05:00 PM - 06:00 PM"). An older member's value is simply a
// one-hour range, so nothing is migrated and screens that print the field keep working; code
// that *matches* slots (court occupancy, the slot stats, the attendance batch filter) compares
// half-hours with the helpers below instead of comparing strings. Pure: client and server.

export const HALF_HOURS_PER_DAY = 48;
const DAY_MIN = 24 * 60;
const pad = (n: number) => String(n).padStart(2, "0");

/** Minutes from midnight → "05:30 PM" (1440 → "12:00 AM"). */
export function to12h(mins: number): string {
  const m = ((mins % DAY_MIN) + DAY_MIN) % DAY_MIN;
  const h24 = Math.floor(m / 60);
  const h12 = h24 % 12 === 0 ? 12 : h24 % 12;
  return `${pad(h12)}:${pad(m % 60)} ${h24 < 12 ? "AM" : "PM"}`;
}

/** "5:30 pm" / "05:30 PM" / "17:30" → minutes from midnight; null when it is not a time. */
export function parseClock(text: string): number | null {
  const m = String(text || "").trim().match(/^(\d{1,2}):(\d{2})\s*([AaPp][Mm])?$/);
  if (!m) return null;
  let h = Number(m[1]);
  const min = Number(m[2]);
  const period = m[3]?.toUpperCase();
  if (min > 59 || h > 23 || (period && (h < 1 || h > 12))) return null;
  if (period === "PM" && h !== 12) h += 12;
  if (period === "AM" && h === 12) h = 0;
  return h * 60 + min;
}

/** Half-hour index (0 = 12:00 AM … 47 = 11:30 PM) → "05:00 PM - 05:30 PM". */
export const halfHourLabel = (i: number) => `${to12h(i * 30)} - ${to12h(i * 30 + 30)}`;

/**
 * The half-hours a stored value covers, in time order. "05:00 PM - 06:00 PM" → [34, 35];
 * ranges may be joined by commas and may run past midnight ("11:00 PM - 01:00 AM").
 * Anything that is not a time range (the old "-" placeholder, empty text) gives [].
 */
export function slotIndexes(value: string | null | undefined): number[] {
  const found = new Set<number>();
  for (const part of String(value || "").split(",")) {
    const [a, b] = part.split(/\s+[-–—]\s+/);
    const start = parseClock(a || "");
    let end = parseClock(b || "");
    if (start === null || end === null) continue;
    if (end <= start) end += DAY_MIN; // past midnight
    const first = Math.floor(start / 30);
    const last = Math.ceil(end / 30);
    for (let i = first; i < last && i < first + HALF_HOURS_PER_DAY; i++) found.add(i % HALF_HOURS_PER_DAY);
  }
  return [...found].sort((x, y) => x - y);
}

/** Half-hour indexes → stored text: back-to-back slots are joined, ranges are separated by ", ". */
export function formatSlots(indexes: number[]): string {
  const sorted = [...new Set(indexes.filter((i) => Number.isInteger(i) && i >= 0 && i < HALF_HOURS_PER_DAY))].sort((x, y) => x - y);
  const ranges: [number, number][] = [];
  for (const i of sorted) {
    const last = ranges[ranges.length - 1];
    if (last && last[1] === i) last[1] = i + 1;
    else ranges.push([i, i + 1]);
  }
  return ranges.map(([s, e]) => `${to12h(s * 30)} - ${to12h(e * 30)}`).join(", ");
}

/** The stored form of whatever a form or an older record holds; "" when it holds no time. */
export const normalizeSlots = (value: string | null | undefined) => formatSlots(slotIndexes(value));

/** True when the two values share at least one half-hour. */
export function slotsOverlap(a: string | null | undefined, b: string | null | undefined): boolean {
  const mine = new Set(slotIndexes(a));
  return slotIndexes(b).some((i) => mine.has(i));
}

/** "5:00 PM – 6:30 PM" for messages and labels (no leading zeros, en dash). */
export function slotsText(value: string | null | undefined): string {
  const text = normalizeSlots(value);
  return text ? text.replace(/\b0(\d:)/g, "$1").replace(/ - /g, " – ") : String(value || "");
}

/** "1 h 30 min" for a number of half-hour slots. */
export function slotsDuration(count: number): string {
  const h = Math.floor(count / 2);
  return [h ? `${h} h` : "", count % 2 ? "30 min" : ""].filter(Boolean).join(" ") || "0 min";
}

/** Half-hours in the order a picker shows them: the day starts at 5:00 AM and ends at 4:30 AM. */
export const PICKER_ORDER: number[] = Array.from({ length: HALF_HOURS_PER_DAY }, (_, k) => (k + 10) % HALF_HOURS_PER_DAY);
export const PICKER_GROUPS: { title: string; from: number; to: number }[] = [
  { title: "Morning", from: 10, to: 24 }, // 5:00 AM – 12:00 PM
  { title: "Afternoon", from: 24, to: 34 }, // 12:00 PM – 5:00 PM
  { title: "Evening", from: 34, to: 44 }, // 5:00 PM – 10:00 PM
  { title: "Night", from: 44, to: 58 }, // 10:00 PM – 5:00 AM
];
