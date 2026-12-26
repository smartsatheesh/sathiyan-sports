"use client";

import React, { useCallback, useEffect, useMemo, useState } from "react";
import {
  Alert,
  Avatar,
  Box,
  Button,
  Card,
  CardContent,
  Chip,
  CircularProgress,
  Collapse,
  Container,
  Dialog,
  DialogActions,
  DialogContent,
  DialogTitle,
  Grid,
  IconButton,
  InputAdornment,
  MenuItem,
  Paper,
  Stack,
  Tab,
  Tabs,
  TextField,
  ToggleButton,
  ToggleButtonGroup,
  Typography,
  useMediaQuery,
  useTheme,
} from "@mui/material";
import { Add, DeleteOutline, EditOutlined, ExpandLess, ExpandMore, Refresh, Search, WhatsApp } from "@mui/icons-material";
import { CHAMP_TYPES, waNumber } from "@/app/lib/pricing";
import { champTypeLabel, NO_SPORT, NOT_RECORDED, REGISTRATION_SPORTS } from "@/app/lib/categories";
import { daysBetweenYmd, periodEndYmd } from "@/app/lib/feePeriod";

type FeeState = "overdue" | "lapsed" | "due_soon" | "paid" | "awaiting_verification" | "never_paid";

interface Member {
  userId: string;
  champId: string;
  name: string;
  mobile: string;
  champType: string; // as registered: kids / adult / veteran / ladies
  champTypeLabel: string;
  categoryLabel: string;
  ladiesRate: boolean; // a woman registered as adult or veteran pays the ladies rate
  sport: string; // preferred sport as registered
  category: string; // "Football · Kids"
  program: string;
  customFee: number | null;
  paidTill: string | null;
  dueOn: string | null;
  nextStart: string;
  daysLeft: number | null;
  daysToDue: number | null;
  state: FeeState;
  monthlyFee: number;
  planFees: Record<number, number>;
  lastAmount: number | null;
  lastPaidOn: string | null;
  lastReceivedBy: string | null;
  feeReminderAt: string | null;
  payLink: string;
}

interface Period {
  _id: string;
  startDate: string;
  endDate: string;
  amount: number;
  paymentStatus: string;
  paymentMethod?: string;
  lastPaymentDate?: string;
  receivedBy?: string;
}

type TabKey = "due" | "soon" | "paid" | "lapsed" | "all";

const MONTH_OPTIONS = [1, 3, 6, 12];
const DAY = 24 * 60 * 60 * 1000;

const fmtDate = (iso: string | null) =>
  iso ? new Date(iso).toLocaleDateString("en-IN", { day: "numeric", month: "short", year: "numeric" }) : "—";

// "YYYY-MM-DD" in the browser's (IST) calendar
const toYmd = (d: Date) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
const ymdOf = (iso: string | null | undefined) => (iso ? toYmd(new Date(iso)) : "");
const todayYmd = () => toYmd(new Date());
// a period's dates are IST day starts, so format the calendar date, not the instant
const fmtYmd = (ymd: string) => (ymd ? new Date(`${ymd}T00:00:00`).toLocaleDateString("en-IN", { day: "numeric", month: "short", year: "numeric" }) : "—");

const rupees = (n: number) => `₹${n.toLocaleString("en-IN")}`;

interface MonthPayment {
  userId: string;
  amount: number;
  receivedBy: string | null;
  paidOn: string | null;
}

// Who took the money: one of the names in Settings → Money → people. A fixed list, so one person
// is never split across two spellings in the tally. (A partner club with no list types the name.)
function ReceivedByField({ value, people, strict, onChange }: { value: string; people: string[]; strict: boolean; onChange: (v: string) => void }) {
  if (!strict && people.length === 0) {
    return <TextField label="Received by" helperText="Who took the money" value={value} onChange={(e) => onChange(e.target.value)} inputProps={{ maxLength: 60, "aria-label": "Received by" }} />;
  }
  // a name recorded before the list was fixed stays selectable for that period
  const options = value && !people.includes(value) ? [...people, value] : people;
  return (
    <TextField select label="Received by" helperText="Who took the money" value={value} onChange={(e) => onChange(e.target.value)} inputProps={{ "aria-label": "Received by" }}>
      {options.map((p) => (
        <MenuItem key={p} value={p}>{p}</MenuItem>
      ))}
    </TextField>
  );
}

function statusOf(m: Member): { label: string; color: "error" | "warning" | "success" | "info" | "default" } {
  switch (m.state) {
    case "overdue": {
      const late = Math.abs(m.daysToDue || 0);
      return { label: `Overdue ${late} day${late === 1 ? "" : "s"} · was due ${fmtDate(m.dueOn)}`, color: "error" };
    }
    case "lapsed":
      return { label: `No payment since ${fmtDate(m.paidTill)}`, color: "default" };
    case "due_soon":
      return {
        label:
          m.daysToDue === 0
            ? `Due today · ${fmtDate(m.dueOn)}`
            : m.daysToDue === 1
              ? `Due tomorrow · ${fmtDate(m.dueOn)}`
              : `Due in ${m.daysToDue} days · ${fmtDate(m.dueOn)}`,
        color: "warning",
      };
    case "awaiting_verification":
      return { label: "Paid online — verify in Payments", color: "info" };
    case "never_paid":
      return { label: "No payment recorded yet", color: "default" };
    default:
      return { label: `Paid till ${fmtDate(m.paidTill)}`, color: "success" };
  }
}

