"use client";

// "Today at the ground": live check-in numbers, who just checked in and this month's
// attendance champs — first names only (the server masks them). Refreshes every minute.
import React, { useEffect, useState } from "react";
import { Avatar, Box, Card, Chip, Grid, Stack, Typography } from "@mui/material";
import { LocalFireDepartment } from "@mui/icons-material";
import type { LivePanel } from "../../lib/attendance.server";

const NAVY = "#071a2e";
const GOLD = "#ffc400";
const MEDALS = ["🥇", "🥈", "🥉"];
const AVATAR_COLORS = ["#ff6d00", "#1e88e5", "#43a047"];

const fmtTime = (iso: string) => new Date(iso).toLocaleTimeString("en-IN", { hour: "numeric", minute: "2-digit", timeZone: "Asia/Kolkata" });
const initials = (name: string) => name.split(/\s+/).filter(Boolean).slice(0, 2).map((w) => w[0]!.toUpperCase()).join("");

function Big({ value, label, accent }: { value: number; label: string; accent?: boolean }) {
  return (
    <Box sx={{ textAlign: "center", px: 2 }}>
      <Typography sx={{ fontWeight: 900, fontSize: { xs: "2.6rem", md: "3.4rem" }, lineHeight: 1, color: accent ? GOLD : "#fff" }}>{value}</Typography>
      <Typography sx={{ color: "rgba(255,255,255,0.75)", fontWeight: 700, fontSize: 13, letterSpacing: 1, textTransform: "uppercase" }}>{label}</Typography>
    </Box>
  );
}

export function useAttendanceLive(): LivePanel | null {
  const [live, setLive] = useState<LivePanel | null>(null);
  useEffect(() => {
    let stop = false;
    const load = () =>
      fetch("/api/attendance/live")
        .then((r) => r.json())
        .then((d) => !stop && d.success && d.live && setLive(d.live))
        .catch(() => {});
    load();
    const t = setInterval(() => document.visibilityState === "visible" && load(), 60000);
    return () => {
      stop = true;
      clearInterval(t);
    };
  }, []);
  return live;
}

