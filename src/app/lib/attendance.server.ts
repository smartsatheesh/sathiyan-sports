// Attendance data for the admin register, the live/stats view, the month board (champs,
// streaks, full attendance) and the public "today at the ground" panel. A member is present
// on a day when they checked in with the door QR (Attendance) or the coach marked them in the
// register (AttendanceRecord) — both count once per day. Everything is IST calendar days.
import { connectToMongoose } from "@/app/server/mongodb";
import Attendance from "@/app/models/Attendance";
import AttendanceRecord from "@/app/models/AttendanceRecord";
import User from "@/app/models/User";
import { clubFilter, DEFAULT_CLUB } from "./clubs";
import { BoardRow, MonthBoard, addDays, isLiveSession, istToday, minutesBetween, monthBoard, monthOf, publicName, sessionEndsAt } from "./attendance";

/** How far back streaks look. */
const HISTORY_DAYS = 400;
const CACHE_MS = 60 * 1000;

export interface MemberInfo {
  champId: string;
  name: string;
  sport: string;
  champType: string;
  subscribed: boolean;
  userId: string;
}

/** Name, sport and category for a set of ChampIDs (Sathiyan's members only). */
export async function membersByChamp(champIds: Iterable<string>): Promise<Map<string, MemberInfo>> {
  const ids = Array.from(new Set(Array.from(champIds).filter(Boolean).map((c) => String(c).toUpperCase())));
  const out = new Map<string, MemberInfo>();
  if (ids.length === 0) return out;
  const users = await (User.find as any)({ champId: { $in: ids }, ...clubFilter(DEFAULT_CLUB) })
    .select("champId name preferredSport champType subscribed")
    .lean();
  for (const u of users) {
    out.set(String(u.champId).toUpperCase(), {
      champId: String(u.champId).toUpperCase(),
      name: u.name || u.champId,
      sport: u.preferredSport || "",
      champType: u.champType || "",
      subscribed: u.subscribed === "yes",
      userId: String(u._id),
    });
  }
  return out;
}

/** Every (member, day) pair from both stores in a date range, plus the days the club was open. */
export async function attendanceDays(from: string, to: string): Promise<{ byChamp: Map<string, Set<string>>; clubDays: Set<string> }> {
  const [qr, register] = await Promise.all([
    Attendance.aggregate([{ $match: { date: { $gte: from, $lte: to } } }, { $group: { _id: { c: "$champId", d: "$date" } } }]),
    AttendanceRecord.aggregate([{ $match: { isPresent: true, date: { $gte: from, $lte: to } } }, { $group: { _id: { c: "$champId", d: "$date" } } }]),
  ]);
  const byChamp = new Map<string, Set<string>>();
  const clubDays = new Set<string>();
  for (const row of [...qr, ...register]) {
    const c = String(row._id?.c || "").toUpperCase();
    const d = String(row._id?.d || "");
    if (!c || !/^\d{4}-\d{2}-\d{2}$/.test(d)) continue;
    if (!byChamp.has(c)) byChamp.set(c, new Set());
    byChamp.get(c)!.add(d);
    clubDays.add(d);
  }
  return { byChamp, clubDays };
}

// ---------- month board ----------

const boardCache = new Map<string, { at: number; board: MonthBoard }>();

/** Drop cached boards after a check-in or a register save. */
export function invalidateAttendanceCache() {
  boardCache.clear();
  liveCache = null;
}

/** The ranked month board: days, streaks, full attendance. Cached for a minute. */
export async function getMonthBoard(month?: string): Promise<MonthBoard> {
  const today = istToday();
  const m = month && /^\d{4}-\d{2}$/.test(month) ? month : monthOf(today);
  const hit = boardCache.get(m);
  if (hit && Date.now() - hit.at < CACHE_MS) return hit.board;
  await connectToMongoose();
  const { byChamp, clubDays } = await attendanceDays(addDays(today, -HISTORY_DAYS), today);
  const info = await membersByChamp(byChamp.keys());
  const members = Array.from(byChamp.entries()).map(([champId, days]) => {
    const u = info.get(champId);
    return { champId, name: u?.name || champId, sport: u?.sport, champType: u?.champType, days };
  });
  const board = monthBoard(members, clubDays, m, today);
  boardCache.set(m, { at: Date.now(), board });
  return board;
}

