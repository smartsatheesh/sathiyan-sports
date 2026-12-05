// Date of birth → age → member category. Pure; shared by the registration form, the admin
// user editor and the server routes that validate the date.
import { CHAMP_TYPE_LABELS } from "./pricing";
import { toISTDateString } from "./istDate";

export type ChampType = "kids" | "adult" | "veteran" | "ladies";

/** Members younger than this are kids (coached); from VETERAN_FROM they are veterans — the tournaments' "Veterans (40+)" band. */
export const KIDS_UNDER = 18;
export const VETERAN_FROM = 40;
const MAX_AGE = 100;

const DOB_RE = /^(\d{4})-(\d{2})-(\d{2})$/;

/** A real calendar date written as YYYY-MM-DD (what an `<input type="date">` submits). */
export function isValidDob(dob: unknown): dob is string {
  if (typeof dob !== "string") return false;
  const m = DOB_RE.exec(dob);
  if (!m) return false;
  const y = Number(m[1]);
  const mo = Number(m[2]);
  const d = Number(m[3]);
  if (y < 1900 || mo < 1 || mo > 12 || d < 1) return false;
  const daysInMonth = new Date(Date.UTC(y, mo, 0)).getUTCDate();
  return d <= daysInMonth;
}

/** Today's calendar date in IST, YYYY-MM-DD. */
export function todayIST(): string {
  return toISTDateString(new Date());
}

/** Full years lived on `on` (YYYY-MM-DD, default today in IST); null when the date of birth is missing or invalid. */
export function ageOn(dob?: string | null, on: string = todayIST()): number | null {
  if (!isValidDob(dob) || !DOB_RE.test(on)) return null;
  const [by, bm, bd] = dob.split("-").map(Number);
  const [y, m, d] = on.split("-").map(Number);
  let age = y - by;
  if (m < bm || (m === bm && d < bd)) age -= 1;
  return age;
}

/** The category a member of this age belongs to. Women of 18 and over are "ladies" (they pay the ladies rate). */
export function champTypeForAge(age: number, gender?: string): ChampType {
  if (age < KIDS_UNDER) return "kids";
  if (String(gender || "").toLowerCase() === "female") return "ladies";
  return age >= VETERAN_FROM ? "veteran" : "adult";
}

/** Category from a date of birth, or null when the date is missing, invalid or in the future. */
export function champTypeForDob(dob?: string | null, gender?: string, on?: string): ChampType | null {
  const age = ageOn(dob, on);
  return age === null || age < 0 ? null : champTypeForAge(age, gender);
}

/** "12 yrs · Kids" for forms and lists; null without a usable date of birth. */
export function ageSummary(
  dob?: string | null,
  gender?: string,
  on?: string,
): { age: number; champType: ChampType; label: string } | null {
  const age = ageOn(dob, on);
  if (age === null || age < 0) return null;
  const champType = champTypeForAge(age, gender);
  return { age, champType, label: `${age} yrs · ${CHAMP_TYPE_LABELS[champType]}` };
}

/**
 * True when the stored champ type disagrees with the member's age: a kid filed as an adult, a
 * 45-year-old filed as an adult… For women, adult / veteran / ladies all mean the ladies rate,
 * so they never count as a mismatch among themselves.
 */
export function categoryMismatch(stored?: string | null, dob?: string | null, gender?: string, on?: string): boolean {
  const byAge = champTypeForDob(dob, gender, on);
  if (!byAge || !stored) return false;
  const female = String(gender || "").toLowerCase() === "female";
  const norm = (t: string) => (t === "kids" ? "kids" : female ? "ladies" : t);
  return norm(byAge) !== norm(stored);
}

/** Why a date of birth typed on a form is not acceptable, or null when it is fine. */
export function dobError(dob: unknown, opts: { required?: boolean; on?: string } = {}): string | null {
  const value = typeof dob === "string" ? dob.trim() : "";
  if (!value) return opts.required ? "Date of birth is required" : null;
  if (!isValidDob(value)) return "Enter a valid date of birth";
  const age = ageOn(value, opts.on);
  if (age === null || age < 0) return "Date of birth can't be in the future";
  if (age > MAX_AGE) return "Please check the date of birth";
  return null;
}