function reminderText(m: Member, clubName = "Sathiyan Sports"): string {
  const first = m.name.split(" ")[0] || "there";
  const whose = m.champType === "kids" ? `${first}'s` : "your";
  const what = m.program ? `${m.program.toLowerCase()} fee` : "monthly fee";
  const greeting = m.champType === "kids" ? "Hi" : `Hi ${first}`;
  const when =
    m.state === "overdue"
      ? `was due on ${fmtDate(m.dueOn)}`
      : m.state === "due_soon"
        ? m.daysToDue === 0
          ? "is due today"
          : `is due on ${fmtDate(m.dueOn)}`
        : "is pending";
  return `${greeting}, a friendly reminder from ${clubName} 🏸⚽\n\n${whose[0].toUpperCase() + whose.slice(1)} ${what} of ${rupees(m.monthlyFee)}/month ${when}.\n\nPay easily by UPI here:\n${m.payLink}\n\nThank you!`;
}

const daysAgo = (iso: string | null) => (iso ? Math.floor((Date.now() - new Date(iso).getTime()) / DAY) : null);

/** The member's negotiated monthly fee: reminders and the pay link ask for this instead of the programme price. */
function FeeField({ member, onSaved }: { member: Member; onSaved: (msg: string) => void }) {
  const [value, setValue] = useState(member.customFee !== null ? String(member.customFee) : "");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const save = async (fee: number | null) => {
    setBusy(true);
    setError("");
    try {
      const res = await fetch(`/api/admin/fees/${member.userId}`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "setFee", monthlyFee: fee }),
      });
      const data = await res.json();
      if (!data.success) throw new Error(data.error || "Could not save the fee");
      onSaved(fee ? `${member.name.split(" ")[0]} now pays ${rupees(fee)}/month` : `${member.name.split(" ")[0]} is back on the programme fee`);
    } catch (e: any) {
      setError(e.message);
    } finally {
      setBusy(false);
    }
  };
  return (
    <Stack direction="row" spacing={1} alignItems="center" sx={{ mb: 1.5 }}>
      <TextField
        size="small"
        label="Monthly fee"
        type="number"
        value={value}
        onChange={(e) => setValue(e.target.value)}
        inputProps={{ min: 0, inputMode: "numeric" }}
        InputProps={{ startAdornment: <InputAdornment position="start">₹</InputAdornment> }}
        helperText={error || (member.customFee !== null ? "Special rate for this member" : "Programme fee · type an amount for a special rate")}
        error={Boolean(error)}
        sx={{ flex: 1 }}
      />
      <Button size="small" variant="outlined" disabled={busy || value === "" || Number(value) === member.customFee} onClick={() => save(Number(value))}>Save</Button>
      {member.customFee !== null && <Button size="small" disabled={busy} onClick={() => { setValue(""); save(null); }}>Clear</Button>}
    </Stack>
  );
}

/** Shared by both dialogs: start, end and payment-date fields with the usual checks. */
function PeriodDateFields({
  startDate,
  endDate,
  paidOn,
  onStart,
  onEnd,
  onPaidOn,
  endHint,
}: {
  startDate: string;
  endDate: string;
  paidOn: string;
  onStart: (v: string) => void;
  onEnd: (v: string) => void;
  onPaidOn: (v: string) => void;
  endHint?: string;
}) {
  const span = startDate && endDate ? daysBetweenYmd(startDate, endDate) : null;
  const bad = span !== null && span < 0;
  return (
    <>
      <Stack direction="row" spacing={1.5}>
        <TextField
          label="Period from"
          type="date"
          value={startDate}
          onChange={(e) => onStart(e.target.value)}
          InputLabelProps={{ shrink: true }}
          fullWidth
        />
        <TextField
          label="Paid till"
          type="date"
          value={endDate}
          onChange={(e) => onEnd(e.target.value)}
          InputLabelProps={{ shrink: true }}
          error={bad}
          fullWidth
        />
      </Stack>
      <Typography variant="caption" color={bad ? "error" : "text.secondary"} sx={{ mt: -1.5 }}>
        {bad ? "Paid till must be on or after the start" : endHint || (span !== null ? `${span + 1} days · fees run 1st to month end; change the dates for mid-month joins` : "")}
      </Typography>
      <TextField
        label="Payment received on"
        type="date"
        value={paidOn}
        onChange={(e) => onPaidOn(e.target.value)}
        InputLabelProps={{ shrink: true }}
        helperText="Counts towards that month's collection"
      />
    </>
  );
}