export interface Standing {
  month: string;
  days: number;
  clubDays: number;
  missed: number;
  streak: number;
  best: number;
  rank: number | null;
  of: number;
  full: boolean;
}

/** One member's place on this month's board (for the check-in screen and their own pages). */
export async function memberStanding(champId: string): Promise<Standing> {
  const board = await getMonthBoard();
  const row = board.rows.find((r) => r.champId === String(champId).toUpperCase());
  return {
    month: board.month,
    days: row?.days || 0,
    clubDays: board.clubDays,
    missed: row?.missed ?? board.clubDays,
    streak: row?.streak || 0,
    best: row?.best || 0,
    rank: row?.rank ?? null,
    of: board.rows.length,
    full: row?.full || false,
  };
}

// ---------- a day's sessions ----------

export interface SessionOut {
  id: string;
  champId: string;
  name: string;
  sport: string;
  champType: string;
  loginTime: string;
  logoutTime: string | null;
  minutes: number;
  status: "active" | "completed";
  isAutoLogout: boolean;
}

export const sessionOut = (s: any, info: Map<string, MemberInfo>): SessionOut => {
  const champId = String(s.champId || "").toUpperCase();
  const u = info.get(champId);
  const login = new Date(s.loginTime);
  // A check-in is live for two hours: an open session older than that is shown as ended at
  // check-in + 2 h (the auto logout closes it with the same time later)
  const stale = s.status !== "completed" && !isLiveSession(s);
  const logout: Date | null = s.logoutTime ? new Date(s.logoutTime) : stale ? sessionEndsAt(login) : null;
  return {
    id: String(s._id),
    champId,
    name: u?.name || champId,
    sport: u?.sport || "",
    champType: u?.champType || "",
    loginTime: login.toISOString(),
    logoutTime: logout ? logout.toISOString() : null,
    minutes: logout ? (s.logoutTime && Number(s.duration)) || minutesBetween(login, logout) : minutesBetween(login, new Date()),
    status: logout ? "completed" : "active",
    isAutoLogout: Boolean(s.isAutoLogout) || stale,
  };
};

export interface DayStats {
  date: string;
  summary: {
    /** People present today (QR or register), each once */
    checkedIn: number;
    /** Sessions still open */
    onGround: number;
    sessions: number;
    avgMinutes: number;
    totalMinutes: number;
    /** Present in the register only (no QR scan) */
    registerOnly: number;
  };
  sessions: SessionOut[];
  registerOnly: { champId: string; name: string }[];
  hourly: { hour: number; count: number }[];
  week: { date: string; people: number }[];
}

/** Everything the staff "Live & stats" tab shows for one day. */
export async function dayStats(date: string): Promise<DayStats> {
  await connectToMongoose();
  const [sessions, register, week] = await Promise.all([
    (Attendance.find as any)({ date }).sort({ loginTime: -1 }).lean(),
    (AttendanceRecord.find as any)({ date, isPresent: true }).select("champId").lean(),
    attendanceDays(addDays(date, -6), date),
  ]);
  const champIds = new Set<string>(sessions.map((s: any) => String(s.champId).toUpperCase()));
  const registerIds: string[] = register.map((r: any) => String(r.champId).toUpperCase());
  const registerOnlyIds: string[] = Array.from(new Set(registerIds.filter((c) => !champIds.has(c))));
  const info = await membersByChamp([...champIds, ...registerOnlyIds]);
  // Stale open sessions count as two-hour sessions (sessionOut ends them at check-in + 2 h)
  const outs = sessions.map((s: any) => sessionOut(s, info));
  const completed = outs.filter((o) => o.status === "completed" && o.minutes > 0);
  const totalMinutes = completed.reduce((t: number, o) => t + o.minutes, 0);
  const hours = new Map<number, number>();
  for (const s of sessions) {
    const h = new Date(new Date(s.loginTime).getTime() + 330 * 60 * 1000).getUTCHours();
    hours.set(h, (hours.get(h) || 0) + 1);
  }
  const perDay = new Map<string, number>();
  for (const days of week.byChamp.values()) for (const d of days) perDay.set(d, (perDay.get(d) || 0) + 1);
  return {
    date,
    summary: {
      checkedIn: champIds.size + registerOnlyIds.length,
      onGround: sessions.filter((s: any) => isLiveSession(s)).length,
      sessions: sessions.length,
      avgMinutes: completed.length ? Math.round(totalMinutes / completed.length) : 0,
      totalMinutes,
      registerOnly: registerOnlyIds.length,
    },
    sessions: outs,
    registerOnly: registerOnlyIds.map((c) => ({ champId: c, name: info.get(c)?.name || c })),
    hourly: Array.from(hours.entries()).map(([hour, count]) => ({ hour, count })).sort((a, b) => a.hour - b.hour),
    week: Array.from({ length: 7 }, (_, i) => addDays(date, i - 6)).map((d) => ({ date: d, people: perDay.get(d) || 0 })),
  };
}