export default function AttendanceLive({ live }: { live: LivePanel }) {
  const { month } = live;
  const hasChamps = month.top.length > 0;
  if (live.checkedIn === 0 && !hasChamps) return null;
  return (
    <Box>
      {/* live strip */}
      <Card sx={{ borderRadius: 4, bgcolor: NAVY, color: "#fff", p: { xs: 2.5, md: 3.5 }, boxShadow: "0 16px 50px rgba(7,26,46,0.35)", position: "relative", overflow: "hidden" }}>
        <Box sx={{ position: "absolute", inset: 0, background: "radial-gradient(circle at 15% 20%, rgba(255,196,0,0.18), transparent 45%), radial-gradient(circle at 85% 80%, rgba(30,136,229,0.25), transparent 50%)" }} />
        <Stack direction={{ xs: "column", md: "row" }} spacing={{ xs: 2.5, md: 4 }} alignItems="center" sx={{ position: "relative" }}>
          <Stack direction="row" spacing={1} alignItems="center" sx={{ flexShrink: 0 }}>
            <Box
              sx={{
                width: 12,
                height: 12,
                borderRadius: "50%",
                bgcolor: "#00e676",
                boxShadow: "0 0 0 0 rgba(0,230,118,0.7)",
                "@keyframes livePulse": { "0%": { boxShadow: "0 0 0 0 rgba(0,230,118,0.7)" }, "100%": { boxShadow: "0 0 0 14px rgba(0,230,118,0)" } },
                animation: "livePulse 1.6s ease-out infinite",
              }}
            />
            <Typography sx={{ fontWeight: 900, letterSpacing: 2, fontSize: 13 }}>LIVE · TODAY</Typography>
          </Stack>
          <Stack direction="row" spacing={{ xs: 1, md: 3 }} justifyContent="center" sx={{ flex: 1 }}>
            <Big value={live.checkedIn} label="checked in" accent />
            <Big value={live.onGround} label="on the ground" />
            <Big value={month.clubDays} label="club days" />
          </Stack>
        </Stack>
        {live.latest.length > 0 && (
          <Stack direction="row" spacing={0.75} flexWrap="wrap" useFlexGap sx={{ mt: 2.5, position: "relative" }} aria-label="Latest check-ins">
            {live.latest.map((p, i) => (
              <Chip
                key={`${p.name}-${i}`}
                size="small"
                label={`${p.name} · ${fmtTime(p.time)}`}
                sx={{ bgcolor: p.status === "active" ? "rgba(0,230,118,0.18)" : "rgba(255,255,255,0.12)", color: "#fff", fontWeight: 700, border: p.status === "active" ? "1px solid rgba(0,230,118,0.5)" : "1px solid rgba(255,255,255,0.15)" }}
              />
            ))}
          </Stack>
        )}
      </Card>

      {/* month champs */}
      {hasChamps && (
        <Box sx={{ mt: 3 }}>
          <Stack direction={{ xs: "column", sm: "row" }} justifyContent="space-between" alignItems={{ sm: "flex-end" }} sx={{ mb: 2 }}>
            <Typography variant="h6" fontWeight={900}>Attendance champs · {month.label}</Typography>
            <Typography variant="body2" color="text.secondary">{month.players} player{month.players === 1 ? "" : "s"} on the board · come every club day to climb</Typography>
          </Stack>
          <Grid container spacing={2}>
            {month.top.map((c, i) => (
              <Grid item xs={12} sm={4} key={`${c.name}-${i}`}>
                <Card
                  sx={{
                    borderRadius: 4,
                    p: 2.5,
                    height: "100%",
                    textAlign: "center",
                    position: "relative",
                    boxShadow: i === 0 ? "0 12px 40px rgba(255,196,0,0.35)" : "0 8px 30px rgba(7,26,46,0.08)",
                    border: i === 0 ? `2px solid ${GOLD}` : "1px solid rgba(7,26,46,0.06)",
                  }}
                >
                  <Box sx={{ position: "absolute", top: 10, left: 12, fontSize: 28, lineHeight: 1 }} aria-label={`Rank ${i + 1}`}>{MEDALS[i]}</Box>
                  <Avatar sx={{ width: 72, height: 72, mx: "auto", mb: 1.5, fontSize: 26, fontWeight: 800, bgcolor: AVATAR_COLORS[i], border: "3px solid #fff", boxShadow: "0 4px 14px rgba(0,0,0,0.15)" }}>{initials(c.name)}</Avatar>
                  <Typography variant="h6" fontWeight={900} sx={{ lineHeight: 1.2 }}>{c.name}</Typography>
                  <Typography variant="body2" color="text.secondary">{c.days} of {c.clubDays} club day{c.clubDays === 1 ? "" : "s"}{c.sport ? ` · ${c.sport}` : ""}</Typography>
                  <Stack direction="row" spacing={0.75} justifyContent="center" sx={{ mt: 1.5 }} flexWrap="wrap" useFlexGap>
                    {c.streak > 1 && <Chip size="small" color="warning" icon={<LocalFireDepartment />} label={`${c.streak} days in a row`} sx={{ fontWeight: 800 }} />}
                    {c.full && <Chip size="small" color="success" label="Full attendance" sx={{ fontWeight: 800 }} />}
                  </Stack>
                </Card>
              </Grid>
            ))}
          </Grid>
          {(month.streaks.length > 0 || month.full.length > 0) && (
            <Stack direction={{ xs: "column", md: "row" }} spacing={1.5} sx={{ mt: 2 }}>
              {month.streaks.length > 0 && (
                <Card variant="outlined" sx={{ borderRadius: 3, p: 1.5, flex: 1 }}>
                  <Typography variant="caption" sx={{ fontWeight: 800, letterSpacing: 1, textTransform: "uppercase", color: "#ff6d00" }}>🔥 Streak stars</Typography>
                  <Typography variant="body2" sx={{ mt: 0.5 }}>{month.streaks.map((s) => `${s.name} · ${s.streak} days`).join("   ·   ")}</Typography>
                </Card>
              )}
              {month.full.length > 0 && (
                <Card variant="outlined" sx={{ borderRadius: 3, p: 1.5, flex: 1 }}>
                  <Typography variant="caption" sx={{ fontWeight: 800, letterSpacing: 1, textTransform: "uppercase", color: "#43a047" }}>✅ Full attendance so far</Typography>
                  <Typography variant="body2" sx={{ mt: 0.5 }}>{month.full.join(", ")}</Typography>
                </Card>
              )}
            </Stack>
          )}
        </Box>
      )}
    </Box>
  );
}