export default function AdminFeesPage() {
  const theme = useTheme();
  const fullScreen = useMediaQuery(theme.breakpoints.down("sm"));

  const [members, setMembers] = useState<Member[]>([]);
  const [monthPayments, setMonthPayments] = useState<MonthPayment[]>([]);
  const [people, setPeople] = useState<string[]>([]);
  const [receivers, setReceivers] = useState<string[]>([]);
  const [me, setMe] = useState("");
  const [strictReceivers, setStrictReceivers] = useState(true);
  const [sportFilter, setSportFilter] = useState("all");
  const [receiverFilter, setReceiverFilter] = useState("all");
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [toast, setToast] = useState("");

  const [tab, setTab] = useState<TabKey>("due");
  // Champion type exactly as registered (the same four as the registration form)
  const [group, setGroup] = useState<string>("all");
  const [query, setQuery] = useState("");
  // A link from the Money page: /admin/fees?q=S26086 opens on that member, whatever their fee state
  useEffect(() => {
    const q = new URLSearchParams(window.location.search).get("q");
    if (!q) return;
    setQuery(q);
    setTab("all");
  }, []);
  const [expanded, setExpanded] = useState<string | null>(null);
  const [history, setHistory] = useState<Record<string, Period[]>>({});

  const [recordFor, setRecordFor] = useState<Member | null>(null);
  const [editing, setEditing] = useState<{ member: Member; period: Period } | null>(null);
  const [queue, setQueue] = useState<Member[] | null>(null);

  // Each club has its own board. The owner switches clubs here; a club admin only ever gets theirs.
  const [club, setClub] = useState("sathiyan");
  const [clubName, setClubName] = useState("Sathiyan Sports");
  const [clubs, setClubs] = useState<{ slug: string; name: string }[]>([]);

  const load = useCallback(async () => {
    setLoading(true);
    setError("");
    try {
      const res = await fetch(`/api/admin/fees?club=${encodeURIComponent(club)}`);
      const data = await res.json();
      if (!data.success) throw new Error(data.error);
      setMembers(data.members);
      setMonthPayments(data.monthPayments || []);
      setPeople(data.people || []);
      setReceivers(data.receivers || []);
      setMe(data.me || "");
      setStrictReceivers(data.strictReceivers !== false);
      setClubName(data.club?.isDefault ? "Sathiyan Sports" : data.club?.name || "");
      setClubs(data.clubs || []);
    } catch (e: any) {
      setError(e.message || "Failed to load fees");
    } finally {
      setLoading(false);
    }
  }, [club]);

  useEffect(() => {
    load();
  }, [load]);

  // Filters use the member's registration exactly: Champion Type and Preferred Sport, as in
  // Admin → Users. Received by is whoever took the member's latest payment — or any payment of
  // theirs this month, so the member behind a "Not recorded" amount shows even after paying again.
  const isDue = (m: Member) => m.state === "overdue" || m.state === "never_paid";
  const sportOf = (m: Member) => m.sport || NO_SPORT;
  const receiverOf = (m: Member) => m.lastReceivedBy || NOT_RECORDED;
  const paidThisMonthTo = useMemo(() => {
    const byUser = new Map<string, Set<string>>();
    for (const p of monthPayments) {
      if (!byUser.has(p.userId)) byUser.set(p.userId, new Set());
      byUser.get(p.userId)!.add(p.receivedBy || NOT_RECORDED);
    }
    return byUser;
  }, [monthPayments]);
  const inTypeAndSport = (m: Member) => (group === "all" || m.champType === group) && (sportFilter === "all" || sportOf(m) === sportFilter);
  const inFilters = (m: Member) =>
    inTypeAndSport(m) && (receiverFilter === "all" || receiverOf(m) === receiverFilter || Boolean(paidThisMonthTo.get(m.userId)?.has(receiverFilter)));
  // the registration form's sports first, in its order; then anything older members still carry
  const sportOptions = useMemo(() => {
    const present = new Set(members.map(sportOf));
    return [...REGISTRATION_SPORTS.filter((s) => present.has(s)), ...Array.from(present).filter((s) => !REGISTRATION_SPORTS.includes(s)).sort()];
  }, [members]);
  const receiverOptions = useMemo(
    () => Array.from(new Set([...people, ...receivers, ...members.map(receiverOf)])),
    [members, receivers, people]
  );

  const counts = useMemo(() => {
    const g = members.filter(inFilters);
    return {
      all: g,
      due: g.filter(isDue),
      soon: g.filter((m) => m.state === "due_soon"),
      paid: g.filter((m) => m.state === "paid"),
      lapsed: g.filter((m) => m.state === "lapsed"),
      awaiting: g.filter((m) => m.state === "awaiting_verification"),
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [members, group, sportFilter, receiverFilter, paidThisMonthTo]);

  // This month's collections follow the same filters: the champion type and sport of the member
  // who paid, and who received each payment. Every name on the list is shown, even at ₹0.
  const collection = useMemo(() => {
    const byUser = new Map(members.map((m) => [m.userId, m]));
    const inScope = monthPayments.filter((p) => {
      const m = byUser.get(p.userId);
      return m ? inTypeAndSport(m) : group === "all" && sportFilter === "all";
    });
    const totals = new Map<string, number>(people.map((p) => [p, 0]));
    for (const p of inScope) totals.set(p.receivedBy || NOT_RECORDED, (totals.get(p.receivedBy || NOT_RECORDED) || 0) + p.amount);
    const byReceiver = Array.from(totals, ([name, total]) => ({ name, total }));
    const shown = receiverFilter === "all" ? inScope : inScope.filter((p) => (p.receivedBy || NOT_RECORDED) === receiverFilter);
    return { byReceiver, total: shown.reduce((s, p) => s + p.amount, 0), payments: shown.length };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [members, monthPayments, people, group, sportFilter, receiverFilter]);
  const filtered = group !== "all" || sportFilter !== "all" || receiverFilter !== "all";
  const filterText = [group !== "all" ? champTypeLabel(group) : "", sportFilter !== "all" ? sportFilter : "", receiverFilter !== "all" ? `received by ${receiverFilter}` : ""].filter(Boolean).join(" · ");

  const visible = useMemo(() => {
    const q = query.trim().toLowerCase();
    return members
      .filter(inFilters)
      .filter((m) => {
        if (tab === "due") return isDue(m) || m.state === "awaiting_verification";
        if (tab === "soon") return m.state === "due_soon";
        if (tab === "paid") return m.state === "paid";
        if (tab === "lapsed") return m.state === "lapsed";
        return true;
      })
      .filter((m) => !q || m.name.toLowerCase().includes(q) || m.champId.toLowerCase().includes(q) || m.mobile.includes(q))
      .sort((a, b) => (a.daysLeft ?? -9999) - (b.daysLeft ?? -9999));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [members, tab, group, query, sportFilter, receiverFilter, paidThisMonthTo]);

  const openReminder = async (m: Member) => {
    window.open(`https://wa.me/${waNumber(m.mobile)}?text=${encodeURIComponent(reminderText(m, clubName))}`, "_blank", "noopener,noreferrer");
    setMembers((prev) => prev.map((x) => (x.userId === m.userId ? { ...x, feeReminderAt: new Date().toISOString() } : x)));
    fetch(`/api/admin/fees/${m.userId}`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ action: "reminded" }),
    }).catch(() => {});
  };

  const toggleHistory = async (m: Member) => {
    if (expanded === m.userId) {
      setExpanded(null);
      return;
    }
    setExpanded(m.userId);
    if (!history[m.userId]) {
      const res = await fetch(`/api/admin/fees/${m.userId}`);
      const data = await res.json();
      setHistory((h) => ({ ...h, [m.userId]: data.history || [] }));
    }
  };

  const markLeft = async (m: Member) => {
    if (!window.confirm(`Mark ${m.name} as left? They will no longer appear here. To bring them back, set Subscribed to Yes in Admin → Users.`)) return;
    const res = await fetch(`/api/admin/fees/${m.userId}`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ action: "markLeft" }),
    });
    const data = await res.json();
    if (!data.success) {
      setError(data.error || "Could not update");
      return;
    }
    setMembers((prev) => prev.filter((x) => x.userId !== m.userId));
    setToast(`${m.name} marked as left`);
  };

  const deletePeriod = async (m: Member, subId: string) => {
    if (!window.confirm("Delete this payment period? Use this only for entries made by mistake.")) return;
    const res = await fetch(`/api/admin/fees/${m.userId}`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ action: "deletePeriod", subscriptionId: subId }),
    });
    const data = await res.json();
    if (!data.success) {
      setError(data.error || "Could not delete");
      return;
    }
    setHistory((h) => ({ ...h, [m.userId]: (h[m.userId] || []).filter((p) => p._id !== subId) }));
    load();
  };

  const dueTotal = counts.due.reduce((sum, m) => sum + m.monthlyFee, 0);

  return (
    <Container maxWidth="md" sx={{ py: { xs: 2, md: 4 } }}>
      <Stack direction="row" alignItems="center" justifyContent="space-between" sx={{ mb: 2 }}>
        <Box>
          <Typography variant="h5" fontWeight={800}>Membership fees</Typography>
          <Typography variant="body2" color="text.secondary">{clubName ? `${clubName} · ` : ""}kids and adults, all in one place</Typography>
        </Box>
        <IconButton onClick={load} aria-label="Refresh"><Refresh /></IconButton>
      </Stack>

      {clubs.length > 1 && (
        <TextField select fullWidth size="small" label="Club" value={club} onChange={(e) => setClub(e.target.value)} sx={{ mb: 2 }}>
          {clubs.map((c) => (
            <MenuItem key={c.slug} value={c.slug}>{c.name}</MenuItem>
          ))}
        </TextField>
      )}

      <Grid container spacing={1.5} sx={{ mb: 1.5 }} data-testid="fee-tiles">
        {[
          { label: "To collect", value: counts.due.length, sub: `${rupees(dueTotal)} due`, color: "error.main", onClick: () => setTab("due") },
          { label: "Due this week", value: counts.soon.length, sub: "send reminders", color: "warning.main", onClick: () => setTab("soon") },
          { label: "Collected this month", value: rupees(collection.total), sub: `${collection.payments} payment${collection.payments === 1 ? "" : "s"}${counts.awaiting.length ? ` · ${counts.awaiting.length} to verify` : ""}`, color: "success.main", onClick: undefined },
        ].map((t) => (
          <Grid item xs={4} key={t.label}>
            <Paper
              variant="outlined"
              onClick={t.onClick}
              sx={{ p: { xs: 1.25, sm: 2 }, height: "100%", cursor: t.onClick ? "pointer" : "default" }}
            >
              <Typography variant="caption" color="text.secondary" sx={{ lineHeight: 1.2, display: "block" }}>{t.label}</Typography>
              <Typography sx={{ fontWeight: 800, fontSize: { xs: "1.15rem", sm: "1.6rem" }, color: t.color }}>{t.value}</Typography>
              <Typography variant="caption" color="text.secondary" sx={{ display: "block", overflowWrap: "anywhere" }}>{t.sub}</Typography>
            </Paper>
          </Grid>
        ))}
      </Grid>

      {/* Who received this month's money: every name on the list, tap one to filter */}
      <Paper variant="outlined" sx={{ p: 1.5, mb: 2 }} data-testid="collected-by">
        <Typography variant="caption" color="text.secondary" component="div" sx={{ mb: 0.75 }}>
          Collected this month, by who received it{group !== "all" || sportFilter !== "all" ? ` · ${[group !== "all" ? champTypeLabel(group) : "", sportFilter !== "all" ? sportFilter : ""].filter(Boolean).join(" · ")}` : ""}
        </Typography>
        <Stack direction="row" sx={{ flexWrap: "wrap", gap: 0.75 }}>
          {collection.byReceiver.map((r) => (
            <Chip
              key={r.name}
              size="small"
              label={`${r.name} ${rupees(r.total)}`}
              color={receiverFilter === r.name ? "success" : "default"}
              variant={receiverFilter === r.name ? "filled" : "outlined"}
              onClick={() => setReceiverFilter(receiverFilter === r.name ? "all" : r.name)}
              sx={{ fontWeight: r.total > 0 ? 700 : 400, opacity: r.total > 0 || receiverFilter === r.name ? 1 : 0.7 }}
            />
          ))}
        </Stack>
      </Paper>

      {counts.due.length + counts.soon.length > 0 && (
        <Button
          fullWidth
          variant="contained"
          startIcon={<WhatsApp />}
          sx={{ mb: 2, bgcolor: "#25D366", "&:hover": { bgcolor: "#1ebe5b" }, py: 1.2 }}
          onClick={() => setQueue([...counts.due, ...counts.soon].filter((m) => m.mobile))}
        >
          Send reminders ({counts.due.length + counts.soon.length})
        </Button>
      )}

      <Stack direction={{ xs: "column", sm: "row" }} spacing={1.5} sx={{ mb: 1.5 }}>
        <TextField
          size="small"
          fullWidth
          placeholder="Search name, ChampID or phone"
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          InputProps={{ startAdornment: <InputAdornment position="start"><Search /></InputAdornment> }}
        />
      </Stack>

      <ToggleButtonGroup size="small" exclusive fullWidth value={group} onChange={(_, v) => v && setGroup(v)} sx={{ mb: 1.5 }} aria-label="Champion type">
        <ToggleButton value="all">All types</ToggleButton>
        {CHAMP_TYPES.map((t) => (
          <ToggleButton key={t} value={t}>{champTypeLabel(t)}</ToggleButton>
        ))}
      </ToggleButtonGroup>

      <Stack direction="row" spacing={1.5} sx={{ mb: filtered ? 0.75 : 1.5 }}>
        <TextField select size="small" fullWidth label="Sport" value={sportFilter} onChange={(e) => setSportFilter(e.target.value)} SelectProps={{ native: false }} inputProps={{ "aria-label": "Sport" }}>
          <MenuItem value="all">All sports</MenuItem>
          {sportOptions.map((s) => (
            <MenuItem key={s} value={s}>{s}</MenuItem>
          ))}
        </TextField>
        <TextField select size="small" fullWidth label="Received by" value={receiverFilter} onChange={(e) => setReceiverFilter(e.target.value)} inputProps={{ "aria-label": "Received by" }}>
          <MenuItem value="all">Anyone</MenuItem>
          {receiverOptions.map((r) => (
            <MenuItem key={r} value={r}>{r}</MenuItem>
          ))}
        </TextField>
      </Stack>
      {filtered && (
        <Stack direction="row" alignItems="center" spacing={1} sx={{ mb: 1 }}>
          <Typography variant="caption" color="text.secondary" sx={{ flex: 1 }} data-testid="filter-summary">
            Showing {counts.all.length} member{counts.all.length === 1 ? "" : "s"} · {filterText}
          </Typography>
          <Button size="small" onClick={() => { setGroup("all"); setSportFilter("all"); setReceiverFilter("all"); }}>Clear filters</Button>
        </Stack>
      )}

      <Tabs value={tab} onChange={(_, v) => setTab(v)} variant="scrollable" allowScrollButtonsMobile sx={{ mb: 2 }}>
        <Tab value="due" label={`Due (${counts.due.length + counts.awaiting.length})`} />
        <Tab value="soon" label={`This week (${counts.soon.length})`} />
        <Tab value="paid" label={`Paid (${counts.paid.length})`} />
        <Tab value="lapsed" label={`Lapsed (${counts.lapsed.length})`} />
        <Tab value="all" label={`All (${counts.all.length})`} />
      </Tabs>

      {tab === "lapsed" && (
        <Alert severity="info" sx={{ mb: 2 }}>
          No payment for over 45 days. Record a payment if they are still training, otherwise mark them as left.
        </Alert>
      )}
      {error && <Alert severity="error" sx={{ mb: 2 }} onClose={() => setError("")}>{error}</Alert>}
      {toast && <Alert severity="success" sx={{ mb: 2 }} onClose={() => setToast("")}>{toast}</Alert>}

      {loading ? (
        <Box sx={{ display: "flex", justifyContent: "center", py: 6 }}><CircularProgress /></Box>
      ) : visible.length === 0 ? (
        <Typography color="text.secondary" textAlign="center" sx={{ py: 6 }}>
          {tab === "due" ? "Nobody is overdue 🎉" : "No members here."}
        </Typography>
      ) : (
        <Stack spacing={1.25}>
          {visible.map((m) => {
            const st = statusOf(m);
            const reminded = daysAgo(m.feeReminderAt);
            return (
              <Card key={m.userId} variant="outlined">
                <CardContent sx={{ pb: "12px !important" }}>
                  <Stack direction="row" spacing={1.5} alignItems="center">
                    <Avatar sx={{ bgcolor: m.champType === "kids" ? "secondary.main" : "primary.main", width: 40, height: 40 }}>
                      {m.name.charAt(0).toUpperCase()}
                    </Avatar>
                    <Box sx={{ flex: 1, minWidth: 0 }}>
                      <Typography fontWeight={700} noWrap>{m.name}</Typography>
                      <Typography variant="caption" color="text.secondary" component="div">
                        {m.champId} · {m.sport || NO_SPORT} · {m.champTypeLabel}{m.ladiesRate ? " · ladies rate" : ""}
                      </Typography>
                      {m.lastPaidOn && (
                        <Typography variant="caption" color="text.secondary" noWrap component="div">
                          {rupees(m.lastAmount || 0)} on {fmtDate(m.lastPaidOn)}{m.lastReceivedBy ? ` · received by ${m.lastReceivedBy}` : ""}
                        </Typography>
                      )}
                    </Box>
                    <Box sx={{ textAlign: "right" }}>
                      <Typography fontWeight={800} sx={{ whiteSpace: "nowrap" }}>
                        {rupees(m.monthlyFee)}<Typography component="span" variant="caption" color="text.secondary">/mo</Typography>
                      </Typography>
                      {m.customFee !== null && <Typography variant="caption" color="warning.main" display="block">special rate</Typography>}
                    </Box>
                  </Stack>

                  <Chip size="small" color={st.color} label={st.label} sx={{ mt: 1.25, maxWidth: "100%" }} />
                  {reminded !== null && m.state !== "paid" && (
                    <Typography variant="caption" color="text.secondary" sx={{ ml: 1 }}>
                      reminded {reminded === 0 ? "today" : `${reminded}d ago`}
                    </Typography>
                  )}

                  <Stack direction="row" spacing={1} sx={{ mt: 1.25 }}>
                    <Button variant="contained" size="small" startIcon={<Add />} onClick={() => setRecordFor(m)} sx={{ flex: 1, whiteSpace: "nowrap" }}>
                      Payment
                    </Button>
                    {m.state === "lapsed" && (
                      <Button size="small" color="inherit" onClick={() => markLeft(m)} sx={{ flex: 1 }}>
                        Mark as left
                      </Button>
                    )}
                    {m.mobile && m.state !== "paid" && (
                      <Button
                        size="small"
                        variant="outlined"
                        startIcon={<WhatsApp />}
                        onClick={() => openReminder(m)}
                        sx={{ flex: 1, color: "#128C7E", borderColor: "#25D366" }}
                      >
                        Remind
                      </Button>
                    )}
                    <IconButton size="small" onClick={() => toggleHistory(m)} aria-label="Payment history">
                      {expanded === m.userId ? <ExpandLess /> : <ExpandMore />}
                    </IconButton>
                  </Stack>

                  <Collapse in={expanded === m.userId} unmountOnExit>
                    <Box sx={{ mt: 1.5 }}>
                      <FeeField member={m} onSaved={(msg) => { setToast(msg); load(); }} />
                      {!history[m.userId] ? (
                        <CircularProgress size={20} />
                      ) : history[m.userId].length === 0 ? (
                        <Typography variant="body2" color="text.secondary">No payments yet.</Typography>
                      ) : (
                        <Stack spacing={0.75}>
                          {history[m.userId].map((p) => (
                            <Stack key={p._id} direction="row" alignItems="center" spacing={1} sx={{ fontSize: 13 }}>
                              <Box sx={{ flex: 1, minWidth: 0 }}>
                                <Typography variant="body2">
                                  {fmtDate(p.startDate)} → {fmtDate(p.endDate)}
                                </Typography>
                                {(p.lastPaymentDate || p.receivedBy) && (
                                  <Typography variant="caption" color="text.secondary">
                                    {p.lastPaymentDate ? `paid ${fmtDate(p.lastPaymentDate)}` : ""}
                                    {p.receivedBy ? `${p.lastPaymentDate ? " · " : ""}received by ${p.receivedBy}` : ""}
                                  </Typography>
                                )}
                              </Box>
                              <Typography variant="body2" fontWeight={600}>{rupees(p.amount || 0)}</Typography>
                              <Chip
                                size="small"
                                label={p.paymentStatus === "Paid" ? (p.paymentMethod || "Paid") : p.paymentStatus}
                                color={p.paymentStatus === "Paid" ? "success" : "default"}
                                variant="outlined"
                              />
                              {p.paymentStatus === "Paid" && (
                                <IconButton size="small" onClick={() => setEditing({ member: m, period: p })} aria-label="Edit period">
                                  <EditOutlined fontSize="small" />
                                </IconButton>
                              )}
                              <IconButton size="small" onClick={() => deletePeriod(m, p._id)} aria-label="Delete period">
                                <DeleteOutline fontSize="small" />
                              </IconButton>
                            </Stack>
                          ))}
                        </Stack>
                      )}
                    </Box>
                  </Collapse>
                </CardContent>
              </Card>
            );
          })}
        </Stack>
      )}

      {recordFor && (
        <RecordPaymentDialog
          member={recordFor}
          club={club}
          people={people}
          me={me}
          strict={strictReceivers}
          fullScreen={fullScreen}
          onClose={() => setRecordFor(null)}
          onSaved={(msg) => {
            setRecordFor(null);
            setToast(msg);
            setHistory((h) => {
              const { [recordFor.userId]: _, ...rest } = h;
              return rest;
            });
            load();
          }}
        />
      )}

      {editing && (
        <EditPeriodDialog
          member={editing.member}
          period={editing.period}
          people={people}
          strict={strictReceivers}
          fullScreen={fullScreen}
          onClose={() => setEditing(null)}
          onSaved={(msg) => {
            const { userId } = editing.member;
            setEditing(null);
            setToast(msg);
            setHistory((h) => {
              const { [userId]: _, ...rest } = h;
              return rest;
            });
            // reload the row's history so the edit shows straight away
            fetch(`/api/admin/fees/${userId}`)
              .then((r) => r.json())
              .then((data) => setHistory((h) => ({ ...h, [userId]: data.history || [] })))
              .catch(() => {});
            load();
          }}
        />
      )}

      {queue && (
        <ReminderQueue
          members={queue}
          clubName={clubName}
          fullScreen={fullScreen}
          onSend={openReminder}
          onClose={() => setQueue(null)}
        />
      )}
    </Container>
  );
}

