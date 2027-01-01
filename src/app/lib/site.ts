// The site's public address, used in WhatsApp messages, pay links and share text.
// NEXT_PUBLIC_SITE_URL is read at build time; the default is the live domain.
export const SITE_URL = (process.env.NEXT_PUBLIC_SITE_URL || "https://www.sathiyansports.in").replace(/\/$/, "");
export const SITE_HOST = SITE_URL.replace(/^https?:\/\//, "");

/**
 * Where to go after signing in, taken from a link's `callbackUrl`: only a path on this site
 * ("/admin/fees?q=S26001"). Anything else — another site's address, "//host", "javascript:…" —
 * becomes "/". The sign-in page once followed whatever the link said, so a link sent to a
 * signed-in owner could run script as them or send them to a look-alike site.
 */
export function safeReturnPath(value: string | null | undefined): string {
  const path = String(value || "");
  return /^\/(?![\/\\])/.test(path) && !/[\u0000-\u001f]/.test(path) ? path : "/";
}

/** Text made safe to put inside HTML that is written as a string (the print windows, emails). */
export function escapeHtml(value: unknown): string {
  return String(value ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c] as string));
}

