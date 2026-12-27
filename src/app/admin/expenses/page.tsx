"use client";

import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  Alert,
  Box,
  Button,
  Chip,
  CircularProgress,
  Container,
  Dialog,
  DialogActions,
  DialogContent,
  DialogTitle,
  Divider,
  Fab,
  Grid,
  IconButton,
  InputAdornment,
  Link,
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
  Tooltip,
  Typography,
  useMediaQuery,
  useTheme,
} from "@mui/material";
import { Add, ChevronLeft, ChevronRight, DeleteOutline, Download, EditOutlined, OpenInNew, Search } from "@mui/icons-material";
import { useSession } from "next-auth/react";
import { useSiteSettings } from "@/app/hooks/useSiteSettings";
import { CHAMP_TYPES } from "@/app/lib/pricing";
import {
  BOOKING_SPORTS,
  bookingCategory,
  champTypeLabel,
  defaultReceiver,
  incomeKind,
  IncomeKind,
  LEGACY_INCOME_CATEGORIES,
  memberCategory,
  NOT_RECORDED,
  parseBookingCategory,
  parseMemberCategory,
  REGISTRATION_SPORTS,
} from "@/app/lib/categories";

type EntryType = "expense" | "income";

interface Entry {
  _id: string;
  type?: EntryType; // missing on older records = expense
  amount: number;
  description: string;
  paidBy: string;
  category: string;
  paymentMethod: "cash" | "gpay";
  transactionId?: string;
  date: string;
}

interface Breakdown {
  name: string;
  total: number;
}

// One money-in source under its app-wide category name ("Football · Kids", "Football booking",
// "Reserve money"): what the app counted (fees, bookings, tournament entries) and what was entered here
interface IncomeSource {
  name: string;
  kind: IncomeKind;
  app: number;
  entered: number;
  total: number;
}

// Who received money in: member fees they took and money-in entries they received
interface IncomeReceiver {
  name: string;
  fees: number;
  bookings: number;
  entered: number;
  total: number;
}

// A fee payment or paid booking nobody is recorded as having received
interface UnrecordedItem {
  kind: "fee" | "booking";
  id: string;
  title: string;
  detail: string;
  amount: number;
  date: string; // YYYY-MM-DD the money came in
}

// One payment the app counted as money in: a member's fee, a paid booking or a tournament entry
type FeeTiming = "current" | "earlier" | "later";
interface IncomeItem {
  kind: "fee" | "booking" | "tournament";
  id: string;
  title: string;
  detail: string;
  amount: number;
  date: string; // YYYY-MM-DD the money came in
  category: string; // its "Money in by source" line
  receivedBy: string; // "" = nobody named
  paidFor?: FeeTiming; // fees: for the month it was paid in, an earlier one (late) or a later one (ahead)
  find?: string; // ChampID / play date: what finds it where it was recorded
  offBoard?: boolean; // a fee of a member who is no longer subscribed: not on the fee board
}
type FeeTimingTotals = Record<FeeTiming, { total: number; count: number }>;

// Which of those payments the list behind a figure shows. `what` is "all", "kind:fee",
// "kind:booking" or "cat:<a Money in by source line>".
interface ItemFilter {
  what: string;
  receiver: string; // "all", a name, or "Not recorded"
  paidFor: "all" | FeeTiming;
}
const ALL = "all";
const itemFilter = (f: Partial<ItemFilter> = {}): ItemFilter => ({ what: ALL, receiver: ALL, paidFor: ALL, ...f });
const matchesItem = (i: IncomeItem, f: ItemFilter) =>
  (f.what === ALL || (f.what.startsWith("kind:") ? i.kind === f.what.slice(5) : i.category === f.what.slice(4))) &&
  (f.receiver === ALL || (i.kind !== "tournament" && (i.receivedBy || NOT_RECORDED) === f.receiver)) &&
  (f.paidFor === ALL || (i.kind === "fee" && (i.paidFor || "current") === f.paidFor));

interface Summary {
  total: number;
  previousTotal: number;
  previousIncome: number;
  byCategory: Breakdown[];
  byPerson: Breakdown[];
  byMethod: Breakdown[];
  income: { fees: number; bookings: number; tournaments: number; other: number; byCategory: Breakdown[]; sources: IncomeSource[]; byReceiver: IncomeReceiver[]; unrecorded: UnrecordedItem[]; items: IncomeItem[]; feeTiming: FeeTimingTotals; total: number };
  net: number;
  reserve: { tracked: boolean; opening: number | null; closing: number | null; openingBalance: number; openingMonth: string };
}

interface YearRow {
  month: string;
  fees: number;
  bookings: number;
  tournaments: number;
  otherIncome: number;
  spent: number;
  income: number;
  net: number;
  reserve: number | null; // null before the opening month in Settings
}

interface YearReport {
  year: number;
  opening: number;
  openingMonth: string;
  months: YearRow[];
  totals: { fees: number; bookings: number; tournaments: number; otherIncome: number; spent: number; income: number; net: number };
}

const rupees = (n: number) => `${n < 0 ? "−" : ""}₹${Math.round(Math.abs(n)).toLocaleString("en-IN")}`;
const thisMonth = () => {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}`;
};
const shiftMonth = (month: string, delta: number) => {
  const [y, m] = month.split("-").map(Number);
  const d = new Date(y, m - 1 + delta, 1);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}`;
};
const monthLabel = (month: string, short = false) => {
  const [y, m] = month.split("-").map(Number);
  return new Date(y, m - 1, 1).toLocaleDateString("en-IN", { month: short ? "short" : "long", year: short ? undefined : "numeric" });
};
const dayLabel = (iso: string) =>
  new Date(iso).toLocaleDateString("en-IN", { weekday: "short", day: "numeric", month: "short" });
const isIncome = (e: Entry) => e.type === "income";
// The category an entry is counted under in the tallies (two-day-old money-in names are mapped)
const categoryOf = (e: Entry) => (isIncome(e) ? LEGACY_INCOME_CATEGORIES[e.category] || e.category : e.category);

// A line tapped in one of the tallies: the ledger entries behind it
interface EntryPick {
  type: EntryType;
  by: "category" | "person";
  name: string;
}
const pickLabel = (p: EntryPick) =>
  `${p.type === "income" ? "Money in" : "Expenses"} · ${p.by === "person" ? (p.type === "income" ? "received by " : "paid by ") : ""}${p.name}`;
// An amount in a tally that opens its entries
const amountLinkSx = { font: "inherit", fontWeight: 600, verticalAlign: "baseline" } as const;
const vsLast = (now: number, before: number) =>
  before ? `${now - before >= 0 ? "▲" : "▼"} ${rupees(Math.abs(now - before))} vs last month` : undefined;

function StatTile({ label, value, sub, valueColor }: { label: string; value: string; sub?: React.ReactNode; valueColor?: string }) {
  return (
    <Paper variant="outlined" sx={{ p: { xs: 1.5, sm: 2 }, height: "100%" }}>
      <Typography variant="caption" color="text.secondary">{label}</Typography>
      <Typography sx={{ fontWeight: 800, fontSize: { xs: "1.2rem", sm: "1.6rem" }, color: valueColor || "text.primary", lineHeight: 1.3, overflowWrap: "anywhere" }}>
        {value}
      </Typography>
      {sub && <Typography variant="caption" color="text.secondary" component="div">{sub}</Typography>}
    </Paper>
  );
}

// Ranked horizontal bars, one hue (magnitude). Label and value are always visible as text.
function BreakdownBars({ title, rows, total, color = "primary.main", onPick }: { title: string; rows: Breakdown[]; total: number; color?: string; onPick?: (name: string) => void }) {
  const max = Math.max(...rows.map((r) => r.total), 1);
  return (
    <Paper variant="outlined" sx={{ p: 2, height: "100%" }}>
      <Typography variant="subtitle2" sx={{ mb: 1.5 }}>{title}</Typography>
      {rows.length === 0 ? (
        <Typography variant="body2" color="text.secondary">Nothing yet</Typography>
      ) : (
        <Stack spacing={1.25}>
          {rows.map((r) => (
            <Tooltip key={r.name} title={`${r.name}: ${rupees(r.total)} (${Math.round((r.total / (total || 1)) * 100)}%)`} placement="top">
              <Box
                component={onPick ? "button" : "div"}
                type={onPick ? "button" : undefined}
                onClick={onPick ? () => onPick(r.name) : undefined}
                aria-label={onPick ? `Show the entries of ${r.name}` : undefined}
                sx={onPick ? { display: "block", width: "100%", p: 0, border: 0, background: "none", font: "inherit", color: "inherit", textAlign: "left", cursor: "pointer", borderRadius: 1, "&:hover": { bgcolor: "action.hover" } } : undefined}
              >
                <Stack direction="row" justifyContent="space-between" sx={{ mb: 0.5 }}>
                  <Typography variant="body2" noWrap sx={{ pr: 1 }}>{r.name}</Typography>
                  <Typography variant="body2" fontWeight={600}>{rupees(r.total)}</Typography>
                </Stack>
                <Box sx={{ height: 10, bgcolor: "action.hover", borderRadius: "0 4px 4px 0" }}>
                  <Box sx={{ height: "100%", width: `${Math.max((r.total / max) * 100, 2)}%`, bgcolor: color, borderRadius: "0 4px 4px 0" }} />
                </Box>
              </Box>
            </Tooltip>
          ))}
        </Stack>
      )}
      {onPick && rows.length > 0 && (
        <Typography variant="caption" color="text.secondary" component="div" sx={{ mt: 1.25 }}>
          Tap a line to see and edit its entries.
        </Typography>
      )}
    </Paper>
  );
}

