// Pure attendance maths shared by client and server: IST day strings, streaks, the month
// board and the public (first name + initial) form of a member's name. No DB access here —
// lib/attendance.server.ts feeds it.

export const DAY_MS = 24 * 60 * 60 * 1000;
const IST_MS = 330 * 60 * 1000;

/** Today's IST calendar date as YYYY-MM-DD. */
export const istToday = () => new Date(Date.now() + IST_MS).toISOString().slice(0, 10);
/** The IST calendar date of an instant. */
export const istDate = (d: Date | string | number) => new Date(new Date(d).getTime() + IST_MS).toISOString().slice(0, 10);
export const toUtc = (ymd: string) => Date.UTC(+ymd.slice(0, 4), +ymd.slice(5, 7) - 1, +ymd.slice(8, 10));
const fromUtc = (ms: number) => new Date(ms).toISOString().slice(0, 10);
export const addDays = (ymd: string, n: number) => fromUtc(toUtc(ymd) + n * DAY_MS);
/** 0 = Sunday … 6 = Saturday */
export const dayOfWeek = (ymd: string) => new Date(toUtc(ymd)).getUTCDay();
export const monthOf = (ymd: string) => ymd.slice(0, 7);
export const isYmd = (s: unknown): s is string => typeof s === "string" && /^\d{4}-\d{2}-\d{2}$/.test(s);
export const isMonth = (s: unknown): s is string => typeof s === "string" && /^\d{4}-\d{2}$/.test(s);

/** First and last day of a YYYY-MM month. */
export function monthRange(month: string): { from: string; to: string } {
  const y = +month.slice(0, 4);
  const m = +month.slice(5, 7);
  return { from: `${month}-01`, to: fromUtc(Date.UTC(y, m, 0)) };
}
export const prevMonth = (month: string) => addDays(`${month}-01`, -1).slice(0, 7);
export const nextMonth = (month: string) => addDays(monthRange(month).to, 1).slice(0, 7);
const MONTHS = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];
export const monthLabel = (month: string) => `${MONTHS[+month.slice(5, 7) - 1]} ${month.slice(0, 4)}`;
export const shortDate = (ymd: string) => `${+ymd.slice(8, 10)} ${MONTHS[+ymd.slice(5, 7) - 1].slice(0, 3)}`;

/** "6:12 pm" in IST for any instant. */
export function istTime(d: Date | string | number): string {
  const t = new Date(new Date(d).getTime() + IST_MS);
  const h = t.getUTCHours();
  const m = t.getUTCMinutes();
  return `${h % 12 || 12}:${String(m).padStart(2, "0")} ${h < 12 ? "am" : "pm"}`;
}

/** Minutes between two instants, never negative. */
export const minutesBetween = (a: Date | string, b: Date | string) => Math.max(0, Math.round((new Date(b).getTime() - new Date(a).getTime()) / 60000));

export function fmtMinutes(min: number): string {
  const m = Math.max(0, Math.round(min));
  const h = Math.floor(m / 60);
  return h > 0 ? `${h}h ${m % 60}m` : `${m}m`;
}

/** What the public pages show: first name plus the initial of the next word ("Arjun K."). */
export function publicName(name: string): string {
  const words = String(name || "").trim().split(/\s+/).filter(Boolean);
  if (words.length === 0) return "A champ";
  if (words.length === 1) return words[0];
  return `${words[0]} ${words[1][0].toUpperCase()}.`;
}

export const firstName = (name: string) => String(name || "").trim().split(/\s+/)[0] || "";

/** Days the club does not expect anyone: Sunday. Attendance on these days still counts. */
export const WEEKLY_OFF = [0];

export interface StreakInfo {
  /** Days in a row up to today (today counts once attended; it never breaks the run until it's over). */
  current: number;
  /** Longest run ever in the window. */
  best: number;
  /** The most recent day attended. */
  lastDay: string | null;
}

/**
 * Days in a row. A day counts when the member attended. A day the club was closed — nobody
 * at all checked in, so holidays and rain days — or a weekly-off day never breaks the run,
 * and neither does today until it is over. Any other club day missed ends it.
 */
