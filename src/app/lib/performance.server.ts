// Player performance board on the server: boards, logs, approvals, feedback notes.
// Maths and period rules come from lib/performance.ts.
import mongoose from "mongoose";
import { getServerSession } from "next-auth";
import { authOptions } from "@/app/lib/authConfig";
import { connectToMongoose } from "@/app/server/mongodb";
import User from "@/app/models/User";
import PerformanceLog from "@/app/models/PerformanceLog";
import PerformanceNote from "@/app/models/PerformanceNote";
import Attendance from "@/app/models/Attendance";
import AttendanceRecord from "@/app/models/AttendanceRecord";
import { Standing, memberStanding } from "./attendance.server";
import { toISTDateString } from "@/app/lib/istDate";
import { isStaff } from "@/app/lib/roles";
import {
  LogKind,
  METRICS,
  NOTE_KIND_LABELS,
  NoteKind,
  PERIOD_TYPES,
  Period,
  PeriodType,
  Totals,
  byDay,
  daysBetween,
  isYmd,
  metricsFor,
  parseMetrics,
  periodFor,
  summarize,
} from "@/app/lib/performance";

export class PerfError extends Error {
  status: number;
  constructor(message: string, status = 400) {
    super(message);
    this.status = status;
  }
}

export interface Actor {
  id: string;
  name: string;
  role: string;
}

/** The signed-in user with their current role from the database (null when not signed in). */
export async function actorFromSession(): Promise<Actor | null> {
  const session = await getServerSession(authOptions);
  if (!session?.user?.id) return null;
  await connectToMongoose();
  const u = await (User.findById as any)(session.user.id).select("role name").lean();
  if (!u) return null;
  return { id: String(u._id), name: u.name || session.user.name || "", role: u.role || "customer" };
}

const todayIST = () => toISTDateString(new Date());
const isId = (id: string) => mongoose.Types.ObjectId.isValid(id);
const canView = (actor: Actor, userId: string) => isStaff(actor.role) || actor.id === userId;

export interface LogOut {
  id: string;
  userId: string;
  date: string;
  kind: LogKind;
  metrics: Record<string, number>;
  note: string;
  coachNote: string;
  rating: number | null;
  status: "pending" | "approved" | "rejected";
  submittedByName: string;
  submittedRole: "staff" | "member";
  approvedByName: string;
  rejectReason: string;
  createdAt: string;
}

export interface NoteOut {
  id: string;
  userId: string;
  kind: NoteKind;
  kindLabel: string;
  date: string;
  text: string;
  rating: number | null;
  authorName: string;
  replies: { id: string; authorName: string; authorRole: "staff" | "member"; text: string; at: string }[];
  createdAt: string;
}

const logOut = (l: any): LogOut => ({
  id: String(l._id),
  userId: String(l.userId),
  date: l.date,
  kind: l.kind,
  metrics: l.metrics || {},
  note: l.note || "",
  coachNote: l.coachNote || "",
  rating: l.rating || null,
  status: l.status,
  submittedByName: l.submittedByName || "",
  submittedRole: l.submittedRole || "member",
  approvedByName: l.approvedByName || "",
  rejectReason: l.rejectReason || "",
  createdAt: l.createdAt ? new Date(l.createdAt).toISOString() : "",
});

const noteOut = (n: any): NoteOut => ({
  id: String(n._id),
  userId: String(n.userId),
  kind: n.kind,
  kindLabel: NOTE_KIND_LABELS[n.kind as NoteKind] || n.kind,
  date: n.date,
  text: n.text,
  rating: n.rating || null,
  authorName: n.authorName || "",
  replies: (n.replies || []).map((r: any) => ({
    id: String(r._id),
    authorName: r.authorName || "",
    authorRole: r.authorRole || "member",
    text: r.text,
    at: r.at ? new Date(r.at).toISOString() : "",
  })),
  createdAt: n.createdAt ? new Date(n.createdAt).toISOString() : "",
});

function parsePeriod(type: string, anchor: string): Period {
  const t = (PERIOD_TYPES.includes(type as PeriodType) ? type : "week") as PeriodType;
  const a = isYmd(anchor) ? anchor : todayIST();
  return periodFor(t, a);
}