const KIND_TITLES: Record<IncomeKind, string> = { membership: "Membership fees", booking: "Bookings", other: "Other money" };
const numCell = { textAlign: "right" as const, whiteSpace: "nowrap" as const };
const tallyTableSx = { "& td, & th": { px: 0.75, py: 0.6, "&:first-of-type": { pl: 0 }, "&:last-of-type": { pr: 0 } } };
const dashOr = (n: number) => (n ? rupees(n) : "–");
const phoneHide = { display: { xs: "none", sm: "inline" } } as const;
const phoneOnly = { display: { xs: "inline", sm: "none" } } as const;

// Money in by source, under the same names as the registration form (sport · champion type) and
// the booking page (sport booking): what the app recorded beside the money-in entries typed
// under that category, so cash in hand can be tallied line by line.
function IncomeSources({ rows, total, onPick, onOpen }: { rows: IncomeSource[]; total: number; onPick: (name: string) => void; onOpen: (f: Partial<ItemFilter>) => void }) {
  const app = rows.reduce((s, r) => s + r.app, 0);
  const entered = rows.reduce((s, r) => s + r.entered, 0);
  const kinds = (["membership", "booking", "other"] as IncomeKind[]).filter((k) => rows.some((r) => r.kind === k));
  return (
    <Paper variant="outlined" sx={{ p: { xs: 1.5, sm: 2 } }} data-testid="income-sources">
      <Typography variant="subtitle2" sx={{ mb: 1 }}>Money in by source</Typography>
      {rows.length === 0 ? (
        <Typography variant="body2" color="text.secondary">Nothing yet</Typography>
      ) : (
        <Table size="small" sx={tallyTableSx}>
          <TableHead>
            <TableRow>
              <TableCell>Source</TableCell>
              <TableCell sx={numCell}>In the app</TableCell>
              <TableCell sx={numCell}>Entered here</TableCell>
              <TableCell sx={numCell}>Total</TableCell>
            </TableRow>
          </TableHead>
          <TableBody>
            {kinds.map((k) => {
              const group = rows.filter((r) => r.kind === k);
              return (
                <React.Fragment key={k}>
                  <TableRow sx={{ "& td": { bgcolor: "action.hover", fontWeight: 700, fontSize: 12 } }}>
                    <TableCell>{KIND_TITLES[k]}</TableCell>
                    <TableCell sx={numCell}>
                      {group.some((r) => r.app) ? (
                        <Link component="button" type="button" underline="always" color="inherit" onClick={() => onOpen(k === "membership" ? { what: "kind:fee" } : k === "booking" ? { what: "kind:booking" } : { what: "kind:tournament" })} aria-label={`Show the ${KIND_TITLES[k].toLowerCase()} recorded in the app`} sx={{ ...amountLinkSx, fontWeight: 700, fontSize: 12 }}>
                          {rupees(group.reduce((s, r) => s + r.app, 0))}
                        </Link>
                      ) : "–"}
                    </TableCell>
                    <TableCell sx={numCell}>{dashOr(group.reduce((s, r) => s + r.entered, 0))}</TableCell>
                    <TableCell sx={numCell}>{rupees(group.reduce((s, r) => s + r.total, 0))}</TableCell>
                  </TableRow>
                  {group.map((r) => (
                    <TableRow key={r.name}>
                      <TableCell>{r.name}</TableCell>
                      <TableCell sx={{ ...numCell, color: r.app ? "text.primary" : "text.disabled" }}>
                        {r.app ? (
                          <Link component="button" type="button" underline="always" onClick={() => onOpen({ what: `cat:${r.name}` })} aria-label={`Show the ${r.name} payments recorded in the app`} sx={amountLinkSx} data-testid="source-app">
                            {rupees(r.app)}
                          </Link>
                        ) : "–"}
                      </TableCell>
                      <TableCell sx={{ ...numCell, color: r.entered ? "text.primary" : "text.disabled" }}>
                        {r.entered ? (
                          <Link component="button" type="button" underline="always" onClick={() => onPick(r.name)} aria-label={`Show and edit the ${r.name} entries`} sx={amountLinkSx}>
                            {rupees(r.entered)}
                          </Link>
                        ) : "–"}
                      </TableCell>
                      <TableCell sx={{ ...numCell, fontWeight: 600, color: "success.main" }}>{rupees(r.total)}</TableCell>
                    </TableRow>
                  ))}
                </React.Fragment>
              );
            })}
            <TableRow sx={{ "& td": { borderBottom: 0, fontWeight: 700 } }}>
              <TableCell>Total</TableCell>
              <TableCell sx={numCell}>
                {app ? (
                  <Link component="button" type="button" underline="always" color="inherit" onClick={() => onOpen({})} aria-label="Show every payment recorded in the app" sx={{ ...amountLinkSx, fontWeight: 700 }}>
                    {rupees(app)}
                  </Link>
                ) : rupees(app)}
              </TableCell>
              <TableCell sx={numCell}>{rupees(entered)}</TableCell>
              <TableCell sx={{ ...numCell, color: "success.main" }}>{rupees(total)}</TableCell>
            </TableRow>
          </TableBody>
        </Table>
      )}
      <Typography variant="caption" color="text.secondary" component="div" sx={{ mt: 1 }}>
        In the app = member fees (by the member&apos;s sport and champion type), bookings and tournament entries recorded in the app. Entered here = money-in entries added on this page.
      </Typography>
      <Typography variant="caption" color="text.secondary" component="div" sx={{ mt: 0.5 }} data-testid="where-to-edit">
        Tap an amount to see what is behind it: under &quot;In the app&quot; the members and bookings that make it up, each with a link to where it was recorded (member fees on the <Link href="/admin/fees">Fee board</Link>, bookings in <Link href="/admin/manage">Bookings</Link>, tournament entries in <Link href="/admin/tournaments">Tournaments</Link>); under &quot;Entered here&quot; the entries, to change them.
      </Typography>
    </Paper>
  );
}

// Who received the money in: fees taken at the desk plus money-in entries, per person.
// Every rupee of money in against the person who took it: member fees, paid bookings and the
// entries typed here. The last line is the same figure as "Money in", so the page tallies.
function IncomeReceivers({ rows, tournaments, unrecorded, onPick, onResolve, onOpen }: {
  rows: IncomeReceiver[];
  tournaments: number; // tournament entries have no receiver
  unrecorded: UnrecordedItem[];
  onPick: (name: string) => void;
  onResolve: () => void;
  onOpen: (f: Partial<ItemFilter>) => void;
}) {
  // an amount that opens the fees or bookings behind it
  const behind = (amount: number, f: Partial<ItemFilter>, label: string, bold = false) =>
    amount ? (
      <Link component="button" type="button" underline="always" color={bold ? "inherit" : "primary"} onClick={() => onOpen(f)} aria-label={label} sx={{ ...amountLinkSx, ...(bold && { fontWeight: 700 }) }}>
        {rupees(amount)}
      </Link>
    ) : "–";
  const sum = (key: "fees" | "bookings" | "entered" | "total") => rows.reduce((s, r) => s + r[key], 0);
  const unrecordedTotal = unrecorded.reduce((s, u) => s + u.amount, 0);
  return (
    <Paper variant="outlined" sx={{ p: { xs: 1.5, sm: 2 }, height: "100%" }} data-testid="income-receivers">
      <Typography variant="subtitle2" sx={{ mb: 1 }}>Money in, by who received it</Typography>
      {rows.length === 0 && !tournaments ? (
        <Typography variant="body2" color="text.secondary">Nothing yet</Typography>
      ) : (
        <Box sx={{ overflowX: "auto" }}>
        {/* five columns: smaller type and shorter headings on a phone so the Total stays on screen */}
        <Table size="small" sx={{ ...tallyTableSx, "& td, & th": { ...tallyTableSx["& td, & th"], px: { xs: 0.5, sm: 0.75 }, fontSize: { xs: 12, sm: 14 } } }}>
          <TableHead>
            <TableRow>
              <TableCell>Received by</TableCell>
              <TableCell sx={numCell}><Box component="span" sx={phoneHide}>Member fees</Box><Box component="span" sx={phoneOnly}>Fees</Box></TableCell>
              <TableCell sx={numCell}>Bookings</TableCell>
              <TableCell sx={numCell}>Entered<Box component="span" sx={phoneHide}> here</Box></TableCell>
              <TableCell sx={numCell}>Total</TableCell>
            </TableRow>
          </TableHead>
          <TableBody>
            {rows.map((r) => (
              <TableRow key={r.name} data-testid={r.name === NOT_RECORDED ? "receiver-not-recorded" : undefined}>
                <TableCell>
                  {r.name}
                  {r.name === NOT_RECORDED && unrecorded.length > 0 && (
                    <Link component="button" type="button" underline="always" onClick={onResolve} aria-label="Say who received the money that is not recorded" sx={{ display: "block", font: "inherit", fontSize: 12, fontWeight: 600, textAlign: "left" }}>
                      Who received it?
                    </Link>
                  )}
                </TableCell>
                <TableCell sx={{ ...numCell, color: r.fees ? "text.primary" : "text.disabled" }} data-testid="receiver-fees">{behind(r.fees, { what: "kind:fee", receiver: r.name }, `Show the member fees received by ${r.name}`)}</TableCell>
                <TableCell sx={{ ...numCell, color: r.bookings ? "text.primary" : "text.disabled" }} data-testid="receiver-bookings">{behind(r.bookings, { what: "kind:booking", receiver: r.name }, `Show the bookings received by ${r.name}`)}</TableCell>
                <TableCell sx={{ ...numCell, color: r.entered ? "text.primary" : "text.disabled" }}>
                  {r.entered ? (
                    <Link component="button" type="button" underline="always" onClick={() => onPick(r.name)} aria-label={`Show and edit the money-in entries received by ${r.name}`} sx={amountLinkSx}>
                      {rupees(r.entered)}
                    </Link>
                  ) : "–"}
                </TableCell>
                <TableCell sx={{ ...numCell, fontWeight: 600 }}>{rupees(r.total)}</TableCell>
              </TableRow>
            ))}
            {tournaments > 0 && (
              <TableRow>
                <TableCell colSpan={4}>Tournament entries (no person)</TableCell>
                <TableCell sx={{ ...numCell, fontWeight: 600 }}>{behind(tournaments, { what: "kind:tournament" }, "Show the tournament entries")}</TableCell>
              </TableRow>
            )}
            <TableRow data-testid="receivers-total" sx={{ "& td": { borderBottom: 0, fontWeight: 700 } }}>
              <TableCell>Money in</TableCell>
              <TableCell sx={numCell}>{behind(sum("fees"), { what: "kind:fee" }, "Show every member fee", true)}</TableCell>
              <TableCell sx={numCell}>{behind(sum("bookings"), { what: "kind:booking" }, "Show every paid booking", true)}</TableCell>
              <TableCell sx={numCell}>{dashOr(sum("entered"))}</TableCell>
              <TableCell sx={numCell}>{rupees(sum("total") + tournaments)}</TableCell>
            </TableRow>
          </TableBody>
        </Table>
        </Box>
      )}
      <Typography variant="caption" color="text.secondary" component="div" sx={{ mt: 1 }}>
        {unrecorded.length > 0
          ? `${rupees(unrecordedTotal)} in ${unrecorded.length} payment${unrecorded.length === 1 ? "" : "s"} has nobody named — tap “Who received it?” to see ${unrecorded.length === 1 ? "it" : "them"} and choose the person.`
          : "A fee or a booking goes to whoever took the money, on the day it came in."}
      </Typography>
    </Paper>
  );
}