function RecordPaymentDialog({
  member,
  club,
  people,
  me,
  strict,
  fullScreen,
  onClose,
  onSaved,
}: {
  member: Member;
  club: string;
  people: string[];
  me: string;
  strict: boolean;
  fullScreen: boolean;
  onClose: () => void;
  onSaved: (message: string) => void;
}) {
  const [months, setMonths] = useState(1);
  const [amount, setAmount] = useState(String(member.planFees[1]));
  const [method, setMethod] = useState<"cash" | "upi">("cash");
  const [utr, setUtr] = useState("");
  const [startDate, setStartDate] = useState(member.nextStart);
  // end date follows the plan and start until the admin types one
  const [endDate, setEndDate] = useState(periodEndYmd(member.nextStart, 1));
  const [endTouched, setEndTouched] = useState(false);
  const [paidOn, setPaidOn] = useState(todayYmd());
  // the signed-in staff member's own name on the list (the server resolves "Sasikumar" to "Sasi")
  const [receivedBy, setReceivedBy] = useState(me || "");
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");

  const pickMonths = (m: number) => {
    setMonths(m);
    setAmount(String(member.planFees[m]));
    if (!endTouched && startDate) setEndDate(periodEndYmd(startDate, m));
  };
  const changeStart = (v: string) => {
    setStartDate(v);
    if (!endTouched && /^\d{4}-\d{2}-\d{2}$/.test(v)) setEndDate(periodEndYmd(v, months));
  };
  const changeEnd = (v: string) => {
    setEndTouched(true);
    setEndDate(v);
  };

  const valid = Number(amount) >= 0 && !!startDate && !!endDate && daysBetweenYmd(startDate, endDate) >= 0 && receivedBy.trim().length > 0;

  const save = async () => {
    setSaving(true);
    setError("");
    try {
      const res = await fetch("/api/admin/fees", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          userId: member.userId,
          months,
          amount: Number(amount),
          method,
          utr: method === "upi" ? utr : undefined,
          startDate,
          endDate,
          paidOn,
          receivedBy: receivedBy.trim(),
          club,
        }),
      });
      const data = await res.json();
      if (!data.success) throw new Error(data.error);
      onSaved(`Recorded ${rupees(Number(amount))} for ${member.name} — paid till ${fmtYmd(endDate)}`);
    } catch (e: any) {
      setError(e.message || "Failed to save");
    } finally {
      setSaving(false);
    }
  };

  return (
    <Dialog open onClose={saving ? undefined : onClose} fullScreen={fullScreen} maxWidth="xs" fullWidth>
      <DialogTitle>
        Record payment
        <Typography variant="body2" color="text.secondary">{member.name} · {member.champId}</Typography>
      </DialogTitle>
      <DialogContent dividers>
        <Stack spacing={2.5}>
          <Box>
            <Typography variant="subtitle2" gutterBottom>Plan</Typography>
            <Grid container spacing={1}>
              {MONTH_OPTIONS.map((m) => (
                <Grid item xs={6} key={m}>
                  <Paper
                    variant="outlined"
                    onClick={() => pickMonths(m)}
                    sx={{
                      p: 1.25,
                      textAlign: "center",
                      cursor: "pointer",
                      borderColor: months === m ? "primary.main" : "divider",
                      borderWidth: months === m ? 2 : 1,
                      bgcolor: months === m ? "action.selected" : "background.paper",
                    }}
                  >
                    <Typography fontWeight={700}>{m} month{m > 1 ? "s" : ""}</Typography>
                    <Typography variant="body2" color="text.secondary">{rupees(member.planFees[m])}</Typography>
                  </Paper>
                </Grid>
              ))}
            </Grid>
          </Box>

          <TextField
            label="Amount received"
            type="number"
            value={amount}
            onChange={(e) => setAmount(e.target.value)}
            InputProps={{ startAdornment: <InputAdornment position="start">₹</InputAdornment> }}
            inputProps={{ min: 0, inputMode: "numeric" }}
            helperText="Change it for discounts or special rates"
          />

          <Box>
            <Typography variant="subtitle2" gutterBottom>Paid by</Typography>
            <ToggleButtonGroup fullWidth exclusive value={method} onChange={(_, v) => v && setMethod(v)}>
              <ToggleButton value="cash">Cash</ToggleButton>
              <ToggleButton value="upi">UPI</ToggleButton>
            </ToggleButtonGroup>
          </Box>

          {method === "upi" && (
            <TextField
              label="UPI reference (optional)"
              value={utr}
              onChange={(e) => setUtr(e.target.value.replace(/[^\d\s]/g, ""))}
              inputProps={{ inputMode: "numeric", maxLength: 16 }}
              helperText="12-digit UTR — prevents the same payment being recorded twice"
            />
          )}

          <ReceivedByField value={receivedBy} people={people} strict={strict} onChange={setReceivedBy} />

          <PeriodDateFields
            startDate={startDate}
            endDate={endDate}
            paidOn={paidOn}
            onStart={changeStart}
            onEnd={changeEnd}
            onPaidOn={setPaidOn}
          />

          {error && <Alert severity="error">{error}</Alert>}
        </Stack>
      </DialogContent>
      <DialogActions sx={{ px: 3, py: 2 }}>
        <Button onClick={onClose} disabled={saving}>Cancel</Button>
        <Button variant="contained" size="large" onClick={save} disabled={saving || !valid}>
          {saving ? <CircularProgress size={22} color="inherit" /> : `Save ${rupees(Number(amount) || 0)}`}
        </Button>
      </DialogActions>
    </Dialog>
  );
}

