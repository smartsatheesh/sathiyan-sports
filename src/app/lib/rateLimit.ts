// Best-effort fixed-window rate limiter kept in memory. On Vercel each warm instance has
// its own counters, so this slows down brute force and abuse at zero cost rather than
// giving exact global limits.

interface Bucket {
  count: number;
  resetAt: number;
}

const buckets = new Map<string, Bucket>();
const MAX_KEYS = 10_000;

export interface RateLimitRule {
  pattern: RegExp;
  limit: number;
  windowMs: number;
  methods?: string[];
}

const MIN = 60_000;

export const RATE_LIMITS: RateLimitRule[] = [
  // the sign-in route takes any longer path too ("…/credentials/x" reaches the same code)
  { pattern: /^\/api\/auth\/callback\/credentials(\/|$)/, limit: 10, windowMs: 15 * MIN },
  // Password reset. Asking for a link stays tight. Opening a link and saving the new password
  // each have their own, roomier count: a member whose first password is refused opens the link
  // and tries again, and the token in the link (256 random bits) cannot be guessed anyway. One
  // shared count of 5 used to lock a member out after a single refused password.
  { pattern: /^\/api\/auth\/request-reset$/, limit: 5, windowMs: 15 * MIN, methods: ["POST"] },
  { pattern: /^\/api\/auth\/validate-reset-token$/, limit: 30, windowMs: 15 * MIN, methods: ["POST"] },
  { pattern: /^\/api\/auth\/reset-password$/, limit: 10, windowMs: 15 * MIN, methods: ["POST"] },
  // "change password" checks the current password: without a limit a stolen session could guess it
  { pattern: /^\/api\/user\/change-password$/, limit: 10, windowMs: 15 * MIN, methods: ["PUT"] },
  { pattern: /^\/api\/register$/, limit: 5, windowMs: 60 * MIN, methods: ["POST"] },
  { pattern: /^\/api\/contact$/, limit: 5, windowMs: 15 * MIN, methods: ["POST"] },
  // public forms that write a record or read the members' slots: roomy for a person, closed to a script
  { pattern: /^\/api\/fitness-plans$/, limit: 10, windowMs: 60 * MIN, methods: ["POST"] },
  { pattern: /^\/api\/check-court-availability$/, limit: 200, windowMs: 10 * MIN, methods: ["POST"] }, // the desk registers many in a row
  // a coach may register a whole squad from one phone (or one venue Wi-Fi), so allow more here
  { pattern: /^\/api\/tournaments\/public-register$/, limit: 20, windowMs: 15 * MIN, methods: ["POST"] },
  { pattern: /^\/api\/reviews$/, limit: 5, windowMs: 60 * MIN, methods: ["POST"] },
  { pattern: /^\/api\/chatbot$/, limit: 20, windowMs: 10 * MIN, methods: ["POST"] },
  { pattern: /^\/api\/coach\/plans$/, limit: 5, windowMs: 60 * MIN, methods: ["POST"] },
  { pattern: /^\/api\/coach\/plans\/[^/]+\/chat$/, limit: 20, windowMs: 10 * MIN, methods: ["POST"] },
  { pattern: /^\/api\/(payments|fees\/pay)$/, limit: 10, windowMs: 10 * MIN, methods: ["POST"] },
  { pattern: /^\/api\/bookings(\/|$)/, limit: 30, windowMs: 10 * MIN, methods: ["POST", "PATCH"] },
  { pattern: /^\/api\/attendance\/(check-mobile|scan)$/, limit: 150, windowMs: 10 * MIN }, // a whole batch on the venue Wi-Fi
];

/**
 * The addresses a request is counted under, from its `X-Forwarded-For` list.
 *
 * The FIRST entry is whatever the caller wrote: anyone can send their own header, and the
 * platform only appends the real address after it. Counting by the first entry alone meant a
 * made-up address per request was never limited at all — also on the sign-in. So a request is
 * counted under the first entry (an ordinary visitor's own address, exactly as before) AND,
 * when the list has more than one entry, under the last one, which the platform wrote itself.
 * That last entry gets `PROXY_ROOM` times the limit: on some set-ups it is a shared proxy
 * address, and ordinary visitors must never be limited together.
 */
export const PROXY_ROOM = 10;
export function clientKeys(forwardedFor: string | null | undefined, platformIp?: string | null): { key: string; room: number }[] {
  const list = String(forwardedFor || "").split(",").map((part) => part.trim().slice(0, 64)).filter(Boolean);
  const first = platformIp || list[0] || "unknown";
  const last = list[list.length - 1];
  return last && last !== first ? [{ key: first, room: 1 }, { key: `via:${last}`, room: PROXY_ROOM }] : [{ key: first, room: 1 }];
}

export function checkRateLimit(
  pathname: string,
  method: string,
  clientKey: string,
  room = 1
): { limited: boolean; retryAfterSec: number } {
  const rule = RATE_LIMITS.find(
    (r) => r.pattern.test(pathname) && (!r.methods || r.methods.includes(method))
  );
  if (!rule) return { limited: false, retryAfterSec: 0 };

  const now = Date.now();
  const key = `${rule.pattern.source}|${clientKey}`;
  let bucket = buckets.get(key);

  if (!bucket || bucket.resetAt <= now) {
    if (buckets.size >= MAX_KEYS) {
      for (const [k, b] of buckets) if (b.resetAt <= now) buckets.delete(k);
      if (buckets.size >= MAX_KEYS) buckets.clear();
    }
    bucket = { count: 0, resetAt: now + rule.windowMs };
    buckets.set(key, bucket);
  }

  bucket.count += 1;
  if (bucket.count > rule.limit * room) {
    return { limited: true, retryAfterSec: Math.ceil((bucket.resetAt - now) / 1000) };
  }
  return { limited: false, retryAfterSec: 0 };
}

// Sign-in attempts per account. The limits above count by address; this one counts wrong
// passwords for one mobile number, wherever they come from, so a password cannot be guessed by
// spreading the tries over many addresses. Ten wrong tries close the account's sign-in for the
// rest of the 15 minutes (a signed-in device is not affected); a correct sign-in clears it.
const SIGN_IN_TRIES = 10;
const SIGN_IN_WINDOW_MS = 15 * MIN;
const signInFailures = new Map<string, Bucket>();

/** Minutes to wait before this account may try again, or 0. */
export function signInLockedFor(account: string): number {
  const bucket = signInFailures.get(account);
  if (!bucket) return 0;
  if (bucket.resetAt <= Date.now()) {
    signInFailures.delete(account);
    return 0;
  }
  return bucket.count >= SIGN_IN_TRIES ? Math.max(1, Math.ceil((bucket.resetAt - Date.now()) / MIN)) : 0;
}

export function noteSignInFailure(account: string) {
  const now = Date.now();
  let bucket = signInFailures.get(account);
  if (!bucket || bucket.resetAt <= now) {
    if (signInFailures.size >= MAX_KEYS) signInFailures.clear();
    bucket = { count: 0, resetAt: now + SIGN_IN_WINDOW_MS };
    signInFailures.set(account, bucket);
  }
  bucket.count += 1;
}

export function clearSignInFailures(account: string) {
  signInFailures.delete(account);
}