// Member fees by the month they were for. A fee paid late — last month's fee paid this month —
// is counted in the month the money came in, like every other rupee; this shows that part by
// itself, and what was paid ahead.
function FeeTimingCard({ timing, monthName, onOpen }: { timing: FeeTimingTotals; monthName?: string; onOpen: (f: Partial<ItemFilter>) => void }) {
  const total = timing.current.total + timing.earlier.total + timing.later.total;
  const tiles: { key: FeeTiming; label: string; sub: string; color: string }[] = [
    { key: "current", label: monthName ? `Fees for ${monthName}` : "For the month they were paid in", sub: "paid in its own month", color: "text.primary" },
    { key: "earlier", label: monthName ? "Earlier months' fees, paid late" : "For an earlier month, paid late", sub: monthName ? `received in ${monthName}` : "received on these dates", color: timing.earlier.total ? "warning.dark" : "text.disabled" },
    { key: "later", label: monthName ? "Later months' fees, paid ahead" : "For a later month, paid ahead", sub: "paid before the month began", color: timing.later.total ? "text.primary" : "text.disabled" },
  ];
  return (
    <Paper variant="outlined" sx={{ p: { xs: 1.5, sm: 2 } }} data-testid="fee-timing">
      <Stack direction="row" justifyContent="space-between" alignItems="baseline" sx={{ mb: 1 }}>
        <Typography variant="subtitle2">Member fees, by the month they were for</Typography>
        <Typography variant="body2" fontWeight={700}>{rupees(total)}</Typography>
      </Stack>
      <Grid container spacing={1}>
        {tiles.map((t) => {
          const v = timing[t.key];
          return (
            <Grid item xs={12} sm={4} key={t.key}>
              <Box
                component="button"
                type="button"
                disabled={!v.count}
                onClick={() => onOpen({ what: "kind:fee", paidFor: t.key })}
                aria-label={`${t.label}: ${rupees(v.total)} in ${v.count} payment${v.count === 1 ? "" : "s"}. Show them`}
                data-testid={`fee-timing-${t.key}`}
                sx={{
                  display: "block", width: "100%", textAlign: "left", font: "inherit", color: "inherit", bgcolor: "background.paper",
                  border: 1, borderColor: t.key === "earlier" && v.total ? "warning.main" : "divider", borderRadius: 1, px: 1.25, py: 1,
                  cursor: v.count ? "pointer" : "default", "&:hover": v.count ? { bgcolor: "action.hover" } : undefined,
                }}
              >
                <Typography variant="caption" color="text.secondary" component="div">{t.label}</Typography>
                <Typography sx={{ fontWeight: 800, fontSize: "1.15rem", color: t.color, lineHeight: 1.3 }}>{rupees(v.total)}</Typography>
                <Typography variant="caption" color="text.secondary" component="div">
                  {v.count ? `${v.count} payment${v.count === 1 ? "" : "s"} · ${t.sub}` : "none"}
                </Typography>
              </Box>
            </Grid>
          );
        })}
      </Grid>
      <Typography variant="caption" color="text.secondary" component="div" sx={{ mt: 1 }}>
        All of it is counted on the day the money came in. A fee is &quot;paid late&quot; when its period began in a month before the one it was paid in. Tap a figure to see the members.
      </Typography>
    </Paper>
  );
}

const FEE_FOR: Record<FeeTiming, string> = { current: "For the month it was paid in", earlier: "For an earlier month (paid late)", later: "For a later month (paid ahead)" };
const KIND_WORD: Record<IncomeItem["kind"], string> = { fee: "Member fee", booking: "Booking", tournament: "Tournament entry" };
// Where a payment was recorded, and can be changed
const recordedAt = (i: IncomeItem) =>
  i.kind === "fee"
    ? i.offBoard
      ? // not subscribed any more: the fee board does not list them, the member editor does
        { href: `/admin/manage?member=${encodeURIComponent(i.find || "")}`, label: "Member" }
      : { href: `/admin/fees?q=${encodeURIComponent(i.find || "")}`, label: "Fee board" }
    : i.kind === "booking"
      ? { href: `/admin/manage?bookingDate=${encodeURIComponent(i.find || "")}`, label: "Bookings" }
      : { href: `/admin/tournaments?tab=registrations&q=${encodeURIComponent(i.find || "")}`, label: "Tournaments" };
const shortDay = (ymdText: string) => new Date(`${ymdText}T00:00:00`).toLocaleDateString("en-IN", { day: "numeric", month: "short" });

