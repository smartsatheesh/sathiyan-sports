"use client";

// Coach's overview: every member's performance for the chosen day / week / month / year,
// with how many of their entries are waiting for approval. Tap a player to open their board.
import React, { useCallback, useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { useSession } from "next-auth/react";
import {
  Alert,
  Box,
  Chip,
  CircularProgress,
  Container,
  Grid,
  Card,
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
import { isStaff } from "@/app/lib/roles";
import { PeriodType, fmtMetric } from "@/app/lib/performance";
import type { PlayerRow } from "@/app/lib/performance.server";
import PeriodBar, { todayYmd } from "@/app/components/performance/PeriodBar";

const highlight = (p: PlayerRow): string => {
  const m = p.metrics;
  if (p.sport === "Football") return m.goals || m.tackles ? `${m.goals || 0} goals · ${m.tackles || 0} def` : "–";
  if (p.sport === "Cricket") return m.runs || m.wickets ? `${m.runs || 0} runs · ${m.wickets || 0} wkts` : "–";
  if (p.sport === "Shuttle Badminton") return m.smashes ? `${m.smashes} smashes` : "–";
  return m.pushups ? `${m.pushups} push-ups` : "–";
};

export default function PerformanceBoardPage() {
  const { data: session, status } = useSession();
  const router = useRouter();
  const [type, setType] = useState<PeriodType>("week");
  const [anchor, setAnchor] = useState(todayYmd());
  const [q, setQ] = useState("");
  const [only, setOnly] = useState<"all" | "pending" | "active">("all");
  const [data, setData] = useState<{ players: PlayerRow[]; pendingTotal: number } | null>(null);
  const [error, setError] = useState("");

  useEffect(() => {
    if (status === "loading") return;
    if (!session) router.push("/auth/login?callbackUrl=/admin/performance");
    else if (!isStaff(session.user?.role)) router.push("/");
  }, [status, session, router]);

  const load = useCallback(() => {
    const p = new URLSearchParams({ type, anchor, q });
    fetch(`/api/performance/players?${p}`)
      .then((r) => r.json())
      .then((d) => (d.success ? setData(d) : setError(d.error || "Could not load")))
      .catch(() => setError("Could not load the board"));
  }, [type, anchor, q]);
  useEffect(() => {
    if (status !== "authenticated" || !isStaff(session?.user?.role)) return;
    const t = setTimeout(load, 200);
    return () => clearTimeout(t);
  }, [status, session, load]);

  if (status !== "authenticated" || !isStaff(session?.user?.role)) {
    return <Container sx={{ py: 6, display: "flex", justifyContent: "center" }}><CircularProgress /></Container>;
  }

  const players = (data?.players || []).filter((p) => (only === "pending" ? p.pending > 0 : only === "active" ? p.sessions > 0 || p.attendanceDays > 0 : true));
  const sessions = (data?.players || []).reduce((s, p) => s + p.sessions, 0);
  const active = (data?.players || []).filter((p) => p.sessions > 0 || p.attendanceDays > 0).length;

  return (
    <Container maxWidth="md" sx={{ py: { xs: 2, md: 3 } }}>
      <Box sx={{ mb: 1.5 }}>
        <Typography variant="h5" fontWeight={800}>Performance board</Typography>
        <Typography variant="body2" color="text.secondary">What every player did — tap a name to log sessions, approve entries and give feedback</Typography>
      </Box>
      {error && <Alert severity="error" sx={{ mb: 2 }} onClose={() => setError("")}>{error}</Alert>}

      <PeriodBar type={type} anchor={anchor} onChange={(t, a) => { setType(t); setAnchor(a); }} />

      <Grid container spacing={1.25} sx={{ mb: 2 }}>
        <Grid item xs={4}><Card variant="outlined" sx={{ p: 1.25 }}><Typography variant="caption" color="text.secondary">Active players</Typography><Typography sx={{ fontWeight: 800, fontSize: "1.4rem" }}>{data ? active : "–"}</Typography></Card></Grid>
        <Grid item xs={4}><Card variant="outlined" sx={{ p: 1.25 }}><Typography variant="caption" color="text.secondary">Sessions logged</Typography><Typography sx={{ fontWeight: 800, fontSize: "1.4rem" }}>{data ? sessions : "–"}</Typography></Card></Grid>
        <Grid item xs={4}><Card variant="outlined" sx={{ p: 1.25 }}><Typography variant="caption" color="text.secondary">To approve</Typography><Typography sx={{ fontWeight: 800, fontSize: "1.4rem", color: data?.pendingTotal ? "warning.main" : "text.primary" }}>{data ? data.pendingTotal : "–"}</Typography></Card></Grid>
      </Grid>

      <Stack direction={{ xs: "column", sm: "row" }} spacing={1} sx={{ mb: 1.5 }}>
        <TextField size="small" fullWidth placeholder="Search name or ChampID" value={q} onChange={(e) => setQ(e.target.value)} />
        <ToggleButtonGroup exclusive size="small" value={only} onChange={(_, v) => v && setOnly(v)} sx={{ flexShrink: 0 }}>
          <ToggleButton value="all">All</ToggleButton>
          <ToggleButton value="active">Active</ToggleButton>
          <ToggleButton value="pending">To approve</ToggleButton>
        </ToggleButtonGroup>
      </Stack>

      <Paper variant="outlined" sx={{ overflowX: "auto" }}>
        {!data ? (
          <Box sx={{ p: 3, textAlign: "center" }}><CircularProgress size={24} /></Box>
        ) : players.length === 0 ? (
          <Typography variant="body2" color="text.secondary" sx={{ p: 2 }}>No players here.</Typography>
        ) : (
          <Table size="small">
            <TableHead>
              <TableRow>
                <TableCell>Player</TableCell>
                <TableCell align="right">Sessions</TableCell>
                <TableCell align="right">Attendance</TableCell>
                <TableCell align="right">Minutes</TableCell>
                <TableCell align="right">Km</TableCell>
                <TableCell align="right">Squats</TableCell>
                <TableCell align="right">Games W/P</TableCell>
                <TableCell>Sport</TableCell>
                <TableCell align="right">Rating</TableCell>
              </TableRow>
            </TableHead>
            <TableBody>
              {players.map((p) => (
                <TableRow key={p.userId} hover sx={{ cursor: "pointer" }} onClick={() => router.push(`/performance?user=${p.userId}`)}>
                  <TableCell>
                    <Stack direction="row" spacing={0.75} alignItems="center">
                      <Box>
                        <Typography variant="body2" fontWeight={700} noWrap>{p.name}</Typography>
                        <Typography variant="caption" color="text.secondary" noWrap display="block">{p.champId} · {p.sport || "—"} · {p.champType === "kids" ? "Kids" : "Adult"}</Typography>
                      </Box>
                      {p.pending > 0 && <Chip size="small" color="warning" label={`${p.pending} to approve`} />}
                    </Stack>
                  </TableCell>
                  <TableCell align="right">{p.sessions || "–"}{p.matches ? <Typography variant="caption" color="text.secondary"> ({p.matches}m)</Typography> : null}</TableCell>
                  <TableCell align="right">{p.attendanceDays || "–"}</TableCell>
                  <TableCell align="right">{p.metrics.minutes ? Math.round(p.metrics.minutes) : "–"}</TableCell>
                  <TableCell align="right">{p.metrics.distanceKm ? fmtMetric("distanceKm", p.metrics.distanceKm).replace(" km", "") : "–"}</TableCell>
                  <TableCell align="right">{p.metrics.squats || "–"}</TableCell>
                  <TableCell align="right">{p.metrics.gamesPlayed ? `${p.metrics.gamesWon || 0}/${p.metrics.gamesPlayed}` : "–"}</TableCell>
                  <TableCell sx={{ whiteSpace: "nowrap" }}>{highlight(p)}</TableCell>
                  <TableCell align="right">{p.avgRating ?? "–"}</TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        )}
      </Paper>
      <Typography variant="caption" color="text.secondary" display="block" sx={{ mt: 1 }}>
        Attendance counts the days a player checked in (QR or register). Totals count only coach-approved entries.
      </Typography>
    </Container>
  );
}
