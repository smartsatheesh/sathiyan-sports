"use client";

import React from "react";
import { Box, Button, Chip, ListSubheader, MenuItem, Stack, TextField, Typography } from "@mui/material";
import {
  canStart,
  closedReason,
  durationChoices,
  durationsFrom,
  durationText,
  DurationRule,
  isNextDay,
  openRun,
  posTime,
  runSummary,
  SlotInfo,
  SlotState,
} from "@/app/lib/bookingSlots";

export interface Run {
  start: number;
  count: number;
}

// The booking page's colour language: green free, blue yours, red booked, grey past; amber
// stripes for hours kept for coaching and members.
const COLOR: Record<SlotState | "selected", string> = {
  free: "#66bb6a",
  selected: "#1976d2",
  booked: "#ef5350",
  past: "#bdbdbd",
  blocked: "#ffb74d",
};
const STRIPES = "repeating-linear-gradient(135deg, rgba(255,255,255,.55) 0 3px, transparent 3px 6px)";
const STATE_WORD: Record<SlotState, string> = { free: "free", past: "passed", booked: "booked", blocked: "not bookable" };
const GROUPS: { title: string; from: number; to: number }[] = [
  { title: "Morning", from: 0, to: 14 },
  { title: "Afternoon", from: 14, to: 24 },
  { title: "Evening", from: 24, to: 34 },
  { title: "Night", from: 34, to: 48 },
];
const hourMark = (pos: number) => posTime(pos).replace(":00", "");

/**
 * "Start at + play for" on one line of the booking day (5:00 AM to 5:00 AM next morning, see
 * lib/bookingSlots.ts). Booked, past and coaching hours are drawn on the line and can't be
 * chosen; lengths that would run into them are greyed out with the reason underneath.
 */