// The fees, bookings and tournament entries behind a figure of the tallies: every one named, with
// who received it and a link to where it was recorded. The filters start on the figure that was
// tapped and can be changed to look at any other category, person or late fees.
function ItemsDialog({ items, start, period, fullScreen, onClose }: {
  items: IncomeItem[];
  start: ItemFilter;
  period: string;
  fullScreen: boolean;
  onClose: () => void;
}) {
  const [f, setF] = useState<ItemFilter>(start);
  const [q, setQ] = useState("");
  const categories = useMemo(() => {
    const names = Array.from(new Set(items.map((i) => i.category)));
    return (["membership", "booking", "other"] as IncomeKind[]).map((k) => ({ kind: k, names: names.filter((n) => incomeKind(n) === k).sort((a, b) => a.localeCompare(b)) }));
  }, [items]);
  const receivers = useMemo(() => {
    const names = Array.from(new Set(items.filter((i) => i.kind !== "tournament").map((i) => i.receivedBy || NOT_RECORDED)));
    return names.sort((a, b) => Number(a === NOT_RECORDED) - Number(b === NOT_RECORDED) || a.localeCompare(b));
  }, [items]);
  const shown = useMemo(() => {
    const text = q.trim().toLowerCase();
    return items.filter((i) => matchesItem(i, f) && (!text || [i.title, i.detail, i.category, i.receivedBy].some((v) => (v || "").toLowerCase().includes(text))));
  }, [items, f, q]);
  const total = shown.reduce((s, i) => s + i.amount, 0);
  const narrowed = f.what !== ALL || f.receiver !== ALL || f.paidFor !== ALL || Boolean(q.trim());

  const download = () => {
    const header = ["Money in on", "Type", "Who / what", "Detail", "Category", "Received by", "Fee was for", "Amount"];
    const rows = shown.map((i) => [i.date, KIND_WORD[i.kind], i.title, i.detail, i.category, i.kind === "tournament" ? "" : i.receivedBy || NOT_RECORDED, i.kind === "fee" ? FEE_FOR[i.paidFor || "current"] : "", String(i.amount)]);
    const csv = [header, ...rows].map((r) => r.map((c) => `"${String(c).replace(/"/g, '""')}"`).join(",")).join("\n");
    const url = URL.createObjectURL(new Blob([csv], { type: "text/csv" }));
    const a = document.createElement("a");
    a.href = url;
    a.download = "money-in-payments.csv";
    a.click();
    URL.revokeObjectURL(url);
  };

  return (
    <Dialog open onClose={onClose} fullWidth maxWidth="sm" fullScreen={fullScreen} data-testid="items-dialog">
      <DialogTitle sx={{ pb: 0.5 }}>
        Payments recorded in the app
        <Typography variant="body2" color="text.secondary">{period} · member fees, bookings and tournament entries</Typography>
      </DialogTitle>
      <DialogContent>
        <Grid container spacing={1} sx={{ mt: 0, mb: 1 }}>
          <Grid item xs={12} sm={5}>
            <TextField select fullWidth size="small" label="Category" value={f.what} onChange={(e) => setF((v) => ({ ...v, what: e.target.value }))} inputProps={{ "aria-label": "Category" }}>
              <MenuItem value={ALL}>All payments</MenuItem>
              {categories.flatMap((g) =>
                g.names.length === 0
                  ? []
                  : [
                      ...(g.kind === "other" ? [] : [<MenuItem key={`kind:${g.kind}`} value={g.kind === "membership" ? "kind:fee" : "kind:booking"} sx={{ fontWeight: 700 }}>{g.kind === "membership" ? "All member fees" : "All bookings"}</MenuItem>]),
                      ...g.names.map((n) => <MenuItem key={n} value={`cat:${n}`} sx={{ pl: g.kind === "other" ? 2 : 4 }}>{n}</MenuItem>),
                    ]
              )}
            </TextField>
          </Grid>
          <Grid item xs={6} sm={3}>
            <TextField select fullWidth size="small" label="Received by" value={f.receiver} onChange={(e) => setF((v) => ({ ...v, receiver: e.target.value }))} inputProps={{ "aria-label": "Received by" }}>
              <MenuItem value={ALL}>Anyone</MenuItem>
              {receivers.map((n) => <MenuItem key={n} value={n}>{n}</MenuItem>)}
            </TextField>
          </Grid>
          <Grid item xs={6} sm={4}>
            <TextField select fullWidth size="small" label="Fee was for" value={f.paidFor} onChange={(e) => setF((v) => ({ ...v, paidFor: e.target.value as ItemFilter["paidFor"] }))} inputProps={{ "aria-label": "Fee was for" }}>
              <MenuItem value={ALL}>Any month</MenuItem>
              <MenuItem value="current">Its own month</MenuItem>
              <MenuItem value="earlier">Earlier month (late)</MenuItem>
              <MenuItem value="later">Later month (ahead)</MenuItem>
            </TextField>
          </Grid>
          <Grid item xs={12}>
            <TextField fullWidth size="small" placeholder="Search a name, ChampID or sport" value={q} onChange={(e) => setQ(e.target.value)} inputProps={{ "aria-label": "Search these payments" }} InputProps={{ startAdornment: <InputAdornment position="start"><Search fontSize="small" /></InputAdornment> }} />
          </Grid>
        </Grid>
        <Stack direction="row" justifyContent="space-between" alignItems="center" sx={{ mb: 1 }}>
          <Typography variant="body2" fontWeight={700} data-testid="items-total">
            {shown.length} payment{shown.length === 1 ? "" : "s"} · {rupees(total)}
          </Typography>
          {narrowed && <Button size="small" onClick={() => { setF(itemFilter()); setQ(""); }}>Show all</Button>}
        </Stack>
        {shown.length === 0 ? (
          <Typography color="text.secondary" textAlign="center" sx={{ py: 4 }}>No payment matches.</Typography>
        ) : (
          <Stack divider={<Divider flexItem />} spacing={1}>
            {shown.map((i) => {
              const where = recordedAt(i);
              return (
                <Box key={`${i.kind}-${i.id}`} data-testid="items-row">
                  <Stack direction="row" justifyContent="space-between" spacing={1}>
                    <Typography variant="body2" fontWeight={700} sx={{ minWidth: 0, overflowWrap: "anywhere" }}>{i.title}</Typography>
                    <Typography variant="body2" fontWeight={700} color="success.main" sx={{ whiteSpace: "nowrap" }}>{rupees(i.amount)}</Typography>
                  </Stack>
                  <Typography variant="caption" color="text.secondary" component="div">{i.detail}</Typography>
                  <Stack direction="row" alignItems="center" sx={{ flexWrap: "wrap", columnGap: 1, rowGap: 0.25 }}>
                    <Typography variant="caption" color="text.secondary">
                      {i.category} · money in on {shortDay(i.date)}{i.kind !== "tournament" && ` · received by ${i.receivedBy || NOT_RECORDED}`}
                    </Typography>
                    {i.kind === "fee" && i.paidFor === "earlier" && <Chip label="Paid late" size="small" color="warning" variant="outlined" sx={{ height: 18, fontSize: 11 }} />}
                    {i.kind === "fee" && i.paidFor === "later" && <Chip label="Paid ahead" size="small" variant="outlined" sx={{ height: 18, fontSize: 11 }} />}
                    <Link href={where.href} target="_blank" rel="noopener" underline="always" sx={{ fontSize: 12, fontWeight: 600, display: "inline-flex", alignItems: "center", gap: 0.25, ml: "auto" }} aria-label={`Open ${i.title} in ${where.label}`}>
                      {where.label} <OpenInNew sx={{ fontSize: 13 }} />
                    </Link>
                  </Stack>
                </Box>
              );
            })}
          </Stack>
        )}
      </DialogContent>
      <DialogActions sx={{ px: 3, pb: 2 }}>
        <Button onClick={download} disabled={shown.length === 0} startIcon={<Download />}>CSV</Button>
        <Box sx={{ flex: 1 }} />
        <Button variant="contained" onClick={onClose}>Close</Button>
      </DialogActions>
    </Dialog>
  );
}

// The payments behind "Not recorded": each one named, with a person to choose. Only fills in a
// missing name — a recorded one is changed on the fee board or in the booking editor.
function UnrecordedDialog({ items, people, fullScreen, onClose, onSaved }: {
  items: UnrecordedItem[];
  people: string[];
  fullScreen: boolean;
  onClose: () => void;
  onSaved: () => void;
}) {
  const [choice, setChoice] = useState<Record<string, string>>({});
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const chosen = items.filter((u) => choice[u.id]);
  const everyone = items.length > 0 && items.every((u) => choice[u.id] === choice[items[0].id]) ? choice[items[0].id] || "" : "";

  const save = async () => {
    setSaving(true);
    setError("");
    try {
      // one request per person chosen
      for (const person of Array.from(new Set(chosen.map((u) => choice[u.id])))) {
        const res = await fetch("/api/admin/expenses/receiver", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ receivedBy: person, items: chosen.filter((u) => choice[u.id] === person).map((u) => ({ kind: u.kind, id: u.id })) }),
        });
        const data = await res.json().catch(() => ({}));
        if (!res.ok || !data.success) throw new Error(data.error || "Could not save. Please try again.");
      }
      onSaved();
    } catch (e: any) {
      setError(e.message || "Could not save. Please try again.");
    } finally {
      setSaving(false);
    }
  };

  return (
    <Dialog open onClose={saving ? undefined : onClose} fullWidth maxWidth="sm" fullScreen={fullScreen} data-testid="unrecorded-dialog">
      <DialogTitle>Who received this money?</DialogTitle>
      <DialogContent>
        <Typography variant="body2" color="text.secondary" sx={{ mb: 1.5 }}>
          These were marked paid without saying who took the money, so they sit under “Not recorded”. Choose the person for each one.
        </Typography>
        {error && <Alert severity="error" sx={{ mb: 1.5 }} data-testid="unrecorded-error">{error}</Alert>}
        {items.length > 1 && (
          <TextField
            select
            fullWidth
            size="small"
            label="All of these were received by"
            value={everyone}
            onChange={(e) => setChoice(Object.fromEntries(items.map((u) => [u.id, e.target.value])))}
            inputProps={{ "aria-label": "All of these were received by" }}
            sx={{ mb: 1.5 }}
          >
            {people.map((p) => (
              <MenuItem key={p} value={p}>{p}</MenuItem>
            ))}
          </TextField>
        )}
        <Stack divider={<Divider flexItem />} spacing={1.25}>
          {items.map((u) => (
            <Stack key={u.id} direction={{ xs: "column", sm: "row" }} spacing={1} alignItems={{ sm: "center" }} data-testid="unrecorded-item">
              <Box sx={{ flex: 1, minWidth: 0 }}>
                <Typography variant="body2" fontWeight={700}>{u.title} · {rupees(u.amount)}</Typography>
                <Typography variant="caption" color="text.secondary" component="div">
                  {u.detail} · money in on {new Date(`${u.date}T00:00:00`).toLocaleDateString("en-IN", { day: "numeric", month: "short" })}
                </Typography>
              </Box>
              <TextField
                select
                size="small"
                label="Received by"
                value={choice[u.id] || ""}
                onChange={(e) => setChoice((c) => ({ ...c, [u.id]: e.target.value }))}
                inputProps={{ "aria-label": `Received by, ${u.title}` }}
                sx={{ minWidth: 150 }}
              >
                {people.map((p) => (
                  <MenuItem key={p} value={p}>{p}</MenuItem>
                ))}
              </TextField>
            </Stack>
          ))}
        </Stack>
      </DialogContent>
      <DialogActions sx={{ px: 3, pb: 2 }}>
        <Button onClick={onClose} disabled={saving}>Close</Button>
        <Button variant="contained" onClick={save} disabled={saving || chosen.length === 0}>
          {saving ? "Saving…" : chosen.length > 0 ? `Save ${chosen.length}` : "Save"}
        </Button>
      </DialogActions>
    </Dialog>
  );
}

