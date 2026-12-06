'use client';

// Staff attendance: a per-day register (door-QR check-ins merged with the coach's marks, with
// a name search), the live picture for a day, and the month board — days, streaks, full
// attendance — the kids compete on.
import { useCallback, useEffect, useMemo, useState } from 'react';
import { useSession } from 'next-auth/react';
import { useRouter } from 'next/navigation';
import {
  Alert,
  Box,
  Button,
  Card,
  Checkbox,
  Chip,
  CircularProgress,
  Container,
  Dialog,
  DialogActions,
  DialogContent,
  DialogTitle,
  FormControl,
  Grid,
  IconButton,
  InputAdornment,
  InputLabel,
  MenuItem,
  Paper,
  Select,
  Stack,
  Tab,
  Table,
  TableBody,
  TableCell,
  TableContainer,
  TableHead,
  TableRow,
  Tabs,
  TextField,
  Tooltip,
  Typography,
} from '@mui/material';
import { ChevronLeft, ChevronRight, Download, History, QrCode2, Refresh, SaveOutlined, Search, Warning, WhatsApp } from '@mui/icons-material';
import { isStaff } from '@/app/lib/roles';
import { fmtMinutes, isMonth, istToday, monthLabel, monthOf, nextMonth, prevMonth, shortDate } from '@/app/lib/attendance';
import type { DayStats, SessionOut } from '@/app/lib/attendance.server';
import type { MonthBoard } from '@/app/lib/attendance';

interface Student {
  _id: string;
  champId: string;
  name: string;
  email: string;
  category?: string;
  sport: string;
  timeSlot: string;
  isPresent: boolean;
  source: 'qr' | 'register' | null;
  checkIn: { loginTime: string; logoutTime: string | null; status: 'active' | 'completed'; sessions: number } | null;
  notes: string;
  member: boolean;
}

const CATEGORIES = [
  { value: 'kids', label: 'Kids' },
  { value: 'adult', label: 'Adult' },
  { value: 'veteran', label: 'Veteran' },
  { value: 'ladies', label: 'Ladies' },
];
const categoryLabel = (v?: string) => CATEGORIES.find((c) => c.value === v)?.label || '';

const fmtTime = (iso: string) => new Date(iso).toLocaleTimeString('en-IN', { hour: 'numeric', minute: '2-digit', timeZone: 'Asia/Kolkata' });

function Tile({ label, value, sub, tone }: { label: string; value: string | number; sub?: string; tone?: 'success' | 'warning' | 'info' | 'error' }) {
  return (
    <Card variant="outlined" sx={{ p: 1.25, height: '100%' }}>
      <Typography variant="caption" color="text.secondary">{label}</Typography>
      <Typography sx={{ fontWeight: 800, fontSize: '1.4rem', lineHeight: 1.2, color: tone ? `${tone}.main` : 'text.primary' }}>{value}</Typography>
      {sub && <Typography variant="caption" color="text.secondary" display="block">{sub}</Typography>}
    </Card>
  );
}

