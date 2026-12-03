"use client";

// A player's performance board: what they did by day, week, month or year — sessions, minutes,
// km, squats, games, goals… plus attendance, the coach's feedback and parent-meeting notes.
// Members (or the parent on a kid's account) see their own and can log sessions, which a coach
// approves; staff open any member's board with ?user=<id> and log, approve and give feedback.
import React, { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { useSession } from "next-auth/react";
import {
  Alert,
  Box,
  Button,
  Card,
  Chip,
  CircularProgress,
  Container,
  Dialog,
  DialogActions,
  DialogContent,
  DialogTitle,
  Grid,
  IconButton,
  MenuItem,
  Paper,
  Stack,
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableRow,
  TextField,
  ToggleButton,
  ToggleButtonGroup,
  Typography,
} from "@mui/material";
import { Add, ArrowBack, Check, Close, Delete, Edit, Forum, Groups } from "@mui/icons-material";
import { isStaff } from "@/app/lib/roles";
import { LOG_KIND_LABELS, LogKind, NOTE_KIND_LABELS, NoteKind, PeriodType, fmtMetric } from "@/app/lib/performance";
import type { LogOut, NoteOut, PlayerBoard } from "@/app/lib/performance.server";
import PeriodBar, { todayYmd } from "@/app/components/performance/PeriodBar";

const prettyDate = (ymd: string) => new Date(`${ymd}T00:00:00Z`).toLocaleDateString("en-IN", { day: "numeric", month: "short", year: "numeric", timeZone: "UTC" });
const stars = (n: number | null) => (n ? "★".repeat(n) + "☆".repeat(5 - n) : "");

/** "90 min · 2.5 km · 60 squats · 1 goal · 4 defence" */
function describeMetrics(metrics: Record<string, number>, defs: { key: string; short: string; unit?: string }[]): string {
  return Object.entries(metrics)
    .map(([k, v]) => {
      const def = defs.find((x) => x.key === k);
      if (!def) return `${v} ${k}`;
      if (def.unit) return fmtMetric(k, v);
      let word = def.short.toLowerCase();
      if (v === 1) word = word.endsWith("ches") || word.endsWith("shes") ? word.slice(0, -2) : word.endsWith("s") && !word.endsWith("ss") ? word.slice(0, -1) : word;
      return `${fmtMetric(k, v)} ${word}`;
    })
    .join(" · ") || "—";
}

function Tile({ label, value, sub, tone }: { label: string; value: string; sub?: string; tone?: "warning" | "success" }) {
  return (
    <Card variant="outlined" sx={{ p: 1.25, height: "100%" }}>
      <Typography variant="caption" color="text.secondary">{label}</Typography>
      <Typography sx={{ fontWeight: 800, fontSize: { xs: "1.2rem", sm: "1.45rem" }, lineHeight: 1.3, color: tone ? `${tone}.main` : "text.primary" }}>{value}</Typography>
      {sub && <Typography variant="caption" color="text.secondary">{sub}</Typography>}
    </Card>
  );
}

async function send(url: string, method: string, body?: any) {
  const res = await fetch(url, { method, headers: { "Content-Type": "application/json" }, body: body ? JSON.stringify(body) : undefined });
  const data = await res.json().catch(() => ({}));
  if (!res.ok || !data.success) throw new Error(data.error || "Something went wrong");
  return data;
}

export default function PerformancePage() {
  const { data: session, status } = useSession();
  const router = useRouter();
  const params = useSearchParams();
  const staff = isStaff(session?.user?.role);
  const userId = (staff && params.get("user")) || session?.user?.id || "";

  const [type, setType] = useState<PeriodType>("week");
  const [anchor, setAnchor] = useState(todayYmd());
  const [board, setBoard] = useState<PlayerBoard | null>(null);
  const [error, setError] = useState("");
  const [toast, setToast] = useState("");
  const [entry, setEntry] = useState<{ open: boolean; log?: LogOut | null }>({ open: false });
  const [noteDialog, setNoteDialog] = useState<{ open: boolean; kind: NoteKind }>({ open: false, kind: "feedback" });

  useEffect(() => {
    if (status === "unauthenticated") router.push("/auth/login?callbackUrl=/performance");
  }, [status, router]);

  const load = useCallback(() => {
    if (!userId) return;
    fetch(`/api/performance/${userId}?type=${type}&anchor=${anchor}`)
      .then((r) => r.json())
      .then((d) => (d.success ? (setBoard(d), setError("")) : setError(d.error || "Could not load the board")))
      .catch(() => setError("Could not load the board"));
  }, [userId, type, anchor]);
  useEffect(() => { if (status === "authenticated") load(); }, [status, load]);

  const act = async (fn: () => Promise<any>, msg: string) => {
    try {
      await fn();
      setToast(msg);
      load();
    } catch (e: any) {
      setError(e.message);
    }
  };

  if (status !== "authenticated" || (!board && !error)) {
    return <Container sx={{ py: 6, display: "flex", justifyContent: "center" }}><CircularProgress /></Container>;
  }
  if (!board) return <Container maxWidth="sm" sx={{ py: 4 }}><Alert severity="error">{error}</Alert></Container>;

  const { player, totals, metrics } = board;
  const m = totals.metrics;
  const sportMetrics = metrics.filter((x) => !["minutes", "distanceKm", "squats", "pushups", "gamesPlayed", "gamesWon"].includes(x.key));
  const whose = board.isSelf ? "My" : `${player.name.split(" ")[0]}'s`;

  return (
    <Container maxWidth="md" sx={{ py: { xs: 2, md: 3 } }}>
      <Stack direction="row" alignItems="center" spacing={1} sx={{ mb: 1.5 }}>
        {staff && <IconButton component={Link} href="/admin/performance" aria-label="All players"><ArrowBack /></IconButton>}
        <Box sx={{ flex: 1, minWidth: 0 }}>
          <Typography variant="h5" fontWeight={800} noWrap>{whose} performance</Typography>
          <Typography variant="body2" color="text.secondary" noWrap>{player.name} · {player.champId} · {player.sport || "—"} · {player.champType === "kids" ? "Kids" : "Adult"}</Typography>
        </Box>
        <Button variant="contained" startIcon={<Add />} onClick={() => setEntry({ open: true, log: null })} sx={{ whiteSpace: "nowrap" }}>
          {board.isSelf ? "Log my session" : "Log session"}
        </Button>
      </Stack>

      {error && <Alert severity="error" sx={{ mb: 2 }} onClose={() => setError("")}>{error}</Alert>}
      {toast && <Alert severity="success" sx={{ mb: 2 }} onClose={() => setToast("")}>{toast}</Alert>}

      <PeriodBar type={type} anchor={anchor} onChange={(t, a) => { setType(t); setAnchor(a); }} />

      {totals.pending > 0 && (
        <Alert severity="warning" sx={{ mb: 2 }}>
          {totals.pending} {totals.pending === 1 ? "entry is" : "entries are"} waiting for a coach to approve {board.canApprove ? "— see below." : "before they count."}
        </Alert>
      )}

      <Grid container spacing={1.25} sx={{ mb: 2 }}>
        <Grid item xs={6} sm={3}><Tile label="Sessions" value={String(totals.sessions)} sub={`${totals.training} training · ${totals.matches} match${totals.matches === 1 ? "" : "es"}`} /></Grid>
        <Grid item xs={6} sm={3}><Tile label="Attendance" value={`${board.attendanceDays} day${board.attendanceDays === 1 ? "" : "s"}`} sub="checked in" tone="success" /></Grid>
        {board.standing && (board.standing.streak > 0 || board.standing.rank) && (
          <Grid item xs={6} sm={3}><Tile label="Streak" value={`${board.standing.streak} day${board.standing.streak === 1 ? "" : "s"}`} sub={board.standing.rank ? `#${board.standing.rank} this month · best ${board.standing.best}` : `best ${board.standing.best}`} tone="warning" /></Grid>
        )}
        <Grid item xs={6} sm={3}><Tile label="Minutes" value={String(Math.round(m.minutes || 0))} sub="on the ground" /></Grid>
        <Grid item xs={6} sm={3}><Tile label="Distance" value={fmtMetric("distanceKm", m.distanceKm || 0)} sub="run" /></Grid>
        <Grid item xs={6} sm={3}><Tile label="Squats" value={String(Math.round(m.squats || 0))} sub={m.pushups ? `${Math.round(m.pushups)} push-ups` : undefined} /></Grid>
        <Grid item xs={6} sm={3}><Tile label="Games" value={`${Math.round(m.gamesWon || 0)} / ${Math.round(m.gamesPlayed || 0)}`} sub="won / played" /></Grid>
        {sportMetrics.map((x) => (
          <Grid item xs={6} sm={3} key={x.key}><Tile label={x.short} value={fmtMetric(x.key, m[x.key] || 0)} sub={x.label !== x.short ? x.label : undefined} /></Grid>
        ))}
        {totals.avgRating !== null && <Grid item xs={6} sm={3}><Tile label="Coach rating" value={`${totals.avgRating} / 5`} sub={stars(Math.round(totals.avgRating))} tone="warning" /></Grid>}
      </Grid>

      {type !== "day" && board.days.length > 0 && (
        <Paper variant="outlined" sx={{ mb: 2, overflowX: "auto" }}>
          <Typography sx={{ px: 1.5, pt: 1.25, fontWeight: 700 }}>Day by day</Typography>
          <Table size="small">
            <TableHead>
              <TableRow>
                <TableCell>Date</TableCell>
                <TableCell align="right">Sessions</TableCell>
                <TableCell align="right">Min</TableCell>
                <TableCell align="right">Km</TableCell>
                <TableCell align="right">Squats</TableCell>
                <TableCell align="right">Games</TableCell>
                {sportMetrics.map((x) => <TableCell key={x.key} align="right">{x.short}</TableCell>)}
              </TableRow>
            </TableHead>
            <TableBody>
              {board.days.map((d) => (
                <TableRow key={d.date} hover sx={{ cursor: "pointer" }} onClick={() => { setType("day"); setAnchor(d.date); }}>
                  <TableCell sx={{ whiteSpace: "nowrap" }}>{prettyDate(d.date)}{d.totals.pending ? <Chip size="small" label="pending" color="warning" sx={{ ml: 0.5 }} /> : null}</TableCell>
                  <TableCell align="right">{d.totals.sessions}</TableCell>
                  <TableCell align="right">{Math.round(d.totals.metrics.minutes || 0) || "–"}</TableCell>
                  <TableCell align="right">{d.totals.metrics.distanceKm ? fmtMetric("distanceKm", d.totals.metrics.distanceKm).replace(" km", "") : "–"}</TableCell>
                  <TableCell align="right">{d.totals.metrics.squats || "–"}</TableCell>
                  <TableCell align="right">{d.totals.metrics.gamesPlayed ? `${d.totals.metrics.gamesWon || 0}/${d.totals.metrics.gamesPlayed}` : "–"}</TableCell>
                  {sportMetrics.map((x) => <TableCell key={x.key} align="right">{d.totals.metrics[x.key] ? fmtMetric(x.key, d.totals.metrics[x.key]) : "–"}</TableCell>)}
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </Paper>
      )}

      <Typography fontWeight={700} sx={{ mb: 1 }}>Entries {board.logs.length ? `(${board.logs.length})` : ""}</Typography>
      {board.logs.length === 0 ? (
        <Paper variant="outlined" sx={{ p: 2, mb: 2 }}>
          <Typography variant="body2" color="text.secondary">Nothing logged for this {type}. {board.isSelf ? "Tap Log my session after training." : "Log a session or ask the player to."}</Typography>
        </Paper>
      ) : (
        <Stack spacing={1} sx={{ mb: 2 }}>
          {board.logs.map((l) => (
            <Card key={l.id} variant="outlined" sx={{ p: 1.5, borderColor: l.status === "pending" ? "warning.main" : l.status === "rejected" ? "error.light" : "divider" }}>
              <Stack direction="row" spacing={1} alignItems="center" flexWrap="wrap" useFlexGap>
                <Typography fontWeight={700}>{prettyDate(l.date)}</Typography>
                <Chip size="small" label={LOG_KIND_LABELS[l.kind]} variant="outlined" />
                <Chip size="small" label={l.status === "approved" ? `Approved${l.approvedByName ? ` · ${l.approvedByName.split(" ")[0]}` : ""}` : l.status === "pending" ? "Waiting for coach" : "Not approved"} color={l.status === "approved" ? "success" : l.status === "pending" ? "warning" : "error"} />
                {l.rating && <Typography variant="body2" color="warning.main">{stars(l.rating)}</Typography>}
                <Box sx={{ flex: 1 }} />
                {board.canApprove && l.status !== "approved" && <IconButton size="small" color="success" aria-label="Approve" onClick={() => act(() => send(`/api/performance/logs/${l.id}`, "PATCH", { status: "approved" }), "Approved")}><Check fontSize="small" /></IconButton>}
                {board.canApprove && l.status === "pending" && <IconButton size="small" color="error" aria-label="Reject" onClick={() => act(() => send(`/api/performance/logs/${l.id}`, "PATCH", { status: "rejected" }), "Marked as not approved")}><Close fontSize="small" /></IconButton>}
                {(board.canApprove || (board.isSelf && l.status === "pending")) && <IconButton size="small" aria-label="Edit" onClick={() => setEntry({ open: true, log: l })}><Edit fontSize="small" /></IconButton>}
                {(board.canApprove || (board.isSelf && l.status === "pending")) && <IconButton size="small" aria-label="Delete" onClick={() => { if (confirm("Remove this entry?")) act(() => send(`/api/performance/logs/${l.id}`, "DELETE"), "Entry removed"); }}><Delete fontSize="small" /></IconButton>}
              </Stack>
              <Typography variant="body2" sx={{ mt: 0.75 }}>{describeMetrics(l.metrics, metrics)}</Typography>
              {l.note && <Typography variant="body2" color="text.secondary" sx={{ mt: 0.5 }}>{l.submittedRole === "member" ? "Player" : l.submittedByName.split(" ")[0] || "Coach"}: {l.note}</Typography>}
              {l.coachNote && <Typography variant="body2" sx={{ mt: 0.5, color: "primary.main" }}>Coach: {l.coachNote}</Typography>}
              {l.status === "rejected" && l.rejectReason && <Typography variant="body2" color="error.main" sx={{ mt: 0.5 }}>Reason: {l.rejectReason}</Typography>}
            </Card>
          ))}
        </Stack>
      )}

      <Stack direction="row" alignItems="center" spacing={1} sx={{ mb: 1 }}>
        <Typography fontWeight={700} sx={{ flex: 1 }}>Feedback & parent meetings</Typography>
        {board.canApprove && (
          <>
            <Button size="small" startIcon={<Forum />} onClick={() => setNoteDialog({ open: true, kind: "feedback" })}>Feedback</Button>
            <Button size="small" startIcon={<Groups />} onClick={() => setNoteDialog({ open: true, kind: "parent_meet" })}>Parent meeting</Button>
          </>
        )}
      </Stack>
      {board.notes.length === 0 ? (
        <Paper variant="outlined" sx={{ p: 2 }}>
          <Typography variant="body2" color="text.secondary">No feedback yet. {board.canApprove ? "Add feedback after a week or a parent meeting." : "Your coach's feedback and meeting notes will appear here."}</Typography>
        </Paper>
      ) : (
        <Stack spacing={1}>
          {board.notes.map((n) => <NoteCard key={n.id} note={n} canDelete={board.canApprove} onChanged={load} onError={setError} />)}
        </Stack>
      )}

      <EntryDialog
        open={entry.open}
        log={entry.log || null}
        board={board}
        onClose={() => setEntry({ open: false })}
        onSaved={(msg) => { setEntry({ open: false }); setToast(msg); load(); }}
      />
      <NoteDialog
        open={noteDialog.open}
        kind={noteDialog.kind}
        userId={player.id}
        playerName={player.name}
        onClose={() => setNoteDialog((d) => ({ ...d, open: false }))}
        onSaved={(msg) => { setNoteDialog((d) => ({ ...d, open: false })); setToast(msg); load(); }}
      />
    </Container>
  );
}

function EntryDialog({ open, log, board, onClose, onSaved }: { open: boolean; log: LogOut | null; board: PlayerBoard; onClose: () => void; onSaved: (msg: string) => void }) {
  const [date, setDate] = useState(todayYmd());
  const [kind, setKind] = useState<LogKind>("training");
  const [values, setValues] = useState<Record<string, string>>({});
  const [note, setNote] = useState("");
  const [coachNote, setCoachNote] = useState("");
  const [rating, setRating] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (!open) return;
    setDate(log?.date || todayYmd());
    setKind(log?.kind || "training");
    setValues(log ? Object.fromEntries(Object.entries(log.metrics).map(([k, v]) => [k, String(v)])) : {});
    setNote(log?.note || "");
    setCoachNote(log?.coachNote || "");
    setRating(log?.rating ? String(log.rating) : "");
    setError("");
  }, [open, log]);

  const save = async () => {
    setBusy(true);
    setError("");
    try {
      const body: any = { date, kind, metrics: values, note };
      if (board.canApprove) { body.coachNote = coachNote; body.rating = rating || undefined; }
      if (log) await send(`/api/performance/logs/${log.id}`, "PATCH", body);
      else await send(`/api/performance/${board.player.id}/logs`, "POST", body);
      onSaved(log ? "Entry updated" : board.canApprove ? "Session logged" : "Logged — your coach will approve it");
    } catch (e: any) {
      setError(e.message);
    } finally {
      setBusy(false);
    }
  };

  return (
    <Dialog open={open} onClose={onClose} fullWidth maxWidth="sm">
      <DialogTitle>{log ? "Edit entry" : board.isSelf ? "Log my session" : `Log a session for ${board.player.name.split(" ")[0]}`}</DialogTitle>
      <DialogContent>
        <Stack spacing={1.5} sx={{ mt: 0.5 }}>
          {error && <Alert severity="error">{error}</Alert>}
          <Stack direction="row" spacing={1}>
            <TextField label="Date" type="date" value={date} onChange={(e) => setDate(e.target.value)} InputLabelProps={{ shrink: true }} inputProps={{ max: todayYmd() }} fullWidth />
            <ToggleButtonGroup exclusive value={kind} onChange={(_, v) => v && setKind(v)} size="small" sx={{ flexShrink: 0 }}>
              <ToggleButton value="training">Training</ToggleButton>
              <ToggleButton value="match">Match</ToggleButton>
            </ToggleButtonGroup>
          </Stack>
          <Grid container spacing={1.25}>
            {board.metrics.map((x) => (
              <Grid item xs={6} sm={4} key={x.key}>
                <TextField
                  label={x.label}
                  type="number"
                  size="small"
                  fullWidth
                  value={values[x.key] ?? ""}
                  onChange={(e) => setValues((v) => ({ ...v, [x.key]: e.target.value }))}
                  inputProps={{ min: 0, max: x.max, step: x.step || 1, inputMode: "decimal" }}
                  InputLabelProps={{ shrink: true }}
                  placeholder="0"
                  InputProps={x.unit ? { endAdornment: <Typography variant="caption" color="text.secondary">{x.unit}</Typography> } : undefined}
                />
              </Grid>
            ))}
          </Grid>
          <TextField label={board.isSelf ? "How did it go?" : "Player's note"} value={note} onChange={(e) => setNote(e.target.value)} fullWidth multiline minRows={2} inputProps={{ maxLength: 300 }} />
          {board.canApprove && (
            <Stack direction="row" spacing={1}>
              <TextField select label="Rating" value={rating} onChange={(e) => setRating(e.target.value)} sx={{ minWidth: 120 }} size="small">
                <MenuItem value="">—</MenuItem>
                {[1, 2, 3, 4, 5].map((n) => <MenuItem key={n} value={String(n)}>{stars(n)}</MenuItem>)}
              </TextField>
              <TextField label="Coach note" value={coachNote} onChange={(e) => setCoachNote(e.target.value)} fullWidth size="small" inputProps={{ maxLength: 300 }} />
            </Stack>
          )}
          <Typography variant="caption" color="text.secondary">Leave a box empty if it does not apply. Only approved entries count in the totals.</Typography>
        </Stack>
      </DialogContent>
      <DialogActions>
        <Button onClick={onClose}>Cancel</Button>
        <Button variant="contained" onClick={save} disabled={busy}>{busy ? "Saving…" : "Save"}</Button>
      </DialogActions>
    </Dialog>
  );
}

function NoteDialog({ open, kind, userId, playerName, onClose, onSaved }: { open: boolean; kind: NoteKind; userId: string; playerName: string; onClose: () => void; onSaved: (msg: string) => void }) {
  const [date, setDate] = useState(todayYmd());
  const [text, setText] = useState("");
  const [rating, setRating] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  useEffect(() => { if (open) { setDate(todayYmd()); setText(""); setRating(""); setError(""); } }, [open]);
  const save = async () => {
    setBusy(true);
    setError("");
    try {
      await send(`/api/performance/${userId}/notes`, "POST", { kind, date, text, rating: rating || undefined });
      onSaved(kind === "parent_meet" ? "Meeting note saved" : "Feedback saved");
    } catch (e: any) {
      setError(e.message);
    } finally {
      setBusy(false);
    }
  };
  return (
    <Dialog open={open} onClose={onClose} fullWidth maxWidth="sm">
      <DialogTitle>{NOTE_KIND_LABELS[kind]} · {playerName.split(" ")[0]}</DialogTitle>
      <DialogContent>
        <Stack spacing={1.5} sx={{ mt: 0.5 }}>
          {error && <Alert severity="error">{error}</Alert>}
          <Stack direction="row" spacing={1}>
            <TextField label={kind === "parent_meet" ? "Meeting date" : "Date"} type="date" value={date} onChange={(e) => setDate(e.target.value)} InputLabelProps={{ shrink: true }} fullWidth />
            <TextField select label="Overall rating" value={rating} onChange={(e) => setRating(e.target.value)} sx={{ minWidth: 150 }}>
              <MenuItem value="">—</MenuItem>
              {[1, 2, 3, 4, 5].map((n) => <MenuItem key={n} value={String(n)}>{stars(n)}</MenuItem>)}
            </TextField>
          </Stack>
          <TextField
            label={kind === "parent_meet" ? "What was discussed and agreed" : "Feedback for the player"}
            value={text}
            onChange={(e) => setText(e.target.value)}
            fullWidth
            multiline
            minRows={4}
            inputProps={{ maxLength: 1500 }}
            placeholder={kind === "parent_meet" ? "Who attended, progress shared, what the parent and coach agreed to work on…" : "What went well, what to work on next, goals for the coming weeks…"}
          />
        </Stack>
      </DialogContent>
      <DialogActions>
        <Button onClick={onClose}>Cancel</Button>
        <Button variant="contained" onClick={save} disabled={busy || text.trim().length < 3}>{busy ? "Saving…" : "Save"}</Button>
      </DialogActions>
    </Dialog>
  );
}

function NoteCard({ note, canDelete, onChanged, onError }: { note: NoteOut; canDelete: boolean; onChanged: () => void; onError: (m: string) => void }) {
  const [reply, setReply] = useState("");
  const [busy, setBusy] = useState(false);
  const sendReply = async () => {
    setBusy(true);
    try {
      await send(`/api/performance/notes/${note.id}`, "POST", { text: reply });
      setReply("");
      onChanged();
    } catch (e: any) {
      onError(e.message);
    } finally {
      setBusy(false);
    }
  };
  return (
    <Card variant="outlined" sx={{ p: 1.5 }}>
      <Stack direction="row" spacing={1} alignItems="center" flexWrap="wrap" useFlexGap>
        <Chip size="small" color={note.kind === "parent_meet" ? "secondary" : "primary"} label={note.kindLabel} />
        <Typography fontWeight={700}>{prettyDate(note.date)}</Typography>
        <Typography variant="body2" color="text.secondary">by {note.authorName.split(" ")[0] || "Coach"}</Typography>
        {note.rating && <Typography variant="body2" color="warning.main">{stars(note.rating)}</Typography>}
        <Box sx={{ flex: 1 }} />
        {canDelete && <IconButton size="small" aria-label="Delete note" onClick={() => { if (confirm("Remove this note?")) send(`/api/performance/notes/${note.id}`, "DELETE").then(onChanged).catch((e) => onError(e.message)); }}><Delete fontSize="small" /></IconButton>}
      </Stack>
      <Typography variant="body2" sx={{ mt: 0.75, whiteSpace: "pre-wrap" }}>{note.text}</Typography>
      {note.replies.length > 0 && (
        <Stack spacing={0.5} sx={{ mt: 1, pl: 1.5, borderLeft: "2px solid", borderColor: "divider" }}>
          {note.replies.map((r) => (
            <Typography key={r.id} variant="body2"><b>{r.authorName.split(" ")[0] || (r.authorRole === "staff" ? "Coach" : "Player")}:</b> {r.text}</Typography>
          ))}
        </Stack>
      )}
      <Stack direction="row" spacing={1} sx={{ mt: 1 }}>
        <TextField size="small" fullWidth placeholder="Reply…" value={reply} onChange={(e) => setReply(e.target.value)} inputProps={{ maxLength: 500 }} />
        <Button size="small" variant="outlined" disabled={busy || !reply.trim()} onClick={sendReply}>Send</Button>
      </Stack>
    </Card>
  );
}
