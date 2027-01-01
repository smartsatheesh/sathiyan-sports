// Which club a request is for ("the tenant"), decided from the host name. Shared by the
// middleware, server components and client code; no database access here.
//
//   www.sathiyansports.in / sathiyansports.in  → Sathiyan (the default club)
//   <slug>.sathiyansports.in                    → partner club <slug>
//   anything else (run.app, localhost)         → Sathiyan, unless a preview cookie says otherwise

import { DEFAULT_CLUB, isDefaultClub } from "./clubs";

export const BASE_DOMAIN = (process.env.NEXT_PUBLIC_BASE_DOMAIN || "sathiyansports.in").toLowerCase();
/** Request header the middleware sets so server code knows the tenant. */
export const TENANT_HEADER = "x-club";
/**
 * Preview cookie (set with ?club=<slug> on a page of a non-club host) for reaching a club's site
 * before it has its own address. It was called "tenant" until Jan 2027, when API calls could
 * set it by accident; the new name leaves every such old cookie ignored from the first request.
 */
export const TENANT_COOKIE = "club_preview";
/** Subdomains that can never be a club. */
export const RESERVED_SUBDOMAINS = ["www", "api", "app", "admin", "mail", "pay", "shop", "club", "clubs", "static", "cdn"];

/** Club slug from a host name, or null when the host isn't a club subdomain. */
export function tenantFromHost(host?: string | null): string | null {
  const h = (host || "").toLowerCase().split(":")[0];
  if (!h.endsWith(`.${BASE_DOMAIN}`)) return null;
  const label = h.slice(0, -(BASE_DOMAIN.length + 1));
  if (!label || label.includes(".") || RESERVED_SUBDOMAINS.includes(label)) return null;
  return /^[a-z0-9-]{2,40}$/.test(label) ? label : null;
}

/** True for hosts where the preview cookie / ?club= is honoured (never on a real club subdomain). */
export function isPreviewHost(host?: string | null): boolean {
  const h = (host || "").toLowerCase().split(":")[0];
  return h === "localhost" || h === "127.0.0.1" || h.endsWith(".run.app") || h.endsWith(".vercel.app") || h === BASE_DOMAIN || h === `www.${BASE_DOMAIN}`;
}

/** A club slug as it may appear in a host name, a link or the preview cookie. */
export const isClubSlug = (value?: string | null) => /^[a-z0-9-]{2,40}$/.test(value || "");

// Pages a partner club's site offers today (memberships, fees, attendance and its admin).
// Everything else — court booking, tournaments, shop, AI coach — is Sathiyan-only until it is
// scoped per club.
const PARTNER_PAGES = /^\/($|auth\/|register|pay\/|profile|attendance|club\/|admin\/?$|admin\/(fees|payments|club|settings|password-resets)(\/|$)|about|contact)/;
export const isPartnerPage = (pathname: string) => PARTNER_PAGES.test(pathname);

/** The club the preview cookie names in a `document.cookie` / Cookie header string, or "". */
export function previewSlugIn(cookies?: string | null): string {
  const hit = (cookies || "").split(";").map((c) => c.trim()).find((c) => c.startsWith(`${TENANT_COOKIE}=`));
  const value = hit ? decodeURIComponent(hit.slice(TENANT_COOKIE.length + 1)) : "";
  return isClubSlug(value) && !isDefaultClub(value) ? value : "";
}

/** Public address of a club's site. */
export function siteUrlFor(slug?: string | null, customDomain?: string | null): string {
  if (customDomain) return `https://${customDomain.replace(/^https?:\/\//, "").replace(/\/$/, "")}`;
  return isDefaultClub(slug) ? `https://www.${BASE_DOMAIN}` : `https://${slug}.${BASE_DOMAIN}`;
}

export const tenantOr = (slug?: string | null) => (slug || DEFAULT_CLUB).toLowerCase();
