// Player performance board — pure types and maths shared by the pages and the server.
// A player's day is one or more logs (a training session or a match) carrying numbers
// (minutes, km, squats, games, goals, tackles…). Coaches log and approve; members (or the
// parent on a kid's account) can log too, pending a coach's approval. Periods are IST
// calendar days / Monday-to-Sunday weeks / months / years.

export type PeriodType = "day" | "week" | "month" | "year";
export const PERIOD_TYPES: PeriodType[] = ["day", "week", "month", "year"];
export const PERIOD_LABELS: Record<PeriodType, string> = { day: "Day", week: "Week", month: "Month", year: "Year" };

export type LogKind = "training" | "match";
export const LOG_KIND_LABELS: Record<LogKind, string> = { training: "Training", match: "Match" };

export type LogStatus = "pending" | "approved" | "rejected";

export type NoteKind = "feedback" | "parent_meet";
export const NOTE_KIND_LABELS: Record<NoteKind, string> = { feedback: "Coach feedback", parent_meet: "Parent meeting" };

export interface MetricDef {
  key: string;
  label: string;
  short: string;
  unit?: string;
  /** Only shown for members of these sports (undefined = every sport) */
  sports?: string[];
  max: number;
  step?: number;
  /** How a period total is formed: add the sessions up, or keep the best */
  aggregate: "sum" | "max";
}

export const METRICS: MetricDef[] = [
  { key: "minutes", label: "Session minutes", short: "Minutes", unit: "min", max: 600, aggregate: "sum" },
  { key: "distanceKm", label: "Distance run", short: "Km", unit: "km", max: 50, step: 0.1, aggregate: "sum" },
  { key: "squats", label: "Squats", short: "Squats", max: 2000, aggregate: "sum" },
  { key: "pushups", label: "Push-ups", short: "Push-ups", max: 2000, aggregate: "sum" },
  { key: "gamesPlayed", label: "Games played", short: "Games", max: 50, aggregate: "sum" },
  { key: "gamesWon", label: "Games won", short: "Won", max: 50, aggregate: "sum" },
  { key: "goals", label: "Goals scored", short: "Goals", sports: ["Football"], max: 50, aggregate: "sum" },
  { key: "assists", label: "Assists", short: "Assists", sports: ["Football"], max: 50, aggregate: "sum" },
  { key: "tackles", label: "Tackles & blocks (defence)", short: "Defence", sports: ["Football"], max: 100, aggregate: "sum" },
  { key: "saves", label: "Saves (goalkeeper)", short: "Saves", sports: ["Football"], max: 100, aggregate: "sum" },
  { key: "runs", label: "Runs scored", short: "Runs", sports: ["Cricket"], max: 500, aggregate: "sum" },
  { key: "wickets", label: "Wickets", short: "Wickets", sports: ["Cricket"], max: 20, aggregate: "sum" },
  { key: "catches", label: "Catches", short: "Catches", sports: ["Cricket"], max: 20, aggregate: "sum" },
  { key: "smashes", label: "Winning smashes", short: "Smashes", sports: ["Shuttle Badminton"], max: 200, aggregate: "sum" },
  { key: "longestRally", label: "Longest rally (shots)", short: "Best rally", sports: ["Shuttle Badminton"], max: 500, aggregate: "max" },
];

export const METRIC_BY_KEY: Record<string, MetricDef> = Object.fromEntries(METRICS.map((m) => [m.key, m]));

/** The metrics that make sense for a member of this sport. */
export const metricsFor = (sport?: string): MetricDef[] => METRICS.filter((m) => !m.sports || m.sports.includes(sport || ""));

/** Keep only known metrics with sensible numbers; returns [metrics, error]. */
export function parseMetrics(input: any, sport?: string): [Record<string, number>, string | null] {
  const allowed = new Set(metricsFor(sport).map((m) => m.key));
  const out: Record<string, number> = {};
  for (const [key, raw] of Object.entries(input || {})) {
    if (!allowed.has(key)) continue;
    if (raw === "" || raw === null || raw === undefined) continue;
    const def = METRIC_BY_KEY[key];
    const n = Number(raw);
    if (!Number.isFinite(n) || n < 0) return [{}, `${def.label} must be a number 0 or more`];
    if (n > def.max) return [{}, `${def.label} cannot be more than ${def.max}`];
    out[key] = def.step ? Math.round(n / def.step) * def.step : Math.round(n);
    if (def.step) out[key] = Number(out[key].toFixed(2));
  }
  if (Object.keys(out).length === 0) return [{}, "Enter at least one number (minutes, km, squats, games…)"];
  return [out, null];
}

// ---------- calendar (YYYY-MM-DD strings, timezone-proof) ----------