/** Dates the player was marked present (QR check-ins and the desk register), within the period. */
async function attendanceDates(champId: string, from: string, to: string): Promise<string[]> {
  if (!champId) return [];
  const [qr, desk] = await Promise.all([
    (Attendance.distinct as any)("date", { champId, date: { $gte: from, $lte: to } }),
    (AttendanceRecord.distinct as any)("date", { champId, isPresent: true, date: { $gte: from, $lte: to } }),
  ]);
  return Array.from(new Set([...qr, ...desk])).sort();
}

// ---------- boards ----------

export interface PlayerBoard {
  player: { id: string; name: string; champId: string; sport: string; champType: string };
  period: Period;
  totals: Totals;
  days: { date: string; totals: Totals }[];
  logs: LogOut[];
  attendanceDays: number;
  attendanceDates: string[];
  /** Current streak and this month's rank from the attendance board */
  standing: Standing;
  notes: NoteOut[];
  metrics: { key: string; label: string; short: string; unit?: string; step?: number; max: number }[];
  canApprove: boolean;
  isSelf: boolean;
}

export async function getPlayerBoard(actor: Actor, userId: string, type: string, anchor: string): Promise<PlayerBoard> {
  if (!isId(userId)) throw new PerfError("Player not found", 404);
  if (!canView(actor, userId)) throw new PerfError("You can only see your own performance board", 403);
  await connectToMongoose();
  const user = await (User.findById as any)(userId).select("name champId preferredSport champType").lean();
  if (!user) throw new PerfError("Player not found", 404);
  const period = parsePeriod(type, anchor);
  const [logs, notes, attendance, standing] = await Promise.all([
    (PerformanceLog.find as any)({ userId, date: { $gte: period.from, $lte: period.to } }).sort({ date: -1, createdAt: -1 }).lean(),
    (PerformanceNote.find as any)({ userId }).sort({ date: -1, createdAt: -1 }).limit(30).lean(),
    attendanceDates(user.champId, period.from, period.to),
    memberStanding(user.champId || ""),
  ]);
  return {
    player: { id: String(user._id), name: user.name || "", champId: user.champId || "", sport: user.preferredSport || "", champType: user.champType || "adult" },
    period,
    totals: summarize(logs),
    days: byDay(logs),
    logs: logs.map(logOut),
    attendanceDays: attendance.length,
    standing,
    attendanceDates: attendance,
    notes: notes.map(noteOut),
    metrics: metricsFor(user.preferredSport).map(({ key, label, short, unit, step, max }) => ({ key, label, short, unit, step, max })),
    canApprove: isStaff(actor.role),
    isSelf: actor.id === userId,
  };
}

export interface PlayerRow {
  userId: string;
  name: string;
  champId: string;
  sport: string;
  champType: string;
  sessions: number;
  matches: number;
  metrics: Record<string, number>;
  attendanceDays: number;
  pending: number; // logs waiting for approval (any date)
  avgRating: number | null;
}