// Money in against money spent on one scale, and what is left.
function InVsOut({ income, spent }: { income: number; spent: number }) {
  const max = Math.max(income, spent, 1);
  const net = income - spent;
  const rows = [
    { label: "Money in", value: income, color: "success.main" },
    { label: "Spent", value: spent, color: "primary.main" },
  ];
  return (
    <Paper variant="outlined" sx={{ p: { xs: 1.5, sm: 2 }, height: "100%" }} data-testid="in-vs-out">
      <Stack direction="row" justifyContent="space-between" alignItems="baseline" sx={{ mb: 1.5 }}>
        <Typography variant="subtitle2">Income vs expenses</Typography>
        <Typography variant="body2" fontWeight={700} color={net >= 0 ? "success.main" : "error.main"}>
          {net >= 0 ? "Saved" : "Short"} {rupees(Math.abs(net))}
        </Typography>
      </Stack>
      <Stack spacing={1.25}>
        {rows.map((r) => (
          <Box key={r.label}>
            <Stack direction="row" justifyContent="space-between" sx={{ mb: 0.5 }}>
              <Typography variant="body2">{r.label}</Typography>
              <Typography variant="body2" fontWeight={600}>{rupees(r.value)}</Typography>
            </Stack>
            <Box sx={{ height: 10, bgcolor: "action.hover", borderRadius: "0 4px 4px 0" }}>
              <Box sx={{ height: "100%", width: `${r.value ? Math.max((r.value / max) * 100, 2) : 0}%`, bgcolor: r.color, borderRadius: "0 4px 4px 0" }} />
            </Box>
          </Box>
        ))}
      </Stack>
      <Typography variant="caption" color="text.secondary" component="div" sx={{ mt: 1.25 }}>
        {income > 0 ? `${Math.round((spent / income) * 100)}% of the money in was spent` : spent > 0 ? "Nothing came in for these dates" : "Nothing yet"}
      </Typography>
    </Paper>
  );
}

// "YYYY-MM-DD" in the browser's (IST) calendar
const ymd = (d: Date) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
const addDays = (d: Date, n: number) => new Date(d.getFullYear(), d.getMonth(), d.getDate() + n);
const rangeLabel = (from: string, to: string) => {
  const f = (v: string) => new Date(`${v}T00:00:00`).toLocaleDateString("en-IN", { day: "numeric", month: "short", year: "numeric" });
  return from === to ? f(from) : `${f(from)} – ${f(to)}`;
};