// Correct a recorded period: dates, amount, how and when it was paid.
function EditPeriodDialog({
  member,
  period,
  people,
  strict,
  fullScreen,
  onClose,
  onSaved,
}: {
  member: Member;
  period: Period;
  people: string[];
  strict: boolean;
  fullScreen: boolean;
  onClose: () => void;
  onSaved: (message: string) => void;
}) {
  const [startDate, setStartDate] = useState(ymdOf(period.startDate));
  const [endDate, setEndDate] = useState(ymdOf(period.endDate));
  const [paidOn, setPaidOn] = useState(ymdOf(period.lastPaymentDate) || todayYmd());
  const [amount, setAmount] = useState(String(period.amount ?? 0));
  const [method, setMethod] = useState<"cash" | "upi">(period.paymentMethod === "Cash" ? "cash" : "upi");
  const [receivedBy, setReceivedBy] = useState(period.receivedBy || "");
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");

  const valid = Number(amount) >= 0 && !!startDate && !!endDate && daysBetweenYmd(startDate, endDate) >= 0;

  const save = async () => {
    setSaving(true);
    setError("");
    try {
      const res = await fetch(`/api/admin/fees/${member.userId}`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "editPeriod", subscriptionId: period._id, startDate, endDate, paidOn, amount: Number(amount), method, receivedBy: receivedBy.trim() || undefined }),
      });
      const data = await res.json();
      if (!data.success) throw new Error(data.error);
      onSaved(`Updated ${member.name}'s period — ${fmtYmd(startDate)} to ${fmtYmd(endDate)}, ${rupees(Number(amount))}`);
    } catch (e: any) {
      setError(e.message || "Failed to save");
    } finally {
      setSaving(false);
    }
  };

  return (
    <Dialog open onClose={saving ? undefined : onClose} fullScreen={fullScreen} maxWidth="xs" fullWidth>
      <DialogTitle>
        Edit payment
        <Typography variant="body2" color="text.secondary">{member.name} · {member.champId}</Typography>
      </DialogTitle>
      <DialogContent dividers>
        <Stack spacing={2.5}>
          <PeriodDateFields
            startDate={startDate}
            endDate={endDate}
            paidOn={paidOn}
            onStart={setStartDate}
            onEnd={setEndDate}
            onPaidOn={setPaidOn}
          />

          <TextField
            label="Amount received"
            type="number"
            value={amount}
            onChange={(e) => setAmount(e.target.value)}
            InputProps={{ startAdornment: <InputAdornment position="start">₹</InputAdornment> }}
            inputProps={{ min: 0, inputMode: "numeric" }}
          />

          <Box>
            <Typography variant="subtitle2" gutterBottom>Paid by</Typography>
            <ToggleButtonGroup fullWidth exclusive value={method} onChange={(_, v) => v && setMethod(v)}>
              <ToggleButton value="cash">Cash</ToggleButton>
              <ToggleButton value="upi">UPI</ToggleButton>
            </ToggleButtonGroup>
          </Box>

          <ReceivedByField value={receivedBy} people={people} strict={strict} onChange={setReceivedBy} />

          {error && <Alert severity="error">{error}</Alert>}
        </Stack>
      </DialogContent>
      <DialogActions sx={{ px: 3, py: 2 }}>
        <Button onClick={onClose} disabled={saving}>Cancel</Button>
        <Button variant="contained" size="large" onClick={save} disabled={saving || !valid}>
          {saving ? <CircularProgress size={22} color="inherit" /> : "Save changes"}
        </Button>
      </DialogActions>
    </Dialog>
  );
}

