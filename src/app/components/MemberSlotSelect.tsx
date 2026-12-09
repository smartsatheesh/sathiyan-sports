"use client";

import React from "react";
import { Checkbox, FormControl, FormHelperText, InputLabel, ListItemText, ListSubheader, MenuItem, OutlinedInput, Select } from "@mui/material";
import { formatSlots, HALF_HOURS_PER_DAY, PICKER_GROUPS, slotIndexes, slotsDuration, slotsText, to12h } from "@/app/lib/memberSlots";

const short = (mins: number) => to12h(mins).replace(/^0/, "");

/**
 * A member's training time as 30-minute slots, any number of them (the registration form and the
 * admin user editor). The value is the stored text ("05:00 PM - 06:30 PM"); see lib/memberSlots.ts.
 */
export default function MemberSlotSelect({
  value,
  onChange,
  label = "Preferred Time Slots",
  required,
  error,
  helperText,
  disabled,
  size,
  margin,
}: {
  value: string;
  onChange: (value: string) => void;
  label?: string;
  required?: boolean;
  error?: boolean;
  helperText?: React.ReactNode;
  disabled?: boolean;
  size?: "small" | "medium";
  margin?: "none" | "dense" | "normal";
}) {
  const picked = slotIndexes(value);
  const text = slotsText(value);
  return (
    <FormControl fullWidth margin={margin} required={required} error={error} disabled={disabled} size={size}>
      <InputLabel data-field="preferredTimeSlot" id="member-slots-label">{label}</InputLabel>
      <Select
        multiple
        labelId="member-slots-label"
        value={picked}
        input={<OutlinedInput label={label} />}
        onChange={(e) => onChange(formatSlots((e.target.value as (number | undefined)[]).filter((v): v is number => typeof v === "number")))}
        renderValue={() => text}
        MenuProps={{ PaperProps: { style: { maxHeight: 420 } } }}
        inputProps={{ "aria-label": label }}
      >
        {PICKER_GROUPS.flatMap((g) => [
          <ListSubheader key={g.title} sx={{ lineHeight: "32px", fontWeight: 700 }}>{g.title}</ListSubheader>,
          ...Array.from({ length: g.to - g.from }, (_, k) => {
            const i = (g.from + k) % HALF_HOURS_PER_DAY;
            return (
              <MenuItem key={i} value={i} dense>
                <Checkbox size="small" checked={picked.includes(i)} sx={{ py: 0.25 }} />
                <ListItemText primary={`${short(i * 30)} – ${short(i * 30 + 30)}`} />
              </MenuItem>
            );
          }),
        ])}
      </Select>
      <FormHelperText>
        {helperText || (picked.length ? `${slotsDuration(picked.length)} · 30-minute slots, tap to add or remove` : "Pick every 30-minute slot you will train in")}
      </FormHelperText>
    </FormControl>
  );
}
