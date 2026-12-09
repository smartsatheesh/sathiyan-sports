import { connectToMongoose } from "@/app/server/mongodb";
import Settings from "@/app/models/Settings";
import { SiteSettings, withDefaults } from "@/app/lib/pricing";

import { isDefaultClub } from "@/app/lib/clubs";

const SETTINGS_KEY = "site"; // Sathiyan's settings
const CACHE_MS = 60_000;

// One Settings document per club: Sathiyan's under "site", partner clubs under "club:<slug>"
export const settingsKeyFor = (club?: string | null) => (isDefaultClub(club) ? SETTINGS_KEY : `club:${String(club).toLowerCase()}`);

const cache = new Map<string, { value: SiteSettings | null; at: number }>();

/** Raw saved settings for a key (null when the club hasn't saved any yet). */
export async function loadSettingsDoc(key: string): Promise<SiteSettings | null> {
  const hit = cache.get(key);
  if (hit && Date.now() - hit.at < CACHE_MS) return hit.value;
  await connectToMongoose();
  const doc = await (Settings.findOne as any)({ key }).lean();
  const value = doc?.data ? withDefaults(doc.data) : null;
  cache.set(key, { value, at: Date.now() });
  return value;
}

/** Forget cached settings for a key (e.g. when a club is created or removed). */
export function invalidateSettings(key: string) {
  cache.delete(key);
}

export async function saveSettingsDoc(key: string, value: SiteSettings, updatedBy: string): Promise<SiteSettings> {
  await connectToMongoose();
  await (Settings.findOneAndUpdate as any)({ key }, { $set: { data: value, updatedBy } }, { upsert: true });
  cache.set(key, { value, at: Date.now() });
  return value;
}

export async function getSiteSettings(): Promise<SiteSettings> {
  return (await loadSettingsDoc(SETTINGS_KEY)) || withDefaults(undefined);
}

export async function saveSiteSettings(value: SiteSettings, updatedBy: string): Promise<SiteSettings> {
  return saveSettingsDoc(SETTINGS_KEY, value, updatedBy);
}

const isMoney = (n: unknown) => typeof n === "number" && Number.isFinite(n) && n >= 0 && n <= 1_000_000;
const VPA_RE = /^[a-zA-Z0-9.\-_]{2,256}@[a-zA-Z][a-zA-Z0-9]{2,64}$/;

/** Validates an incoming settings object; returns a list of problems (empty = valid). */
export function validateSettings(s: SiteSettings, opts: { allowNoCourts?: boolean } = {}): string[] {
  const errors: string[] = [];

  if (!Array.isArray(s.courts) || (s.courts.length === 0 && !opts.allowNoCourts)) errors.push("At least one sport price is required");
  s.courts?.forEach((c) => {
    if (!c.sport?.trim()) errors.push("Every sport needs a name");
    if (!isMoney(c.weekday) || !isMoney(c.weekend)) errors.push(`${c.sport}: prices must be 0 or more`);
    if (c.weekdayBlockHours !== undefined && ![0, 1, 2, 3, 4].includes(Number(c.weekdayBlockHours))) {
      errors.push(`${c.sport}: weekday block must be 0–4 hours`);
    }
    if (c.perPerson && !(Number(c.minPeople) >= 1 && Number(c.maxPeople || 50) >= Number(c.minPeople))) {
      errors.push(`${c.sport}: check the minimum/maximum people`);
    }
    // hours kept for coaching / members: "HH:mm" on the half-hour, start before end, a short label
    if (c.blocked !== undefined) {
      const time = /^(([01]\d|2[0-3]):(00|30)|24:00)$/;
      const ok = Array.isArray(c.blocked) && c.blocked.length <= 8 && c.blocked.every((b) =>
        time.test(b?.start || "") && time.test(b?.end || "") && b.start < b.end && typeof b.label === "string" && b.label.trim().length > 0 && b.label.length <= 30
      );
      if (!ok) errors.push(`${c.sport}: check the hours that can't be booked (a name, and a start before the end)`);
    }
  });

  if (!Array.isArray(s.holidays) || s.holidays.some((h) => !/^\d{4}-\d{2}-\d{2}$/.test(h?.date || "") || !String(h?.name || "").trim())) {
    errors.push("Every holiday needs a date and a name");
  }

  s.extras?.forEach((e) => {
    if (!e.key?.trim() || !e.name?.trim()) errors.push("Every extra needs a name");
    if (!isMoney(e.price)) errors.push(`${e.name}: price must be 0 or more`);
  });

  if (!Array.isArray(s.weekendDays) || s.weekendDays.some((d) => !Number.isInteger(d) || d < 0 || d > 6)) {
    errors.push("Weekend days are invalid");
  }

  if (!Array.isArray(s.membership?.programs) || s.membership.programs.length === 0) {
    errors.push("Add at least one coaching programme");
  }
  s.membership?.programs?.forEach((p) => {
    if (!p.key?.trim() || !p.name?.trim()) errors.push("Every coaching programme needs a name");
    if (!isMoney(p.monthly)) errors.push(`${p.name || "Programme"}: monthly fee is invalid`);
    if (p.adultMonthly !== undefined && !isMoney(p.adultMonthly)) errors.push(`${p.name || "Programme"}: adult fee is invalid`);
    if (p.ladiesMonthly !== undefined && !isMoney(p.ladiesMonthly)) errors.push(`${p.name || "Programme"}: ladies fee is invalid`);
  });
  if (!isMoney(s.membership?.flexibleSurchargePerMonth)) errors.push("Flexible surcharge is invalid");
  if (!isMoney(s.tournamentDefaultFee)) errors.push("Tournament fee is invalid");

  const names = (list: unknown) => Array.isArray(list) && list.length > 0 && list.every((x) => typeof x === "string" && x.trim().length > 0 && x.length <= 40);
  if (!names(s.expenses?.people)) errors.push("Add at least one person who pays expenses");
  if (!names(s.expenses?.categories)) errors.push("Add at least one expense category");
  if (!names(s.expenses?.incomeCategories)) errors.push("Add at least one income category");
  const ob = s.expenses?.openingBalance;
  if (!(typeof ob === "number" && Number.isFinite(ob) && ob >= 0 && ob <= 1_000_000_000)) errors.push("Opening balance is invalid");
  if (s.expenses?.openingMonth && !/^\d{4}-(0[1-9]|1[0-2])$/.test(s.expenses.openingMonth)) errors.push("Opening balance month must be YYYY-MM");

  if (!VPA_RE.test(s.upi?.vpa || "")) errors.push("UPI ID looks invalid (example: name@okaxis)");
  if (!s.upi?.payeeName?.trim()) errors.push("UPI payee name is required");

  const digits = (s.whatsappNumber || "").replace(/\D/g, "");
  if (!(digits.length === 10 || (digits.length === 12 && digits.startsWith("91")))) {
    errors.push("WhatsApp number must be a 10-digit Indian mobile number");
  }

  return errors;
}