// ---------- public live panel ----------

export interface PublicChamp {
  name: string;
  days: number;
  clubDays: number;
  streak: number;
  full: boolean;
  sport: string;
}

export interface LivePanel {
  date: string;
  checkedIn: number;
  onGround: number;
  latest: { name: string; time: string; status: "active" | "completed" }[];
  month: {
    month: string;
    label: string;
    clubDays: number;
    top: PublicChamp[];
    streaks: { name: string; streak: number }[];
    full: string[];
    players: number;
  };
  updatedAt: string;
}

let liveCache: { at: number; panel: LivePanel } | null = null;

const publicRow = (r: BoardRow, clubDays: number): PublicChamp => ({ name: publicName(r.name), days: r.days, clubDays, streak: r.streak, full: r.full, sport: r.sport });

/** The home page's live panel: today's numbers, the latest check-ins and the month's champs — first names only. */
export async function publicLive(): Promise<LivePanel> {
  if (liveCache && Date.now() - liveCache.at < CACHE_MS) return liveCache.panel;
  const today = istToday();
  const [stats, board] = await Promise.all([dayStats(today), getMonthBoard()]);
  const seen = new Set<string>();
  const latest: LivePanel["latest"] = [];
  for (const s of stats.sessions) {
    if (seen.has(s.champId)) continue;
    seen.add(s.champId);
    latest.push({ name: publicName(s.name), time: s.loginTime, status: s.status });
    if (latest.length >= 8) break;
  }
  const streaks = board.rows
    .filter((r) => r.streak > 1)
    .sort((a, b) => b.streak - a.streak || b.days - a.days)
    .slice(0, 2)
    .map((r) => ({ name: publicName(r.name), streak: r.streak }));
  const panel: LivePanel = {
    date: today,
    checkedIn: stats.summary.checkedIn,
    onGround: stats.summary.onGround,
    latest,
    month: {
      month: board.month,
      label: board.label,
      clubDays: board.clubDays,
      top: board.rows.slice(0, 3).map((r) => publicRow(r, board.clubDays)),
      streaks,
      full: board.rows.filter((r) => r.full).slice(0, 12).map((r) => publicName(r.name)),
      players: board.rows.length,
    },
    updatedAt: new Date().toISOString(),
  };
  liveCache = { at: Date.now(), panel };
  return panel;
}

/** Today's status for one member: the open session, or the last completed one. */
export async function todayFor(champId: string): Promise<{ date: string; active: SessionOut | null; last: SessionOut | null; sessions: number }> {
  await connectToMongoose();
  const today = istToday();
  const id = String(champId).toUpperCase();
  const sessions = await (Attendance.find as any)({ champId: id, date: today }).sort({ loginTime: -1 }).lean();
  const info = await membersByChamp([id]);
  // only a check-in within the last two hours counts as "on the ground"
  const active = sessions.find((s: any) => isLiveSession(s));
  const last = sessions.find((s: any) => s !== active);
  return { date: today, active: active ? sessionOut(active, info) : null, last: last ? sessionOut(last, info) : null, sessions: sessions.length };
}

