"use client";

// Day / Week / Month / Year picker with previous / next arrows, shared by the performance pages.
import React from "react";
import { Box, Button, IconButton, Stack, ToggleButton, ToggleButtonGroup, Typography } from "@mui/material";
import { ChevronLeft, ChevronRight } from "@mui/icons-material";
import { PERIOD_LABELS, PERIOD_TYPES, PeriodType, periodFor } from "@/app/lib/performance";

export const todayYmd = () => new Date(Date.now() + 330 * 60 * 1000).toISOString().slice(0, 10);

export default function PeriodBar({ type, anchor, onChange }: { type: PeriodType; anchor: string; onChange: (type: PeriodType, anchor: string) => void }) {
  const period = periodFor(type, anchor);
  const today = todayYmd();
  const isCurrent = periodFor(type, today).from === period.from;
  return (
    <Stack direction={{ xs: "column", sm: "row" }} spacing={1} alignItems={{ xs: "stretch", sm: "center" }} sx={{ mb: 2 }}>
      <ToggleButtonGroup exclusive size="small" value={type} onChange={(_, v) => v && onChange(v, anchor)} sx={{ flexShrink: 0 }}>
        {PERIOD_TYPES.map((t) => (
          <ToggleButton key={t} value={t}>{PERIOD_LABELS[t]}</ToggleButton>
        ))}
      </ToggleButtonGroup>
      <Box sx={{ display: "flex", alignItems: "center", gap: 0.5, flex: 1 }}>
        <IconButton size="small" onClick={() => onChange(type, period.prev)} aria-label="Previous"><ChevronLeft /></IconButton>
        <Typography fontWeight={700} sx={{ flex: 1, textAlign: "center", whiteSpace: "nowrap" }}>{period.label}</Typography>
        <IconButton size="small" onClick={() => onChange(type, period.next)} disabled={period.next > today} aria-label="Next"><ChevronRight /></IconButton>
        {!isCurrent && <Button size="small" onClick={() => onChange(type, today)}>Today</Button>}
      </Box>
    </Stack>
  );
}