/** Every current member with their period totals — the coach's overview. */
export async function getPlayersBoard(type: string, anchor: string, q = ""): Promise<{ period: Period; players: PlayerRow[]; pendingTotal: number }> {
  await connectToMongoose();
  const period = parsePeriod(type, anchor);
  const filter: any = { role: "customer", subscribed: { $in: ["yes", "Yes"] } };
  const term = q.trim();
  if (term) {
    const safe = term.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    filter.$or = [{ name: new RegExp(safe, "i") }, { champId: new RegExp("^" + safe, "i") }];
  }
  const users = await (User.find as any)(filter).select("name champId preferredSport champType").sort({ name: 1 }).lean();
  const ids = users.map((u: any) => u._id);
  const champIds = users.map((u: any) => u.champId).filter(Boolean);

  const sumFields: Record<string, any> = {};
  for (const m of METRICS) sumFields[m.key] = m.aggregate === "max" ? { $max: `$metrics.${m.key}` } : { $sum: `$metrics.${m.key}` };
  const [agg, pending, qr, desk] = await Promise.all([
    (PerformanceLog.aggregate as any)([
      { $match: { userId: { $in: ids }, status: "approved", date: { $gte: period.from, $lte: period.to } } },
      {
        $group: {
          _id: "$userId",
          sessions: { $sum: 1 },
          matches: { $sum: { $cond: [{ $eq: ["$kind", "match"] }, 1, 0] } },
          ratingSum: { $sum: { $ifNull: ["$rating", 0] } },
          rated: { $sum: { $cond: [{ $gt: ["$rating", 0] }, 1, 0] } },
          ...sumFields,
        },
      },
    ]),
    (PerformanceLog.aggregate as any)([{ $match: { userId: { $in: ids }, status: "pending" } }, { $group: { _id: "$userId", n: { $sum: 1 } } }]),
    (Attendance.aggregate as any)([
      { $match: { champId: { $in: champIds }, date: { $gte: period.from, $lte: period.to } } },
      { $group: { _id: { champId: "$champId", date: "$date" } } },
    ]),
    (AttendanceRecord.aggregate as any)([
      { $match: { champId: { $in: champIds }, isPresent: true, date: { $gte: period.from, $lte: period.to } } },
      { $group: { _id: { champId: "$champId", date: "$date" } } },
    ]),
  ]);
  const totalsBy = new Map<string, any>(agg.map((a: any) => [String(a._id), a]));
  const pendingBy = new Map<string, number>(pending.map((p: any) => [String(p._id), p.n]));
  const daysBy = new Map<string, Set<string>>();
  for (const r of [...qr, ...desk]) {
    const set = daysBy.get(r._id.champId) || new Set<string>();
    set.add(r._id.date);
    daysBy.set(r._id.champId, set);
  }
  const players: PlayerRow[] = users.map((u: any) => {
    const t = totalsBy.get(String(u._id));
    const metrics: Record<string, number> = {};
    if (t) for (const m of METRICS) if (t[m.key]) metrics[m.key] = Number(Number(t[m.key]).toFixed(2));
    return {
      userId: String(u._id),
      name: u.name || "",
      champId: u.champId || "",
      sport: u.preferredSport || "",
      champType: u.champType || "adult",
      sessions: t?.sessions || 0,
      matches: t?.matches || 0,
      metrics,
      attendanceDays: daysBy.get(u.champId)?.size || 0,
      pending: pendingBy.get(String(u._id)) || 0,
      avgRating: t?.rated ? Number((t.ratingSum / t.rated).toFixed(1)) : null,
    };
  });
  players.sort((a, b) => b.pending - a.pending || b.sessions - a.sessions || b.attendanceDays - a.attendanceDays || a.name.localeCompare(b.name));
  return { period, players, pendingTotal: players.reduce((s, p) => s + p.pending, 0) };
}

// ---------- logs ----------

function parseDate(raw: any): string {
  const date = raw ? String(raw) : todayIST();
  if (!isYmd(date)) throw new PerfError("Date must be a valid date");
  const today = todayIST();
  if (date > today) throw new PerfError("The date cannot be in the future");
  if (daysBetween(date, today) > 365) throw new PerfError("Entries can only go back one year");
  return date;
}

const parseRating = (raw: any): number | undefined => {
  if (raw === undefined || raw === null || raw === "") return undefined;
  const n = Number(raw);
  if (!Number.isInteger(n) || n < 1 || n > 5) throw new PerfError("Rating must be 1 to 5");
  return n;
};

export async function addLog(actor: Actor, userId: string, body: any): Promise<LogOut> {
  if (!isId(userId)) throw new PerfError("Player not found", 404);
  const staff = isStaff(actor.role);
  if (!staff && actor.id !== userId) throw new PerfError("You can only log your own sessions", 403);
  await connectToMongoose();
  const user = await (User.findById as any)(userId).select("name champId preferredSport").lean();
  if (!user) throw new PerfError("Player not found", 404);
  const date = parseDate(body?.date);
  const kind: LogKind = body?.kind === "match" ? "match" : "training";
  const [metrics, err] = parseMetrics(body?.metrics, user.preferredSport);
  if (err) throw new PerfError(err);
  const doc = await (PerformanceLog.create as any)({
    userId: user._id,
    champId: user.champId || "",
    userName: user.name || "",
    sport: user.preferredSport || "",
    date,
    month: date.slice(0, 7),
    kind,
    metrics,
    note: String(body?.note || "").trim().slice(0, 300),
    coachNote: staff ? String(body?.coachNote || "").trim().slice(0, 300) : "",
    rating: staff ? parseRating(body?.rating) : undefined,
    status: staff ? "approved" : "pending",
    submittedBy: actor.id,
    submittedByName: actor.name,
    submittedRole: staff ? "staff" : "member",
    ...(staff ? { approvedBy: actor.id, approvedByName: actor.name, approvedAt: new Date() } : {}),
  });
  return logOut(doc.toObject());
}