export const isYmd = (s: string) => /^\d{4}-(0[1-9]|1[0-2])-(0[1-9]|[12]\d|3[01])$/.test(s);
const DAY_MS = 86_400_000;
const toUTC = (ymd: string) => Date.UTC(Number(ymd.slice(0, 4)), Number(ymd.slice(5, 7)) - 1, Number(ymd.slice(8, 10)));
const fromUTC = (ms: number) => {
  const d = new Date(ms);
  return `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, "0")}-${String(d.getUTCDate()).padStart(2, "0")}`;
};
export const addDays = (ymd: string, n: number) => fromUTC(toUTC(ymd) + n * DAY_MS);
export const daysBetween = (a: string, b: string) => Math.round((toUTC(b) - toUTC(a)) / DAY_MS);

export interface Period {
  type: PeriodType;
  from: string;
  to: string; // inclusive
  label: string;
  /** anchors for the previous / next period */
  prev: string;
  next: string;
}

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
const pretty = (ymd: string) => `${Number(ymd.slice(8, 10))} ${MONTHS[Number(ymd.slice(5, 7)) - 1]} ${ymd.slice(0, 4)}`;

/** The period of `type` that contains `anchor`. Weeks run Monday to Sunday. */
export function periodFor(type: PeriodType, anchor: string): Period {
  if (type === "day") return { type, from: anchor, to: anchor, label: pretty(anchor), prev: addDays(anchor, -1), next: addDays(anchor, 1) };
  if (type === "week") {
    const dow = new Date(toUTC(anchor)).getUTCDay(); // 0 = Sunday
    const from = addDays(anchor, -((dow + 6) % 7));
    const to = addDays(from, 6);
    return { type, from, to, label: `${pretty(from)} – ${pretty(to)}`, prev: addDays(from, -7), next: addDays(from, 7) };
  }
  const y = Number(anchor.slice(0, 4));
  const m = Number(anchor.slice(5, 7));
  if (type === "month") {
    const from = `${anchor.slice(0, 7)}-01`;
    const to = fromUTC(Date.UTC(y, m, 0));
    const prevM = new Date(Date.UTC(y, m - 2, 1));
    const nextM = new Date(Date.UTC(y, m, 1));
    return { type, from, to, label: `${MONTHS[m - 1]} ${y}`, prev: fromUTC(prevM.getTime()), next: fromUTC(nextM.getTime()) };
  }
  return { type, from: `${y}-01-01`, to: `${y}-12-31`, label: String(y), prev: `${y - 1}-01-01`, next: `${y + 1}-01-01` };
}

// ---------- totals ----------

export interface LogLike {
  date: string;
  kind: LogKind;
  status: LogStatus;
  metrics: Record<string, number>;
  rating?: number | null;
}

export interface Totals {
  sessions: number; // approved logs
  training: number;
  matches: number;
  metrics: Record<string, number>;
  avgRating: number | null;
  pending: number;
}

/** Period totals from approved logs (pending ones are only counted). */
export function summarize(logs: LogLike[]): Totals {
  const t: Totals = { sessions: 0, training: 0, matches: 0, metrics: {}, avgRating: null, pending: 0 };
  let ratingSum = 0;
  let rated = 0;
  for (const l of logs) {
    if (l.status === "pending") t.pending++;
    if (l.status !== "approved") continue;
    t.sessions++;
    if (l.kind === "match") t.matches++;
    else t.training++;
    for (const [k, v] of Object.entries(l.metrics || {})) {
      const def = METRIC_BY_KEY[k];
      if (!def || !Number.isFinite(v)) continue;
      t.metrics[k] = def.aggregate === "max" ? Math.max(t.metrics[k] || 0, v) : Number(((t.metrics[k] || 0) + v).toFixed(2));
    }
    if (l.rating) {
      ratingSum += l.rating;
      rated++;
    }
  }
  t.avgRating = rated ? Number((ratingSum / rated).toFixed(1)) : null;
  return t;
}

/** Per-day rows for the period table (days with nothing logged are left out). */
export function byDay(logs: LogLike[]): { date: string; totals: Totals }[] {
  const map = new Map<string, LogLike[]>();
  for (const l of logs) map.set(l.date, [...(map.get(l.date) || []), l]);
  return Array.from(map.entries())
    .sort((a, b) => (a[0] < b[0] ? 1 : -1))
    .map(([date, list]) => ({ date, totals: summarize(list) }));
}

export const fmtMetric = (key: string, value: number) => {
  const def = METRIC_BY_KEY[key];
  const n = def?.step ? value.toFixed(1).replace(/\.0$/, "") : String(Math.round(value));
  return def?.unit ? `${n} ${def.unit}` : n;
};