export default function MoneyPage() {
  const theme = useTheme();
  const fullScreen = useMediaQuery(theme.breakpoints.down("sm"));
  const { settings } = useSiteSettings();
  const { data: session } = useSession();
  // "Received by" / "Paid by" starts on the signed-in person's own name on the list
  const me = defaultReceiver(session?.user?.name, settings.expenses.people);

  const [view, setView] = useState<"month" | "year" | "dates">("month");
  const [month, setMonth] = useState(thisMonth());
  const [year, setYear] = useState(Number(thisMonth().slice(0, 4)));
  // Any dates: from the 1st of this month to today until the owner picks others
  const [from, setFrom] = useState(`${thisMonth()}-01`);
  const [to, setTo] = useState(ymd(new Date()));
  const rangeOk = /^\d{4}-\d{2}-\d{2}$/.test(from) && /^\d{4}-\d{2}-\d{2}$/.test(to) && from <= to;

  // Allow deep links like /admin/expenses?month=2025-11
  useEffect(() => {
    const m = new URLSearchParams(window.location.search).get("month");
    if (m && /^\d{4}-(0[1-9]|1[0-2])$/.test(m)) setMonth(m);
  }, []);
  const [entries, setEntries] = useState<Entry[]>([]);
  const [summary, setSummary] = useState<Summary | null>(null);
  const [yearReport, setYearReport] = useState<YearReport | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [query, setQuery] = useState("");
  const [editing, setEditing] = useState<Partial<Entry> | null>(null);
  const [resolving, setResolving] = useState(false); // the "Who received it?" dialog
  // The fees, bookings and tournament entries behind a tapped figure
  const [behind, setBehind] = useState<ItemFilter | null>(null);
  const openBehind = (f: Partial<ItemFilter>) => setBehind(itemFilter(f));
  // The entries list: all, only money in or only expenses — or the entries behind one tally line
  const [show, setShow] = useState<"all" | EntryType>("all");
  const [pick, setPick] = useState<EntryPick | null>(null);
  const listRef = useRef<HTMLDivElement>(null);
  const showEntries = (p: EntryPick) => {
    setPick(p);
    setShow(p.type);
    setQuery("");
    requestAnimationFrame(() => listRef.current?.scrollIntoView({ behavior: "smooth", block: "start" }));
  };
  // A tally line belongs to the month or dates it was tapped in
  useEffect(() => {
    setPick(null);
  }, [month, view, from, to]);

  // Only the latest request may fill the page: when the month changes while a report is still
  // on its way (a link with ?month=, quick taps on the arrows), the older answer is dropped —
  // otherwise one month's figures could land under another month's name.
  const loadSeq = useRef(0);
  const load = useCallback(async () => {
    const seq = ++loadSeq.current;
    setLoading(true);
    setError("");
    try {
      if (view === "dates" && !rangeOk) throw new Error("Choose a start date on or before the end date");
      const res = await fetch(
        view === "year" ? `/api/admin/expenses?year=${year}` : view === "dates" ? `/api/admin/expenses?from=${from}&to=${to}` : `/api/admin/expenses?month=${month}`
      );
      const data = await res.json();
      if (seq !== loadSeq.current) return;
      if (!data.success) throw new Error(data.error);
      if (view === "year") {
        setYearReport(data);
      } else {
        setEntries([...data.expenses, ...data.incomeEntries].sort((a: Entry, b: Entry) => b.date.localeCompare(a.date)));
        setSummary(data.summary);
      }
    } catch (e: any) {
      if (seq === loadSeq.current) setError(e.message || "Failed to load");
    } finally {
      if (seq === loadSeq.current) setLoading(false);
    }
  }, [month, year, view, from, to, rangeOk]);

  useEffect(() => {
    load();
  }, [load]);

  const quickRange = (key: "today" | "yesterday" | "week" | "month" | "last30") => {
    const now = new Date();
    const today = ymd(now);
    if (key === "today") { setFrom(today); setTo(today); }
    if (key === "yesterday") { const y = ymd(addDays(now, -1)); setFrom(y); setTo(y); }
    // Monday to today
    if (key === "week") { setFrom(ymd(addDays(now, -((now.getDay() + 6) % 7)))); setTo(today); }
    if (key === "month") { setFrom(`${thisMonth()}-01`); setTo(today); }
    if (key === "last30") { setFrom(ymd(addDays(now, -29))); setTo(today); }
  };

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    return entries.filter((e) => {
      const type: EntryType = isIncome(e) ? "income" : "expense";
      if (show !== "all" && type !== show) return false;
      if (pick && (type !== pick.type || (pick.by === "category" ? categoryOf(e) : e.paidBy) !== pick.name)) return false;
      return !q || [e.description, e.category, e.paidBy].some((v) => (v || "").toLowerCase().includes(q));
    });
  }, [entries, query, show, pick]);
  const incomeCount = useMemo(() => entries.filter(isIncome).length, [entries]);
  const narrowed = show !== "all" || Boolean(pick) || Boolean(query.trim());
  const shownIn = filtered.reduce((s, e) => s + (isIncome(e) ? e.amount : 0), 0);
  const shownOut = filtered.reduce((s, e) => s + (isIncome(e) ? 0 : e.amount), 0);

  const byDay = useMemo(() => {
    const groups: { day: string; items: Entry[]; net: number }[] = [];
    for (const e of filtered) {
      const day = new Date(e.date).toDateString();
      let g = groups.find((x) => x.day === day);
      if (!g) {
        g = { day, items: [], net: 0 };
        groups.push(g);
      }
      g.items.push(e);
      g.net += isIncome(e) ? e.amount : -e.amount;
    }
    return groups;
  }, [filtered]);

  const exportCsv = () => {
    const header = ["Date", "Type", "Description", "Category", "Paid by / received by", "Method", "Amount"];
    // What the app counted by itself, one row per source (fees by programme, bookings by sport, tournaments)
    const auto = summary
      ? summary.income.sources.filter((s) => s.app > 0).map((s) => ["", "Money in", `${s.name} (recorded in the app)`, s.name, "", "", String(s.app)])
      : [];
    const rows = entries.map((e) => [
      new Date(e.date).toLocaleDateString("en-IN"),
      isIncome(e) ? "Money in" : "Expense",
      e.description,
      e.category,
      e.paidBy,
      e.paymentMethod === "gpay" ? "UPI" : "Cash",
      String(e.amount),
    ]);
    const csv = [header, ...auto, ...rows].map((r) => r.map((c) => `"${String(c).replace(/"/g, '""')}"`).join(",")).join("\n");
    const url = URL.createObjectURL(new Blob([csv], { type: "text/csv" }));
    const a = document.createElement("a");
    a.href = url;
    a.download = view === "dates" ? `money-${from}-to-${to}.csv` : `money-${month}.csv`;
    a.click();
    URL.revokeObjectURL(url);
  };

  // pt, not py: a responsive py would cancel the bottom room that keeps the last entry clear of the Add button
  return (
    <Container maxWidth="md" sx={{ pt: { xs: 2, md: 4 }, pb: "calc(96px + env(safe-area-inset-bottom, 0px))" }}>
      <Stack direction="row" alignItems="center" justifyContent="space-between" sx={{ mb: 2 }}>
        <Typography variant="h5" fontWeight={800}>Money</Typography>
        <Stack direction="row" spacing={1} alignItems="center">
          <ToggleButtonGroup size="small" exclusive value={view} onChange={(_, v) => v && setView(v)}>
            <ToggleButton value="month">Month</ToggleButton>
            <ToggleButton value="dates">Dates</ToggleButton>
            <ToggleButton value="year">Year</ToggleButton>
          </ToggleButtonGroup>
          {view !== "year" && (
            <Button size="small" startIcon={<Download />} onClick={exportCsv} disabled={entries.length === 0 && !summary?.income.total}>CSV</Button>
          )}
        </Stack>
      </Stack>

      {view === "dates" && (
        <Paper variant="outlined" sx={{ p: 1.5, mb: 2 }} data-testid="date-range">
          <Stack direction="row" spacing={1.5}>
            <TextField label="From" type="date" size="small" fullWidth value={from} onChange={(e) => setFrom(e.target.value)} InputLabelProps={{ shrink: true }} inputProps={{ max: to || undefined, "aria-label": "From" }} />
            <TextField label="To" type="date" size="small" fullWidth value={to} onChange={(e) => setTo(e.target.value)} InputLabelProps={{ shrink: true }} inputProps={{ min: from || undefined, "aria-label": "To" }} />
          </Stack>
          <Stack direction="row" sx={{ flexWrap: "wrap", gap: 0.75, mt: 1.25 }}>
            {([["today", "Today"], ["yesterday", "Yesterday"], ["week", "This week"], ["month", "This month"], ["last30", "Last 30 days"]] as const).map(([key, label]) => (
              <Chip key={key} size="small" variant="outlined" label={label} onClick={() => quickRange(key)} />
            ))}
          </Stack>
        </Paper>
      )}

      {view !== "dates" && (
      <Paper variant="outlined" sx={{ display: "flex", alignItems: "center", justifyContent: "space-between", px: 1, py: 0.5, mb: 2 }}>
        {view === "month" ? (
          <>
            <IconButton onClick={() => setMonth((m) => shiftMonth(m, -1))} aria-label="Previous month"><ChevronLeft /></IconButton>
            <Typography fontWeight={700}>{monthLabel(month)}</Typography>
            <IconButton onClick={() => setMonth((m) => shiftMonth(m, 1))} disabled={month >= thisMonth()} aria-label="Next month"><ChevronRight /></IconButton>
          </>
        ) : (
          <>
            <IconButton onClick={() => setYear((y) => y - 1)} aria-label="Previous year"><ChevronLeft /></IconButton>
            <Typography fontWeight={700}>{year}</Typography>
            <IconButton onClick={() => setYear((y) => y + 1)} disabled={year >= Number(thisMonth().slice(0, 4))} aria-label="Next year"><ChevronRight /></IconButton>
          </>
        )}
      </Paper>
      )}

      {error && <Alert severity="error" sx={{ mb: 2 }}>{error}</Alert>}

      {loading || (view === "year" ? !yearReport : !summary) ? (
        <Box sx={{ display: "flex", justifyContent: "center", py: 6 }}><CircularProgress /></Box>
      ) : view === "year" && yearReport ? (
        <YearTable
          report={yearReport}
          onPick={(m) => {
            setMonth(m);
            setView("month");
          }}
        />
      ) : summary ? (
        <>
          <Grid container spacing={1.5} sx={{ mb: 2 }}>
            <Grid item xs={6} sm={3}>
              <StatTile label="Money in" value={rupees(summary.income.total)} valueColor="success.main" sub={view === "dates" ? `${rupees(summary.income.fees)} fees · ${rupees(summary.income.bookings)} bookings` : vsLast(summary.income.total, summary.previousIncome)} />
            </Grid>
            <Grid item xs={6} sm={3}>
              <StatTile label="Spent" value={rupees(summary.total)} sub={view === "dates" ? `${entries.filter((e) => !isIncome(e)).length} expense entries` : vsLast(summary.total, summary.previousTotal)} />
            </Grid>
            <Grid item xs={6} sm={3}>
              <StatTile
                label={view === "dates" ? (summary.net >= 0 ? "Saved" : "Short") : summary.net >= 0 ? "Saved this month" : "Short this month"}
                value={rupees(Math.abs(summary.net))}
                valueColor={summary.net >= 0 ? "success.main" : "error.main"}
                sub="money in − spent"
              />
            </Grid>
            <Grid item xs={6} sm={3}>
              {view === "dates" ? (
                <StatTile label="Dates" value={`${Math.round((new Date(`${to}T00:00:00`).getTime() - new Date(`${from}T00:00:00`).getTime()) / 86400000) + 1} days`} sub={rangeLabel(from, to)} />
              ) : summary.reserve.tracked ? (
                <StatTile
                  label="Reserve cash"
                  value={rupees(summary.reserve.closing || 0)}
                  valueColor={(summary.reserve.closing || 0) >= 0 ? "text.primary" : "error.main"}
                  sub={`at month end · started at ${rupees(summary.reserve.opening || 0)}`}
                />
              ) : (
                <StatTile label="Reserve cash" value="–" sub={`tracked from ${monthLabel(summary.reserve.openingMonth, true)} ${summary.reserve.openingMonth.slice(0, 4)} (Settings)`} />
              )}
            </Grid>
          </Grid>

          {(summary.income.total > 0 || summary.total > 0) && (
          <Grid container spacing={1.5} sx={{ mb: 3 }}>
            <Grid item xs={12} sm={5}>
              <InVsOut income={summary.income.total} spent={summary.total} />
            </Grid>
            <Grid item xs={12} sm={7}>
              <IncomeReceivers
                rows={summary.income.byReceiver}
                tournaments={summary.income.tournaments}
                unrecorded={summary.income.unrecorded || []}
                onPick={(name) => showEntries({ type: "income", by: "person", name })}
                onResolve={() => setResolving(true)}
                onOpen={openBehind}
              />
            </Grid>
            {summary.income.fees > 0 && summary.income.feeTiming && (
              <Grid item xs={12}>
                <FeeTimingCard timing={summary.income.feeTiming} monthName={view === "month" ? monthLabel(month) : undefined} onOpen={openBehind} />
              </Grid>
            )}
            <Grid item xs={12}>
              <IncomeSources rows={summary.income.sources} total={summary.income.total} onPick={(name) => showEntries({ type: "income", by: "category", name })} onOpen={openBehind} />
            </Grid>
            <Grid item xs={12} sm={4}>
              <BreakdownBars title="Spent by category" rows={summary.byCategory} total={summary.total} onPick={(name) => showEntries({ type: "expense", by: "category", name })} />
            </Grid>
            <Grid item xs={12} sm={4}>
              <BreakdownBars title="Paid by" rows={summary.byPerson} total={summary.total} onPick={(name) => showEntries({ type: "expense", by: "person", name })} />
            </Grid>
            <Grid item xs={12} sm={4}>
              <BreakdownBars title="Cash vs UPI (spent)" rows={summary.byMethod} total={summary.total} />
            </Grid>
          </Grid>
          )}

          <Box ref={listRef} sx={{ scrollMarginTop: 80 }} data-testid="entries">
            <Stack direction="row" alignItems="center" justifyContent="space-between" sx={{ flexWrap: "wrap", gap: 1, mb: 0.5 }}>
              <Typography variant="subtitle1" fontWeight={800}>Entries</Typography>
              <ToggleButtonGroup
                size="small"
                exclusive
                value={show}
                aria-label="Which entries to show"
                onChange={(_, v) => {
                  if (!v) return;
                  setShow(v);
                  setPick(null);
                }}
              >
                <ToggleButton value="all">All ({entries.length})</ToggleButton>
                <ToggleButton value="income">Money in ({incomeCount})</ToggleButton>
                <ToggleButton value="expense">Expenses ({entries.length - incomeCount})</ToggleButton>
              </ToggleButtonGroup>
            </Stack>
            <Typography variant="caption" color="text.secondary" component="div" sx={{ mb: 1.5 }}>
              Tap an entry to change its amount, date, category or person, or to delete it.
            </Typography>
            {pick && (
              <Chip label={pickLabel(pick)} color="primary" variant="outlined" onDelete={() => setPick(null)} sx={{ mb: 1.5, maxWidth: "100%" }} data-testid="entries-pick" />
            )}
          </Box>

          <TextField
            fullWidth
            size="small"
            placeholder={view === "dates" ? "Search these dates" : "Search this month"}
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            InputProps={{ startAdornment: <InputAdornment position="start"><Search /></InputAdornment> }}
            sx={{ mb: narrowed ? 1 : 2 }}
          />
          {narrowed && filtered.length > 0 && (
            <Typography variant="caption" color="text.secondary" component="div" sx={{ mb: 1.5 }} data-testid="entries-shown">
              {filtered.length} {filtered.length === 1 ? "entry" : "entries"}
              {shownIn > 0 && ` · money in ${rupees(shownIn)}`}
              {shownOut > 0 && ` · spent ${rupees(shownOut)}`}
            </Typography>
          )}

          {byDay.length === 0 ? (
            <Typography color="text.secondary" textAlign="center" sx={{ py: 4 }}>
              {narrowed
                ? "No entries match."
                : `No entries ${view === "dates" ? "for these dates" : "this month"}. Fees, bookings and tournament entries are counted automatically.`}
            </Typography>
          ) : (
            <Stack spacing={2}>
              {byDay.map((g) => (
                <Paper key={g.day} variant="outlined">
                  <Stack direction="row" justifyContent="space-between" sx={{ px: 2, py: 1, bgcolor: "action.hover" }}>
                    <Typography variant="body2" fontWeight={700}>{dayLabel(g.items[0].date)}</Typography>
                    <Typography variant="body2" color={g.net >= 0 ? "success.main" : "text.secondary"}>{g.net > 0 ? "+" : ""}{rupees(g.net)}</Typography>
                  </Stack>
                  {g.items.map((e, i) => (
                    <React.Fragment key={e._id}>
                      {i > 0 && <Divider />}
                      <Stack
                        direction="row"
                        alignItems="center"
                        spacing={1}
                        onClick={() => setEditing(e)}
                        data-testid="entry-row"
                        sx={{ pl: 2, pr: 1, py: 1, cursor: "pointer", "&:hover": { bgcolor: "action.hover" } }}
                      >
                        <Box sx={{ flex: 1, minWidth: 0 }}>
                          <Typography noWrap>{e.description}</Typography>
                          <Typography variant="caption" color="text.secondary" noWrap component="div">
                            {isIncome(e) && <Chip label="Money in" size="small" color="success" variant="outlined" sx={{ mr: 0.75, height: 18, fontSize: 11 }} />}
                            {e.category} · {e.paidBy} · {e.paymentMethod === "gpay" ? "UPI" : "Cash"}
                          </Typography>
                        </Box>
                        <Typography fontWeight={700} color={isIncome(e) ? "success.main" : "text.primary"} sx={{ whiteSpace: "nowrap" }}>
                          {isIncome(e) ? "+" : "−"}{rupees(e.amount)}
                        </Typography>
                        {/* the tap bubbles to the row, which opens the entry */}
                        <IconButton size="small" color="primary" aria-label={`Edit ${e.description}`}>
                          <EditOutlined fontSize="small" />
                        </IconButton>
                      </Stack>
                    </React.Fragment>
                  ))}
                </Paper>
              ))}
            </Stack>
          )}
        </>
      ) : null}

      <Fab
        color="primary"
        variant="extended"
        onClick={() => setEditing({})}
        sx={{ position: "fixed", right: 16, bottom: "calc(16px + env(safe-area-inset-bottom, 0px))" }}
      >
        <Add sx={{ mr: 1 }} /> Add
      </Fab>

      {editing && (
        <EntryDialog
          entry={editing}
          people={settings.expenses.people}
          categories={settings.expenses.categories}
          incomeCategories={settings.expenses.incomeCategories}
          me={me}
          fullScreen={fullScreen}
          onClose={() => setEditing(null)}
          onSaved={() => {
            setEditing(null);
            load();
          }}
        />
      )}
      {behind && summary && (
        <ItemsDialog
          items={summary.income.items || []}
          start={behind}
          period={view === "dates" ? rangeLabel(from, to) : monthLabel(month)}
          fullScreen={fullScreen}
          onClose={() => setBehind(null)}
        />
      )}
      {resolving && summary && (
        <UnrecordedDialog
          items={summary.income.unrecorded || []}
          people={settings.expenses.people}
          fullScreen={fullScreen}
          onClose={() => setResolving(false)}
          onSaved={() => {
            setResolving(false);
            load();
          }}
        />
      )}
    </Container>
  );
}