export default function AdminAttendancePage() {
  const { data: session, status } = useSession();
  const router = useRouter();
  const [tab, setTab] = useState(0);
  const [date, setDate] = useState(istToday());
  const [message, setMessage] = useState('');
  const [messageType, setMessageType] = useState<'success' | 'error' | 'info'>('info');

  useEffect(() => {
    if (status === 'loading') return;
    if (!session) router.push('/auth/login?callbackUrl=/admin/attendance');
    else if (!isStaff(session.user?.role)) router.push('/');
  }, [session, status, router]);

  // ---------- day register ----------
  const [q, setQ] = useState('');
  const [category, setCategory] = useState('');
  const [sport, setSport] = useState('');
  const [timeSlot, setTimeSlot] = useState('');
  const [students, setStudents] = useState<Student[]>([]);
  const [filters, setFilters] = useState<{ sports: string[]; timeSlots: string[] }>({ sports: [], timeSlots: [] });
  const [loading, setLoading] = useState(false);
  const [saving, setSaving] = useState(false);

  const fetchStudents = useCallback(async () => {
    setLoading(true);
    try {
      const params = new URLSearchParams({ date, ...(category && { category }), ...(sport && { sport }), ...(timeSlot && { timeSlot }) });
      const res = await fetch(`/api/attendance/record?${params}`);
      const data = await res.json();
      if (data.success) {
        setStudents(data.students || []);
        setFilters(data.filters || { sports: [], timeSlots: [] });
      } else {
        setMessage(data.error || 'Failed to load members');
        setMessageType('error');
      }
    } catch {
      setMessage('Error loading members');
      setMessageType('error');
    } finally {
      setLoading(false);
    }
  }, [date, category, sport, timeSlot]);

  useEffect(() => {
    if (tab === 0 && status === 'authenticated') fetchStudents();
  }, [tab, status, fetchStudents]);

  const visible = useMemo(() => {
    const needle = q.trim().toLowerCase();
    if (!needle) return students;
    return students.filter((s) => s.name.toLowerCase().includes(needle) || s.champId.toLowerCase().includes(needle));
  }, [students, q]);
  const summary = useMemo(() => ({
    total: students.length,
    present: students.filter((s) => s.isPresent).length,
    qr: students.filter((s) => s.source === 'qr').length,
    onGround: students.filter((s) => s.checkIn?.status === 'active').length,
  }), [students]);

  const setPresent = (champId: string, isPresent: boolean) => setStudents((list) => list.map((s) => (s.champId === champId ? { ...s, isPresent } : s)));
  const setNotes = (champId: string, notes: string) => setStudents((list) => list.map((s) => (s.champId === champId ? { ...s, notes } : s)));
  const markVisible = (isPresent: boolean) => {
    const ids = new Set(visible.map((s) => s.champId));
    setStudents((list) => list.map((s) => (ids.has(s.champId) ? { ...s, isPresent: s.source === 'qr' ? true : isPresent } : s)));
  };

  const saveAttendance = async () => {
    setSaving(true);
    try {
      const res = await fetch('/api/attendance/record', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          date,
          attendanceRecords: students.map((s) => ({ champId: s.champId, studentName: s.name, studentEmail: s.email, sport: s.sport, timeSlot: s.timeSlot, isPresent: s.isPresent, notes: s.notes })),
        }),
      });
      const data = await res.json();
      if (data.success) {
        setMessage(`Saved: ${summary.present} present of ${students.length} on ${shortDate(date)}`);
        setMessageType('success');
        fetchStudents();
      } else {
        setMessage(data.error || 'Failed to save attendance');
        setMessageType('error');
      }
    } catch {
      setMessage('Error saving attendance');
      setMessageType('error');
    } finally {
      setSaving(false);
    }
  };

  // ---------- live & stats ----------
  const [stats, setStats] = useState<DayStats | null>(null);
  const [statsLoading, setStatsLoading] = useState(false);
  const [autoRefresh, setAutoRefresh] = useState(true);
  const [history, setHistory] = useState<{ champId: string; name: string; rows: (SessionOut & { date: string })[] } | null>(null);

  const fetchStats = useCallback(async () => {
    setStatsLoading(true);
    try {
      const res = await fetch(`/api/attendance/stats?date=${date}`);
      const data = await res.json();
      if (data.success) setStats(data.data);
      else { setMessage(data.message || 'Could not load the stats'); setMessageType('error'); }
    } catch {
      setMessage('Could not load the stats');
      setMessageType('error');
    } finally {
      setStatsLoading(false);
    }
  }, [date]);

  useEffect(() => {
    if (tab !== 1 || status !== 'authenticated') return;
    fetchStats();
    if (!autoRefresh || date !== istToday()) return;
    const t = setInterval(fetchStats, 30000);
    return () => clearInterval(t);
  }, [tab, status, fetchStats, autoRefresh, date]);

  const openHistory = async (champId: string, name: string) => {
    try {
      const res = await fetch(`/api/attendance?champId=${encodeURIComponent(champId)}&limit=40`);
      const data = await res.json();
      if (data.success) setHistory({ champId, name, rows: data.data });
    } catch {
      /* ignore */
    }
  };

  const handleAutoLogout = async () => {
    try {
      const res = await fetch('/api/attendance/auto-logout', { method: 'POST' });
      const data = await res.json();
      setMessage(data.success ? `Closed ${data.data?.autoLoggedOut || 0} session(s) open for more than 2 hours` : 'Auto logout failed');
      setMessageType(data.success ? 'info' : 'error');
      fetchStats();
    } catch {
      setMessage('Auto logout failed');
      setMessageType('error');
    }
  };

  const exportCsv = () => {
    if (!stats) return;
    const rows = [['Name', 'ChampID', 'In', 'Out', 'Minutes', 'Status', 'Date'], ...stats.sessions.map((s) => [s.name, s.champId, fmtTime(s.loginTime), s.logoutTime ? fmtTime(s.logoutTime) : '', String(s.minutes), s.status, stats.date])];
    const blob = new Blob([rows.map((r) => r.map((c) => `"${String(c).replace(/"/g, '""')}"`).join(',')).join('\n')], { type: 'text/csv' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `attendance_${stats.date}.csv`;
    a.click();
    URL.revokeObjectURL(url);
  };

  // ---------- champs ----------
  const [month, setMonth] = useState(monthOf(istToday()));
  const [board, setBoard] = useState<MonthBoard | null>(null);
  const [boardLoading, setBoardLoading] = useState(false);

  useEffect(() => {
    if (tab !== 2 || status !== 'authenticated' || !isMonth(month)) return;
    setBoardLoading(true);
    fetch(`/api/attendance/board?month=${month}`)
      .then((r) => r.json())
      .then((d) => (d.success ? setBoard(d.board) : setMessage(d.error || 'Could not load the board')))
      .catch(() => setMessage('Could not load the board'))
      .finally(() => setBoardLoading(false));
  }, [tab, status, month]);

  const shareBoard = () => {
    if (!board) return;
    const top = board.rows.slice(0, 5).map((r, i) => `${['🥇', '🥈', '🥉', '4.', '5.'][i]} ${r.name} – ${r.days} day${r.days === 1 ? '' : 's'}${r.streak > 1 ? ` (${r.streak} in a row 🔥)` : ''}`);
    const full = board.rows.filter((r) => r.full).map((r) => r.name);
    const text = [`🏆 Sathiyan Sports attendance champs – ${board.label}`, '', ...top, ...(full.length ? ['', `✅ Full attendance: ${full.join(', ')}`] : []), '', 'Keep coming and your name goes up here!'].join('\n');
    window.open(`https://wa.me/?text=${encodeURIComponent(text)}`, '_blank');
  };

  if (status !== 'authenticated' || !isStaff(session?.user?.role)) {
    return <Box sx={{ display: 'flex', justifyContent: 'center', alignItems: 'center', minHeight: 400 }}><CircularProgress /></Box>;
  }

  const isToday = date === istToday();
  const weekMax = Math.max(1, ...(stats?.week.map((w) => w.people) || [1]));

  return (
    <Container maxWidth="lg" sx={{ py: { xs: 2, md: 3 } }}>
      <Stack direction="row" alignItems="flex-start" justifyContent="space-between" sx={{ mb: 1.5 }}>
        <Box>
          <Typography variant="h5" fontWeight={800}>Attendance</Typography>
          <Typography variant="body2" color="text.secondary">Door-QR check-ins and the coach&apos;s register, one list per day</Typography>
        </Box>
        <Button size="small" variant="outlined" startIcon={<QrCode2 />} onClick={() => router.push('/admin/universal-qr')} sx={{ flexShrink: 0 }}>Door QR</Button>
      </Stack>

      {message && <Alert severity={messageType} sx={{ mb: 2 }} onClose={() => setMessage('')}>{message}</Alert>}

      <Paper variant="outlined" sx={{ mb: 2 }}>
        <Tabs value={tab} onChange={(_, v) => setTab(v)} variant="fullWidth">
          <Tab label="Day register" />
          <Tab label="Live & stats" />
          <Tab label="Champs" />
        </Tabs>
      </Paper>

      {tab === 0 && (
        <Box>
          <Grid container spacing={1} sx={{ mb: 1.5 }}>
            <Grid item xs={6} sm={3}><TextField fullWidth label="Date" type="date" value={date} onChange={(e) => e.target.value && setDate(e.target.value)} size="small" InputLabelProps={{ shrink: true }} /></Grid>
            <Grid item xs={6} sm={3}>
              <TextField fullWidth size="small" label="Search name or ChampID" value={q} onChange={(e) => setQ(e.target.value)} InputProps={{ startAdornment: <InputAdornment position="start"><Search fontSize="small" /></InputAdornment> }} />
            </Grid>
            <Grid item xs={4} sm={2}>
              <FormControl fullWidth size="small"><InputLabel>Category</InputLabel>
                <Select value={category} onChange={(e) => setCategory(e.target.value)} label="Category"><MenuItem value="">All</MenuItem>{CATEGORIES.map((c) => <MenuItem key={c.value} value={c.value}>{c.label}</MenuItem>)}</Select>
              </FormControl>
            </Grid>
            <Grid item xs={4} sm={2}>
              <FormControl fullWidth size="small"><InputLabel>Sport</InputLabel>
                <Select value={sport} onChange={(e) => setSport(e.target.value)} label="Sport"><MenuItem value="">All</MenuItem>{filters.sports.map((s) => <MenuItem key={s} value={s}>{s}</MenuItem>)}</Select>
              </FormControl>
            </Grid>
            <Grid item xs={4} sm={2}>
              <FormControl fullWidth size="small"><InputLabel>Usual batch</InputLabel>
                <Select value={timeSlot} onChange={(e) => setTimeSlot(e.target.value)} label="Usual batch"><MenuItem value="">Any time</MenuItem>{filters.timeSlots.map((t) => <MenuItem key={t} value={t}>{t}</MenuItem>)}</Select>
              </FormControl>
            </Grid>
          </Grid>

          <Grid container spacing={1} sx={{ mb: 1.5 }}>
            <Grid item xs={3}><Tile label="Members" value={summary.total} /></Grid>
            <Grid item xs={3}><Tile label="Present" value={summary.present} tone="success" /></Grid>
            <Grid item xs={3}><Tile label="Via QR" value={summary.qr} sub={summary.onGround ? `${summary.onGround} on ground` : undefined} tone="info" /></Grid>
            <Grid item xs={3}><Tile label="Absent" value={summary.total - summary.present} tone={summary.total - summary.present > 0 ? 'error' : undefined} /></Grid>
          </Grid>

          <Paper variant="outlined" sx={{ overflowX: 'auto' }}>
            {loading ? (
              <Box sx={{ p: 3, textAlign: 'center' }}><CircularProgress size={24} /></Box>
            ) : visible.length === 0 ? (
              <Typography variant="body2" color="text.secondary" sx={{ p: 2 }}>{students.length === 0 ? 'No members for this date and filters.' : 'Nobody matches that search.'}</Typography>
            ) : (
              <Table size="small">
                <TableHead>
                  <TableRow>
                    <TableCell padding="checkbox"><Checkbox size="small" checked={visible.length > 0 && visible.every((s) => s.isPresent)} indeterminate={visible.some((s) => s.isPresent) && !visible.every((s) => s.isPresent)} onChange={(e) => markVisible(e.target.checked)} /></TableCell>
                    <TableCell>Member</TableCell>
                    <TableCell>Check-in</TableCell>
                    <TableCell>Notes</TableCell>
                  </TableRow>
                </TableHead>
                <TableBody>
                  {visible.map((s) => (
                    <TableRow key={s.champId} sx={{ bgcolor: s.isPresent ? 'rgba(76,175,80,0.06)' : undefined }}>
                      <TableCell padding="checkbox"><Checkbox size="small" checked={s.isPresent} disabled={s.source === 'qr'} onChange={(e) => setPresent(s.champId, e.target.checked)} /></TableCell>
                      <TableCell>
                        <Typography variant="body2" fontWeight={700}>{s.name}{!s.member && <Chip size="small" label="not on the list" sx={{ ml: 0.75 }} />}</Typography>
                        <Typography variant="caption" color="text.secondary">{[s.champId, categoryLabel(s.category), s.sport, s.timeSlot].filter(Boolean).join(' · ')}</Typography>
                      </TableCell>
                      <TableCell sx={{ whiteSpace: 'nowrap' }}>
                        {s.checkIn ? (
                          <Stack direction="row" spacing={0.75} alignItems="center">
                            <Typography variant="body2">{fmtTime(s.checkIn.loginTime)}{s.checkIn.logoutTime ? ` – ${fmtTime(s.checkIn.logoutTime)}` : ''}</Typography>
                            {s.checkIn.status === 'active' ? <Chip size="small" color="success" label="on ground" /> : <Chip size="small" variant="outlined" label="QR" />}
                          </Stack>
                        ) : s.source === 'register' ? (
                          <Chip size="small" variant="outlined" label="marked by coach" />
                        ) : s.isPresent ? (
                          <Typography variant="caption" color="text.secondary">marking…</Typography>
                        ) : (
                          <Typography variant="caption" color="text.secondary">—</Typography>
                        )}
                      </TableCell>
                      <TableCell><TextField size="small" variant="standard" value={s.notes} onChange={(e) => setNotes(s.champId, e.target.value)} placeholder="Note" inputProps={{ maxLength: 300 }} sx={{ minWidth: 120 }} /></TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            )}
          </Paper>
          <Stack direction="row" spacing={1} justifyContent="flex-end" sx={{ mt: 1.5 }} flexWrap="wrap" useFlexGap>
            <Button variant="outlined" size="small" onClick={() => markVisible(false)} disabled={students.length === 0}>Clear</Button>
            <Button variant="outlined" size="small" color="success" onClick={() => markVisible(true)} disabled={students.length === 0}>Mark all present</Button>
            <Button variant="contained" color="success" onClick={saveAttendance} disabled={saving || students.length === 0} startIcon={<SaveOutlined />}>{saving ? 'Saving…' : 'Save register'}</Button>
          </Stack>
          <Typography variant="caption" color="text.secondary" display="block" sx={{ mt: 1 }}>
            A door-QR check-in at any time of day marks the member present (the batch filter is only their usual time). Tick the rest and save.
          </Typography>
        </Box>
      )}

      {tab === 1 && (
        <Box>
          <Stack direction={{ xs: 'column', sm: 'row' }} spacing={1} sx={{ mb: 1.5 }} alignItems={{ sm: 'center' }}>
            <TextField label="Date" type="date" value={date} onChange={(e) => e.target.value && setDate(e.target.value)} size="small" InputLabelProps={{ shrink: true }} sx={{ minWidth: 160 }} />
            <Stack direction="row" spacing={1} flexWrap="wrap" useFlexGap>
              <Button size="small" variant="contained" startIcon={<Refresh />} onClick={fetchStats} disabled={statsLoading}>Refresh</Button>
              <Button size="small" variant={autoRefresh ? 'contained' : 'outlined'} color="inherit" onClick={() => setAutoRefresh((v) => !v)}>Auto {autoRefresh ? 'on' : 'off'}</Button>
              <Button size="small" variant="outlined" startIcon={<Download />} onClick={exportCsv} disabled={!stats}>CSV</Button>
              {isToday && <Button size="small" variant="outlined" color="warning" startIcon={<Warning />} onClick={handleAutoLogout}>Auto logout</Button>}
            </Stack>
          </Stack>

          {!stats ? (
            <Box sx={{ p: 3, textAlign: 'center' }}><CircularProgress size={24} /></Box>
          ) : (
            <>
              <Grid container spacing={1} sx={{ mb: 1.5 }}>
                <Grid item xs={6} sm={3}><Tile label={isToday ? 'Checked in today' : 'Checked in'} value={stats.summary.checkedIn} sub={stats.summary.registerOnly ? `${stats.summary.registerOnly} by register only` : 'people, each once'} tone="success" /></Grid>
                <Grid item xs={6} sm={3}><Tile label="On the ground now" value={isToday ? stats.summary.onGround : '–'} sub={isToday ? 'checked in within 2 hours' : 'only for today'} tone="info" /></Grid>
                <Grid item xs={6} sm={3}><Tile label="Sessions" value={stats.summary.sessions} sub="QR scans" /></Grid>
                <Grid item xs={6} sm={3}><Tile label="Avg time" value={fmtMinutes(stats.summary.avgMinutes)} sub={`${fmtMinutes(stats.summary.totalMinutes)} in total`} /></Grid>
              </Grid>

              <Card variant="outlined" sx={{ p: 1.5, mb: 1.5 }}>
                <Typography variant="caption" color="text.secondary">People per day, last 7 days</Typography>
                <Stack direction="row" spacing={1} alignItems="flex-end" sx={{ mt: 1, height: 90 }}>
                  {stats.week.map((w) => (
                    <Box key={w.date} sx={{ flex: 1, textAlign: 'center' }}>
                      <Typography variant="caption" fontWeight={700} display="block">{w.people || ''}</Typography>
                      <Box sx={{ height: `${Math.max(4, (w.people / weekMax) * 56)}px`, bgcolor: w.date === stats.date ? 'primary.main' : 'primary.light', borderRadius: 1, mx: 'auto', width: '70%' }} />
                      <Typography variant="caption" color="text.secondary" display="block">{shortDate(w.date)}</Typography>
                    </Box>
                  ))}
                </Stack>
              </Card>

              <Paper variant="outlined" sx={{ overflowX: 'auto' }}>
                <Stack direction="row" justifyContent="space-between" alignItems="center" sx={{ px: 2, pt: 1.5 }}>
                  <Typography variant="subtitle1" fontWeight={700}>Check-ins ({stats.sessions.length})</Typography>
                  {statsLoading && <CircularProgress size={18} />}
                </Stack>
                {stats.sessions.length === 0 ? (
                  <Typography variant="body2" color="text.secondary" sx={{ p: 2 }}>No QR check-ins on this day.</Typography>
                ) : (
                  <Table size="small">
                    <TableHead><TableRow><TableCell>Member</TableCell><TableCell>In</TableCell><TableCell>Out</TableCell><TableCell align="right">Time</TableCell><TableCell /></TableRow></TableHead>
                    <TableBody>
                      {stats.sessions.map((s) => (
                        <TableRow key={s.id}>
                          <TableCell>
                            <Typography variant="body2" fontWeight={700}>{s.name}</Typography>
                            <Typography variant="caption" color="text.secondary">{[s.champId, s.sport].filter(Boolean).join(' · ')}</Typography>
                          </TableCell>
                          <TableCell sx={{ whiteSpace: 'nowrap' }}>{fmtTime(s.loginTime)}</TableCell>
                          <TableCell sx={{ whiteSpace: 'nowrap' }}>
                            {s.logoutTime ? <>{fmtTime(s.logoutTime)}{s.isAutoLogout && <Chip label="auto" size="small" sx={{ ml: 0.5 }} />}</> : <Chip label="on ground" color="success" size="small" />}
                          </TableCell>
                          <TableCell align="right">{fmtMinutes(s.minutes)}</TableCell>
                          <TableCell padding="none"><Tooltip title="History"><IconButton size="small" onClick={() => openHistory(s.champId, s.name)}><History fontSize="small" /></IconButton></Tooltip></TableCell>
                        </TableRow>
                      ))}
                    </TableBody>
                  </Table>
                )}
                {stats.registerOnly.length > 0 && (
                  <Typography variant="caption" color="text.secondary" sx={{ p: 2, display: 'block' }}>
                    Marked present in the register without a scan: {stats.registerOnly.map((r) => r.name).join(', ')}
                  </Typography>
                )}
              </Paper>
            </>
          )}

          <Dialog open={Boolean(history)} onClose={() => setHistory(null)} maxWidth="sm" fullWidth>
            <DialogTitle>{history?.name} · {history?.champId}</DialogTitle>
            <DialogContent>
              <Table size="small">
                <TableHead><TableRow><TableCell>Date</TableCell><TableCell>In</TableCell><TableCell>Out</TableCell><TableCell align="right">Time</TableCell></TableRow></TableHead>
                <TableBody>
                  {(history?.rows || []).map((r) => (
                    <TableRow key={r.id}>
                      <TableCell>{shortDate(r.date)}</TableCell>
                      <TableCell>{fmtTime(r.loginTime)}</TableCell>
                      <TableCell>{r.logoutTime ? fmtTime(r.logoutTime) : <Chip label="open" size="small" color="success" />}</TableCell>
                      <TableCell align="right">{fmtMinutes(r.minutes)}</TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            </DialogContent>
            <DialogActions><Button onClick={() => setHistory(null)}>Close</Button></DialogActions>
          </Dialog>
        </Box>
      )}

      {tab === 2 && (
        <Box>
          <Stack direction="row" alignItems="center" spacing={0.5} sx={{ mb: 1.5 }}>
            <IconButton size="small" onClick={() => setMonth(prevMonth(month))} aria-label="Previous month"><ChevronLeft /></IconButton>
            <Typography fontWeight={700} sx={{ flex: 1, textAlign: 'center' }}>{monthLabel(month)}</Typography>
            <IconButton size="small" onClick={() => setMonth(nextMonth(month))} disabled={nextMonth(month) > monthOf(istToday())} aria-label="Next month"><ChevronRight /></IconButton>
            <Button size="small" variant="outlined" color="success" startIcon={<WhatsApp />} onClick={shareBoard} disabled={!board || board.rows.length === 0}>Share</Button>
          </Stack>

          {boardLoading && !board ? (
            <Box sx={{ p: 3, textAlign: 'center' }}><CircularProgress size={24} /></Box>
          ) : board ? (
            <>
              <Grid container spacing={1} sx={{ mb: 1.5 }}>
                <Grid item xs={4}><Tile label="Club days" value={board.clubDays} sub={board.through === board.to ? 'in the month' : `so far (to ${shortDate(board.through)})`} /></Grid>
                <Grid item xs={4}><Tile label="Full attendance" value={board.rows.filter((r) => r.full).length} sub="never missed a day" tone="success" /></Grid>
                <Grid item xs={4}><Tile label="Longest streak" value={board.rows.length ? `${Math.max(...board.rows.map((r) => r.streak))} days` : '–'} sub={board.rows.length ? [...board.rows].sort((a, b) => b.streak - a.streak)[0].name.split(' ')[0] : undefined} tone="warning" /></Grid>
              </Grid>
              <Paper variant="outlined" sx={{ overflowX: 'auto' }}>
                {board.rows.length === 0 ? (
                  <Typography variant="body2" color="text.secondary" sx={{ p: 2 }}>No attendance recorded this month yet.</Typography>
                ) : (
                  <Table size="small">
                    <TableHead><TableRow><TableCell>#</TableCell><TableCell>Member</TableCell><TableCell align="right">Days</TableCell><TableCell align="right">Missed</TableCell><TableCell align="right">Streak</TableCell><TableCell align="right">Best</TableCell><TableCell /></TableRow></TableHead>
                    <TableBody>
                      {board.rows.map((r, i) => {
                        const streakRank = board.rows.filter((x) => x.streak > r.streak).length;
                        return (
                          <TableRow key={r.champId} hover sx={{ bgcolor: r.rank <= 3 ? 'rgba(255,196,0,0.08)' : undefined }}>
                            <TableCell sx={{ fontWeight: 800, fontSize: r.rank <= 3 ? '1.1rem' : undefined }}>{['🥇', '🥈', '🥉'][r.rank - 1] || r.rank}</TableCell>
                            <TableCell>
                              <Typography variant="body2" fontWeight={700}>{r.name}</Typography>
                              <Typography variant="caption" color="text.secondary">{[r.champId, categoryLabel(r.champType), r.sport].filter(Boolean).join(' · ')}</Typography>
                            </TableCell>
                            <TableCell align="right" sx={{ fontWeight: 700 }}>{r.days}<Typography component="span" variant="caption" color="text.secondary"> / {board.clubDays}</Typography></TableCell>
                            <TableCell align="right">{r.missed || '–'}</TableCell>
                            <TableCell align="right" sx={{ whiteSpace: 'nowrap' }}>{r.streak > 1 ? `🔥 ${r.streak}` : r.streak || '–'}</TableCell>
                            <TableCell align="right">{r.best || '–'}</TableCell>
                            <TableCell sx={{ whiteSpace: 'nowrap' }}>
                              <Stack direction="row" spacing={0.5}>
                                {r.full && <Chip size="small" color="success" label={board.through === board.to ? 'Full month' : 'Full so far'} />}
                                {r.streak > 1 && streakRank < 2 && <Chip size="small" color="warning" label="Streak star" />}
                              </Stack>
                            </TableCell>
                          </TableRow>
                        );
                      })}
                    </TableBody>
                  </Table>
                )}
              </Paper>
              <Typography variant="caption" color="text.secondary" display="block" sx={{ mt: 1 }}>
                A club day is a day at least one member attended; Sundays are a bonus, never required. A streak runs over club days — closed days and Sundays don&apos;t break it. The home page shows the top three with first names only.
              </Typography>
            </>
          ) : null}
        </Box>
      )}
    </Container>
  );
}