export default function SlotPicker({
  slots,
  ruleAt,
  value,
  onChange,
  dayLabel,
  nextDayLabel,
}: {
  slots: SlotInfo[];
  /** Shortest / step / longest booking when starting at a position (weekday turf blocks follow the start's own day) */
  ruleAt: (pos: number) => DurationRule;
  value: Run | null;
  onChange: (run: Run | null) => void;
  dayLabel: string; // "Wed 9 Dec"
  nextDayLabel: string; // "Thu 10 Dec"
}) {
  const startable = (pos: number) => canStart(slots, pos, ruleAt(pos));

  // choosing a start keeps the current length when it still fits, else the longest that does
  const pickStart = (pos: number) => {
    const fits = durationsFrom(slots, pos, ruleAt(pos));
    if (!fits.length) return;
    const keep = value ? [...fits].reverse().find((n) => n <= value.count) : undefined;
    onChange({ start: pos, count: keep ?? fits[0] });
  };

  const rule = value ? ruleAt(value.start) : null;
  const choices = rule ? durationChoices(rule) : [];
  const fits = value && rule ? durationsFrom(slots, value.start, rule) : [];
  const summary = value ? runSummary(value.start, value.count) : null;
  const room = value ? openRun(slots, value.start) : 0;
  const stopped = value && choices.some((n) => n > room) ? closedReason(slots[value.start + room]) : null;

  const why = (pos: number): string => {
    const closed = closedReason(slots[pos]);
    if (closed) return closed.replace(`${posTime(pos)} `, "");
    const free = openRun(slots, pos);
    return `only ${durationText(free)} free (${durationText(ruleAt(pos).minSlots)} minimum)`;
  };

  const row = (from: number, title: string) => (
    <Box sx={{ mb: 1.25 }}>
      <Typography variant="caption" color="text.secondary" sx={{ fontWeight: 600 }}>{title}</Typography>
      <Box sx={{ display: "flex", gap: "2px", mt: 0.25 }}>
        {slots.slice(from, from + 24).map((s) => {
          const selected = Boolean(value && s.pos >= value.start && s.pos < value.start + value.count);
          const ok = startable(s.pos);
          return (
            <Box
              key={s.pos}
              component="button"
              type="button"
              data-pos={s.pos}
              data-state={selected ? "selected" : s.state}
              disabled={!ok}
              onClick={() => pickStart(s.pos)}
              aria-label={`${posTime(s.pos)}${isNextDay(s.pos) ? " tomorrow" : ""}, ${selected ? "selected" : STATE_WORD[s.state]}`}
              title={`${posTime(s.pos)} · ${selected ? "your booking" : s.state === "blocked" ? s.label || "not bookable" : STATE_WORD[s.state]}`}
              sx={{
                flex: 1,
                minWidth: 0,
                height: 34,
                p: 0,
                border: 0,
                borderRadius: "3px",
                ml: s.pos % 2 === 0 && s.pos !== from ? "2px" : 0, // a wider gap on the hour
                cursor: ok ? "pointer" : "default",
                bgcolor: selected ? COLOR.selected : COLOR[s.state],
                backgroundImage: !selected && s.state === "blocked" ? STRIPES : "none",
                opacity: selected || s.state === "free" ? 1 : 0.75,
                outline: selected ? "2px solid #0d47a1" : "none",
                outlineOffset: "-2px",
                "&:hover": ok && !selected ? { filter: "brightness(0.9)" } : {},
              }}
            />
          );
        })}
      </Box>
      <Box sx={{ display: "flex" }}>
        {Array.from({ length: 6 }, (_, k) => (
          <Typography key={k} variant="caption" color="text.secondary" sx={{ flex: 1, fontSize: 10, lineHeight: 1.6 }}>
            {hourMark(from + k * 4)}
          </Typography>
        ))}
      </Box>
    </Box>
  );

  return (
    <Box data-testid="slot-picker">
      {row(0, `${dayLabel} · 5 AM to 5 PM`)}
      {row(24, `${dayLabel} · 5 PM to midnight, then ${nextDayLabel} until 5 AM`)}

      <Stack direction="row" sx={{ flexWrap: "wrap", columnGap: 1.5, rowGap: 0.25, mb: 2 }}>
        {([["free", "Free"], ["selected", "Yours"], ["booked", "Booked"], ["blocked", "Coaching / members"], ["past", "Passed"]] as const).map(([key, label]) => (
          <Stack key={key} direction="row" alignItems="center" spacing={0.5}>
            <Box sx={{ width: 12, height: 12, borderRadius: "2px", bgcolor: COLOR[key], backgroundImage: key === "blocked" ? STRIPES : "none" }} />
            <Typography variant="caption" color="text.secondary" sx={{ fontSize: 11 }}>{label}</Typography>
          </Stack>
        ))}
      </Stack>

      <TextField
        select
        fullWidth
        label="Start at"
        value={value ? value.start : ""}
        onChange={(e) => pickStart(Number(e.target.value))}
        helperText="Or tap a free time on the line above"
        inputProps={{ "aria-label": "Start at" }}
        SelectProps={{ MenuProps: { PaperProps: { style: { maxHeight: 380 } } } }}
      >
        {GROUPS.flatMap((g) => [
          <ListSubheader key={g.title} sx={{ lineHeight: "30px", fontWeight: 700 }}>
            {g.title}{g.title === "Night" ? ` · after midnight is ${nextDayLabel}` : ""}
          </ListSubheader>,
          ...slots.slice(g.from, g.to).map((s) => {
            const ok = startable(s.pos);
            return (
              <MenuItem key={s.pos} value={s.pos} disabled={!ok} dense>
                {posTime(s.pos)}{isNextDay(s.pos) ? " (tomorrow)" : ""}
                {!ok && <Typography component="span" variant="caption" color="text.secondary" sx={{ ml: 1 }}>{why(s.pos)}</Typography>}
              </MenuItem>
            );
          }),
        ])}
      </TextField>

      <Typography variant="subtitle2" sx={{ mt: 2, mb: 0.75 }}>Play for</Typography>
      {value ? (
        <Stack direction="row" sx={{ flexWrap: "wrap", gap: 1 }} data-testid="durations">
          {choices.map((n) => {
            const ok = fits.includes(n);
            return (
              <Chip
                key={n}
                label={durationText(n)}
                disabled={!ok}
                color={value.count === n ? "primary" : "default"}
                variant={value.count === n ? "filled" : "outlined"}
                onClick={() => onChange({ start: value.start, count: n })}
                sx={{ fontWeight: 700, minWidth: 64 }}
              />
            );
          })}
        </Stack>
      ) : (
        <Typography variant="body2" color="text.secondary">Choose a start time first.</Typography>
      )}
      {stopped && (
        <Typography variant="caption" color="text.secondary" component="div" sx={{ mt: 0.75 }} data-testid="limit-reason">
          Longer isn&apos;t possible from {posTime(value!.start)}: {stopped}.
        </Typography>
      )}

      {summary && (
        <Stack direction="row" alignItems="center" spacing={1} sx={{ mt: 2, p: 1.25, borderRadius: 1, bgcolor: "rgba(25, 118, 210, 0.08)" }} data-testid="run-summary">
          <Typography sx={{ flex: 1, fontWeight: 700 }}>
            {summary.from} – {summary.to} · {summary.hours}
            <Typography component="span" variant="body2" color="text.secondary" sx={{ display: "block", fontWeight: 400 }}>
              {summary.startsNextDay ? `${nextDayLabel}, after midnight` : summary.endsNextDay ? `${dayLabel}, ends ${nextDayLabel}` : dayLabel}
            </Typography>
          </Typography>
          <Button size="small" onClick={() => onChange(null)}>Clear</Button>
        </Stack>
      )}
    </Box>
  );
}