function YearTable({ report, onPick }: { report: YearReport; onPick: (month: string) => void }) {
  const current = thisMonth();
  const cell = { px: { xs: 1, sm: 2 }, whiteSpace: "nowrap" as const };
  const num = { ...cell, textAlign: "right" as const, fontVariantNumeric: "tabular-nums" };
  return (
    <>
      <Grid container spacing={1.5} sx={{ mb: 2 }}>
        <Grid item xs={6} sm={3}><StatTile label={`Money in ${report.year}`} value={rupees(report.totals.income)} valueColor="success.main" sub={`Fees ${rupees(report.totals.fees)} · Courts ${rupees(report.totals.bookings)}`} /></Grid>
        <Grid item xs={6} sm={3}><StatTile label={`Spent ${report.year}`} value={rupees(report.totals.spent)} /></Grid>
        <Grid item xs={6} sm={3}><StatTile label={report.totals.net >= 0 ? "Saved" : "Short"} value={rupees(Math.abs(report.totals.net))} valueColor={report.totals.net >= 0 ? "success.main" : "error.main"} /></Grid>
        <Grid item xs={6} sm={3}>
          {report.months[11].reserve === null ? (
            <StatTile label="Reserve cash" value="–" sub={`tracked from ${monthLabel(report.openingMonth, true)} ${report.openingMonth.slice(0, 4)}`} />
          ) : (
            <StatTile label="Reserve cash at year end" value={rupees(report.months[11].reserve)} sub={report.openingMonth && report.openingMonth.slice(0, 4) === String(report.year) ? `opening balance ${rupees(report.opening)} from ${monthLabel(report.openingMonth, true)}` : `started the year at ${rupees(report.opening)}`} />
          )}
        </Grid>
      </Grid>
      <Paper variant="outlined" sx={{ overflowX: "auto" }}>
        <Table size="small">
          <TableHead>
            <TableRow>
              <TableCell sx={cell}>Month</TableCell>
              <TableCell sx={num}>In</TableCell>
              <TableCell sx={num}>Out</TableCell>
              <TableCell sx={num}>Net</TableCell>
              <TableCell sx={num}>Reserve</TableCell>
            </TableRow>
          </TableHead>
          <TableBody>
            {report.months.map((r) => {
              const future = r.month > current;
              return (
                <TableRow
                  key={r.month}
                  hover={!future}
                  onClick={future ? undefined : () => onPick(r.month)}
                  sx={{ cursor: future ? "default" : "pointer", opacity: future ? 0.45 : 1, bgcolor: r.month === current ? "action.hover" : undefined }}
                >
                  <TableCell sx={cell}>{monthLabel(r.month, true)}</TableCell>
                  <TableCell sx={{ ...num, color: r.income ? "success.main" : "text.secondary" }}>{r.income ? rupees(r.income) : "–"}</TableCell>
                  <TableCell sx={{ ...num, color: r.spent ? "text.primary" : "text.secondary" }}>{r.spent ? rupees(r.spent) : "–"}</TableCell>
                  <TableCell sx={{ ...num, fontWeight: 600, color: r.net > 0 ? "success.main" : r.net < 0 ? "error.main" : "text.secondary" }}>{r.income || r.spent ? rupees(r.net) : "–"}</TableCell>
                  <TableCell sx={{ ...num, color: (r.reserve ?? 0) < 0 ? "error.main" : "text.primary" }}>{future || r.reserve === null ? "" : rupees(r.reserve)}</TableCell>
                </TableRow>
              );
            })}
            <TableRow sx={{ "& td": { fontWeight: 800, borderTop: 2, borderColor: "divider" } }}>
              <TableCell sx={cell}>Total</TableCell>
              <TableCell sx={{ ...num, color: "success.main" }}>{rupees(report.totals.income)}</TableCell>
              <TableCell sx={num}>{rupees(report.totals.spent)}</TableCell>
              <TableCell sx={{ ...num, color: report.totals.net >= 0 ? "success.main" : "error.main" }}>{rupees(report.totals.net)}</TableCell>
              <TableCell sx={num} />
            </TableRow>
          </TableBody>
        </Table>
      </Paper>
      <Typography variant="caption" color="text.secondary" component="div" sx={{ mt: 1.5 }}>
        In = member fees + court bookings + tournament entries + money-in entries. Reserve = opening balance from Settings plus every month&apos;s net. Tap a month to see its entries.
      </Typography>
    </>
  );
}