/** Staff: approve / reject / correct anything. Members: edit their own log while it is still pending. */
export async function updateLog(actor: Actor, id: string, body: any): Promise<LogOut> {
  if (!isId(id)) throw new PerfError("Entry not found", 404);
  await connectToMongoose();
  const log = await (PerformanceLog.findById as any)(id);
  if (!log) throw new PerfError("Entry not found", 404);
  const staff = isStaff(actor.role);
  if (!staff) {
    if (String(log.userId) !== actor.id) throw new PerfError("Not your entry", 403);
    if (log.status !== "pending") throw new PerfError("This entry has already been reviewed by the coach", 400);
  }
  if (body?.date !== undefined) log.date = parseDate(body.date), (log.month = log.date.slice(0, 7));
  if (body?.kind !== undefined) log.kind = body.kind === "match" ? "match" : "training";
  if (body?.metrics !== undefined) {
    const [metrics, err] = parseMetrics(body.metrics, log.sport);
    if (err) throw new PerfError(err);
    log.metrics = metrics;
    log.markModified("metrics");
  }
  if (body?.note !== undefined) log.note = String(body.note || "").trim().slice(0, 300);
  if (staff) {
    if (body?.coachNote !== undefined) log.coachNote = String(body.coachNote || "").trim().slice(0, 300);
    if (body?.rating !== undefined) log.rating = parseRating(body.rating);
    if (body?.status === "approved" || body?.status === "rejected") {
      log.status = body.status;
      log.approvedBy = actor.id;
      log.approvedByName = actor.name;
      log.approvedAt = new Date();
      log.rejectReason = body.status === "rejected" ? String(body.rejectReason || "").trim().slice(0, 200) : "";
    } else if (body?.status === "pending") {
      log.status = "pending";
    }
  }
  await log.save();
  return logOut(log.toObject());
}

export async function deleteLog(actor: Actor, id: string): Promise<void> {
  if (!isId(id)) throw new PerfError("Entry not found", 404);
  await connectToMongoose();
  const log = await (PerformanceLog.findById as any)(id).lean();
  if (!log) throw new PerfError("Entry not found", 404);
  if (!isStaff(actor.role) && (String(log.userId) !== actor.id || log.status !== "pending")) {
    throw new PerfError("Only a coach can remove a reviewed entry", 403);
  }
  await (PerformanceLog.findByIdAndDelete as any)(id);
}

// ---------- feedback and parent meetings ----------

export async function addNote(actor: Actor, userId: string, body: any): Promise<NoteOut> {
  if (!isStaff(actor.role)) throw new PerfError("Only a coach can add feedback", 403);
  if (!isId(userId)) throw new PerfError("Player not found", 404);
  await connectToMongoose();
  const user = await (User.findById as any)(userId).select("_id").lean();
  if (!user) throw new PerfError("Player not found", 404);
  const kind: NoteKind = body?.kind === "parent_meet" ? "parent_meet" : "feedback";
  const date = body?.date ? String(body.date) : todayIST();
  if (!isYmd(date)) throw new PerfError("Date must be a valid date");
  const text = String(body?.text || "").trim();
  if (text.length < 3) throw new PerfError("Write the feedback first");
  const doc = await (PerformanceNote.create as any)({
    userId: user._id,
    kind,
    date,
    text: text.slice(0, 1500),
    rating: parseRating(body?.rating),
    authorId: actor.id,
    authorName: actor.name,
  });
  return noteOut(doc.toObject());
}

export async function replyNote(actor: Actor, noteId: string, text: string): Promise<NoteOut> {
  if (!isId(noteId)) throw new PerfError("Note not found", 404);
  await connectToMongoose();
  const note = await (PerformanceNote.findById as any)(noteId);
  if (!note) throw new PerfError("Note not found", 404);
  const staff = isStaff(actor.role);
  if (!staff && String(note.userId) !== actor.id) throw new PerfError("Not your board", 403);
  const clean = String(text || "").trim();
  if (clean.length < 1) throw new PerfError("Write a reply first");
  note.replies.push({ authorId: actor.id, authorName: actor.name, authorRole: staff ? "staff" : "member", text: clean.slice(0, 500), at: new Date() });
  await note.save();
  return noteOut(note.toObject());
}

export async function deleteNote(actor: Actor, noteId: string): Promise<void> {
  if (!isStaff(actor.role)) throw new PerfError("Only a coach can remove feedback", 403);
  if (!isId(noteId)) throw new PerfError("Note not found", 404);
  await connectToMongoose();
  const res = await (PerformanceNote.findByIdAndDelete as any)(noteId);
  if (!res) throw new PerfError("Note not found", 404);
}