export function computeStreak(member: Set<string>, clubDays: Set<string>, today: string, weeklyOff: number[] = WEEKLY_OFF): StreakInfo {
  const sorted = Array.from(clubDays).sort();
  if (sorted.length === 0 || member.size === 0) return { current: 0, best: 0, lastDay: null };
  const earliest = sorted[0];
  let current = 0;
  let lastDay: string | null = null;
  let d = today;
  for (let i = 0; i < 400 && d >= earliest; i++) {
    if (member.has(d)) {
      current++;
      if (!lastDay) lastDay = d;
    } else if (d !== today && clubDays.has(d) && !weeklyOff.includes(dayOfWeek(d))) {
      break;
    }
    d = addDays(d, -1);
  }
  let best = 0;
  let run = 0;
  for (const day of sorted) {
    if (member.has(day)) {
      run++;
      if (run > best) best = run;
    } else if (!weeklyOff.includes(dayOfWeek(day))) {
      run = 0;
    }
  }
  if (!lastDay) lastDay = Array.from(member).sort().pop() || null;
  return { current, best: Math.max(best, current), lastDay };
}

export interface BoardMember {
  champId: string;
  name: string;
  sport?: string;
  champType?: string;
  /** Every day attended (any period — streaks look back further than the month). */
  days: Set<string>;
}

export interface BoardRow {
  champId: string;
  name: string;
  sport: string;
  champType: string;
  rank: number;
  /** Days attended in the month */
  days: number;
  /** Club days in the month the member missed */
  missed: number;
  streak: number;
  best: number;
  lastDay: string | null;
  /** Attended every club day of the month so far */
  full: boolean;
}

export interface MonthBoard {
  month: string;
  label: string;
  from: string;
  to: string;
  /** Last day counted — today for the current month, the month's last day for a past one */
  through: string;
  /** Club days in the month so far, weekly-off days excluded: what "full attendance" requires */
  clubDays: number;
  rows: BoardRow[];
}

/**
 * Ranks members for a month: days attended, then current streak. A club day is any day at
 * least one member attended (so a holiday nobody came for is not held against anyone);
 * full attendance means every club day of the month so far, Sundays not required.
 */
export function monthBoard(members: BoardMember[], clubDays: Set<string>, month: string, today: string, weeklyOff: number[] = WEEKLY_OFF): MonthBoard {
  const { from, to } = monthRange(month);
  const through = to < today ? to : today;
  const required = Array.from(clubDays).filter((d) => d >= from && d <= through && !weeklyOff.includes(dayOfWeek(d)));
  const rows: BoardRow[] = [];
  for (const m of members) {
    const inMonth = Array.from(m.days).filter((d) => d >= from && d <= to);
    if (inMonth.length === 0) continue;
    const missed = required.filter((d) => !m.days.has(d)).length;
    const streak = computeStreak(m.days, clubDays, today, weeklyOff);
    rows.push({
      champId: m.champId,
      name: m.name,
      sport: m.sport || "",
      champType: m.champType || "",
      rank: 0,
      days: inMonth.length,
      missed,
      streak: streak.current,
      best: streak.best,
      lastDay: streak.lastDay,
      full: required.length > 0 && missed === 0,
    });
  }
  rows.sort((a, b) => b.days - a.days || b.streak - a.streak || a.missed - b.missed || a.name.localeCompare(b.name));
  rows.forEach((r, i) => {
    // Equal days and streak share a rank
    r.rank = i > 0 && rows[i - 1].days === r.days && rows[i - 1].streak === r.streak ? rows[i - 1].rank : i + 1;
  });
  return { month, label: monthLabel(month), from, to, through, clubDays: required.length, rows };
}

// ---------- how long a check-in stays live ----------

/**
 * A door-QR check-in counts as "on the ground" for two hours. After that the session is over:
 * it is shown as ended at check-in + 2 h, the auto logout closes it with that time, and a fresh
 * scan starts a new session (after asking) instead of offering a check-out.
 */
export const SESSION_LIVE_MS = 2 * 60 * 60 * 1000;

export const sessionEndsAt = (loginTime: Date | string): Date => new Date(new Date(loginTime).getTime() + SESSION_LIVE_MS);

export const isLiveSession = (s: { status?: string; loginTime: Date | string }, now: number = Date.now()): boolean =>
  s.status === "active" && now - new Date(s.loginTime).getTime() < SESSION_LIVE_MS;