function EntryDialog({
  entry,
  people,
  categories,
  incomeCategories,
  me,
  fullScreen,
  onClose,
  onSaved,
}: {
  entry: Partial<Entry>;
  people: string[];
  categories: string[];
  /** The owner's "other money" categories; membership and booking categories come from the app's own lists */
  incomeCategories: string[];
  /** The signed-in person's name on the people list */
  me: string;
  fullScreen: boolean;
  onClose: () => void;
  onSaved: () => void;
}) {
  const isNew = !entry._id;
  const [type, setType] = useState<EntryType>(entry.type === "income" ? "income" : "expense");
  const [amount, setAmount] = useState(entry.amount ? String(entry.amount) : "");
  const [description, setDescription] = useState(entry.description || "");
  // expense category
  const [category, setCategory] = useState(entry.type === "income" ? "" : entry.category || "");
  // money-in category: a membership fee (Preferred Sport × Champion Type, as on the registration
  // form), a booking (the /bookslot sports) or other money (Settings)
  const startCategory = entry.type === "income" ? LEGACY_INCOME_CATEGORIES[entry.category || ""] || entry.category || "" : "";
  const startMember = parseMemberCategory(startCategory);
  const startBooking = startMember ? null : parseBookingCategory(startCategory);
  const [kind, setKind] = useState<IncomeKind>(startCategory ? incomeKind(startCategory) : "booking");
  const [sport, setSport] = useState(startMember?.sport || "");
  const [champType, setChampType] = useState(startMember?.champType || "");
  const [bookingSport, setBookingSport] = useState(startBooking || "");
  const [other, setOther] = useState(startCategory && !startMember && !startBooking ? startCategory : "");
  const [paidBy, setPaidBy] = useState(entry.paidBy || me || people[0] || "");
  const [method, setMethod] = useState<"cash" | "gpay">(entry.paymentMethod || "cash");
  const [date, setDate] = useState((entry.date ? new Date(entry.date) : new Date()).toLocaleDateString("en-CA"));
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const income = type === "income";
  const incomeChosen =
    kind === "membership" ? (sport && champType ? memberCategory(sport, champType) : "") : kind === "booking" ? (bookingSport ? bookingCategory(bookingSport) : "") : other;
  const chosen = income ? incomeChosen : category || categories[0] || "";

  // Keep values from older entries selectable even if removed from Settings
  const categoryOptions = category && !categories.includes(category) ? [...categories, category] : categories;
  const otherOptions = other && !incomeCategories.includes(other) ? [...incomeCategories, other] : incomeCategories;
  const sportOptions = sport && !REGISTRATION_SPORTS.includes(sport) ? [...REGISTRATION_SPORTS, sport] : REGISTRATION_SPORTS;
  const bookingOptions = bookingSport && !BOOKING_SPORTS.includes(bookingSport) ? [...BOOKING_SPORTS, bookingSport] : BOOKING_SPORTS;
  const peopleOptions = paidBy && !people.includes(paidBy) ? [...people, paidBy] : people;

  const save = async () => {
    setSaving(true);
    setError("");
    try {
      const res = await fetch(isNew ? "/api/admin/expenses" : `/api/admin/expenses/${entry._id}`, {
        method: isNew ? "POST" : "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ type, amount: Number(amount), description, category: chosen, paidBy, paymentMethod: method, date }),
      });
      const data = await res.json();
      if (!data.success) throw new Error(data.error);
      onSaved();
    } catch (e: any) {
      setError(e.message || "Failed to save");
    } finally {
      setSaving(false);
    }
  };

  const remove = async () => {
    if (!window.confirm("Delete this entry?")) return;
    setSaving(true);
    const res = await fetch(`/api/admin/expenses/${entry._id}`, { method: "DELETE" });
    const data = await res.json();
    setSaving(false);
    if (data.success) onSaved();
    else setError(data.error || "Failed to delete");
  };

  const pickChip = (label: string, selected: boolean, onClick: () => void) => (
    <Chip key={label} label={label} color={selected ? (income ? "success" : "primary") : "default"} variant={selected ? "filled" : "outlined"} onClick={onClick} />
  );

  return (
    <Dialog open onClose={saving ? undefined : onClose} fullScreen={fullScreen} maxWidth="xs" fullWidth>
      <DialogTitle>{isNew ? (income ? "Add money in" : "Add expense") : income ? "Edit money in" : "Edit expense"}</DialogTitle>
      <DialogContent dividers>
        <Stack spacing={2.5}>
          <ToggleButtonGroup fullWidth exclusive color={income ? "success" : "primary"} value={type} onChange={(_, v) => v && setType(v)}>
            <ToggleButton value="expense">Expense</ToggleButton>
            <ToggleButton value="income">Money in</ToggleButton>
          </ToggleButtonGroup>
          <TextField
            autoFocus={isNew}
            label="Amount"
            value={amount}
            onChange={(e) => setAmount(e.target.value.replace(/[^\d.]/g, ""))}
            inputProps={{ inputMode: "decimal", style: { fontSize: 28, fontWeight: 700 } }}
            InputProps={{ startAdornment: <InputAdornment position="start">₹</InputAdornment> }}
          />
          <TextField
            label={income ? "Where from?" : "What for?"}
            value={description}
            onChange={(e) => setDescription(e.target.value)}
            inputProps={{ maxLength: 200 }}
            placeholder={income ? "e.g. Walk-in badminton cash, land sale advance, sponsor for Diwali cup" : "e.g. Shuttle box, EB bill, cement for new court"}
          />
          {income ? (
            <Box data-testid="income-category">
              <Typography variant="subtitle2" gutterBottom>Category</Typography>
              <ToggleButtonGroup fullWidth exclusive size="small" color="success" value={kind} onChange={(_, v) => v && setKind(v)} sx={{ mb: 1.5 }}>
                <ToggleButton value="membership">Membership fee</ToggleButton>
                <ToggleButton value="booking">Booking</ToggleButton>
                <ToggleButton value="other">Other</ToggleButton>
              </ToggleButtonGroup>
              {kind === "membership" && (
                <Stack direction="row" spacing={1.5}>
                  <TextField select fullWidth size="small" label="Sport" value={sport} onChange={(e) => setSport(e.target.value)} inputProps={{ "aria-label": "Sport" }}>
                    {sportOptions.map((sp) => (
                      <MenuItem key={sp} value={sp}>{sp}</MenuItem>
                    ))}
                  </TextField>
                  <TextField select fullWidth size="small" label="Champion type" value={champType} onChange={(e) => setChampType(e.target.value)} inputProps={{ "aria-label": "Champion type" }}>
                    {CHAMP_TYPES.map((t) => (
                      <MenuItem key={t} value={t}>{champTypeLabel(t)}</MenuItem>
                    ))}
                  </TextField>
                </Stack>
              )}
              {kind === "booking" && (
                <Stack direction="row" spacing={1} sx={{ flexWrap: "wrap", rowGap: 1 }}>
                  {bookingOptions.map((sp) => pickChip(sp, bookingSport === sp, () => setBookingSport(sp)))}
                </Stack>
              )}
              {kind === "other" && (
                <Stack direction="row" spacing={1} sx={{ flexWrap: "wrap", rowGap: 1 }}>
                  {otherOptions.map((c) => pickChip(c, other === c, () => setOther(c)))}
                </Stack>
              )}
              <Typography variant="caption" color={chosen ? "success.main" : "text.secondary"} component="div" sx={{ mt: 1, fontWeight: chosen ? 700 : 400 }} data-testid="chosen-category">
                {chosen ? `Saved as: ${chosen}` : kind === "membership" ? "Choose the sport and champion type, as on the registration form" : kind === "booking" ? "Choose what was booked, as on the booking page" : "Choose a category"}
              </Typography>
              <Typography variant="caption" color="text.secondary" component="div" sx={{ mt: 0.5 }} data-testid="counted-hint">
                {kind === "booking"
                  ? "A booking that is in the bookings list is counted by itself once it is marked Paid — typing it here as well counts it twice. Add here only play that has no booking (walk-in hourly play)."
                  : "Fees, bookings and tournament entries recorded in the app are counted by themselves — add here only money that isn't in the app (walk-in cash, a sponsor, reserve money…)."}
              </Typography>
            </Box>
          ) : (
            <Box>
              <Typography variant="subtitle2" gutterBottom>Category</Typography>
              <Stack direction="row" spacing={1} sx={{ flexWrap: "wrap", rowGap: 1 }}>
                {categoryOptions.map((c) => pickChip(c, chosen === c, () => setCategory(c)))}
              </Stack>
            </Box>
          )}
          <Box>
            <Typography variant="subtitle2" gutterBottom>{income ? "Received by" : "Paid by"}</Typography>
            <Stack direction="row" spacing={1} sx={{ flexWrap: "wrap", rowGap: 1 }}>
              {peopleOptions.map((p) => (
                <Chip key={p} label={p} color={paidBy === p ? "primary" : "default"} variant={paidBy === p ? "filled" : "outlined"} onClick={() => setPaidBy(p)} />
              ))}
            </Stack>
          </Box>
          <ToggleButtonGroup fullWidth exclusive value={method} onChange={(_, v) => v && setMethod(v)}>
            <ToggleButton value="cash">Cash</ToggleButton>
            <ToggleButton value="gpay">UPI / bank</ToggleButton>
          </ToggleButtonGroup>
          <TextField label="Date" type="date" value={date} onChange={(e) => setDate(e.target.value)} InputLabelProps={{ shrink: true }} />
          {error && <Alert severity="error">{error}</Alert>}
        </Stack>
      </DialogContent>
      <DialogActions sx={{ px: 3, py: 2 }}>
        {!isNew && (
          <Button color="error" startIcon={<DeleteOutline />} onClick={remove} disabled={saving}>
            Delete
          </Button>
        )}
        <Box sx={{ flex: 1 }} />
        <Button onClick={onClose} disabled={saving}>Cancel</Button>
        <Button variant="contained" color={income ? "success" : "primary"} size="large" onClick={save} disabled={saving || !(Number(amount) > 0) || !description.trim() || !chosen}>
          {saving ? <CircularProgress size={22} color="inherit" /> : "Save"}
        </Button>
      </DialogActions>
    </Dialog>
  );
}