// WhatsApp can't send in bulk for free, so walk through the list one tap per member.
function ReminderQueue({
  members,
  clubName,
  fullScreen,
  onSend,
  onClose,
}: {
  members: Member[];
  clubName: string;
  fullScreen: boolean;
  onSend: (m: Member) => void;
  onClose: () => void;
}) {
  const [index, setIndex] = useState(0);
  const m = members[index];
  const done = index >= members.length;

  return (
    <Dialog open onClose={onClose} fullScreen={fullScreen} maxWidth="xs" fullWidth>
      <DialogTitle>
        Send reminders
        <Typography variant="body2" color="text.secondary">
          {done ? "All done" : `${index + 1} of ${members.length}`}
        </Typography>
      </DialogTitle>
      <DialogContent dividers>
        {done ? (
          <Typography sx={{ py: 4, textAlign: "center" }}>All reminders opened ✅</Typography>
        ) : (
          <Stack spacing={1.5}>
            <Typography fontWeight={700}>{m.name}</Typography>
            <Typography variant="body2" color="text.secondary">{statusOf(m).label}</Typography>
            <Paper variant="outlined" sx={{ p: 1.5, bgcolor: "#e7fbe9", whiteSpace: "pre-wrap", fontSize: 14 }}>
              {reminderText(m, clubName)}
            </Paper>
          </Stack>
        )}
      </DialogContent>
      <DialogActions sx={{ px: 3, py: 2 }}>
        {done ? (
          <Button fullWidth variant="contained" onClick={onClose}>Close</Button>
        ) : (
          <>
            <Button onClick={() => setIndex((i) => i + 1)}>Skip</Button>
            <Box sx={{ flex: 1 }} />
            <Button
              variant="contained"
              startIcon={<WhatsApp />}
              sx={{ bgcolor: "#25D366", "&:hover": { bgcolor: "#1ebe5b" } }}
              onClick={() => {
                onSend(m);
                setIndex((i) => i + 1);
              }}
            >
              Open WhatsApp
            </Button>
          </>
        )}
      </DialogActions>
    </Dialog>
  );
}
