import { getToken } from "next-auth/jwt";
import { NextRequest, NextResponse } from "next/server";
import { checkRateLimit, clientKeys } from "@/app/lib/rateLimit";
import { DEFAULT_CLUB, isDefaultClub } from "@/app/lib/clubs";
import { isClubSlug, isPartnerPage, isPreviewHost, TENANT_COOKIE, TENANT_HEADER, tenantFromHost } from "@/app/lib/tenant";

// Central access control. Route handlers may still do their own checks, but every
// sensitive path is guarded here first so a forgotten check can't expose data.
// It also decides which club ("tenant") a request is for, from the host name, and passes
// that on in the x-club request header.

// Roles (see lib/roles.ts): admin = owner; coach = match scores, attendance and booking status
// (never revenue, never tournament set-up); club_admin = a partner club's admin.
//   staff     = admin or coach
//   clubAdmin = admin or club_admin; those routes scope data to the club themselves
//   finance   = admin or finance (Sathiyan Finance collection staff)
//   adminArea = admin, coach, club_admin or finance (the /admin hub itself)
type Access = "public" | "admin" | "clubAdmin" | "staff" | "finance" | "adminArea" | "user";

interface Rule {
  pattern: RegExp;
  access: Access;
  methods?: string[]; // omitted = all methods
}

const WRITE = ["POST", "PUT", "PATCH", "DELETE"];

// First matching rule wins, so list the more specific paths first.
const API_RULES: Rule[] = [
  // Members can check in / look up their own QR without staff
  { pattern: /^\/api\/attendance\/(check-mobile|scan|live)$/, access: "public" }, // live = home page panel, first names only
  { pattern: /^\/api\/attendance\/(qr|me)$/, access: "user" },
  { pattern: /^\/api\/attendance$/, access: "user" }, // route scopes members to their own records
  { pattern: /^\/api\/attendance\/(record|stats|summary|universal-qr|auto-logout|board)$/, access: "staff" },
  { pattern: /^\/api\/attendance\//, access: "admin" },

  { pattern: /^\/api\/admin\/(fees|payments|club|settings)(\/|$)/, access: "clubAdmin" },
  // Sathiyan Finance: staff record loans and collections; reports, settings, edits and deletes are the owner's
  { pattern: /^\/api\/admin\/finance\/(settings|report)(\/|$)/, access: "admin" },
  { pattern: /^\/api\/admin\/finance\/(loans|entries)\/[^/]+$/, access: "admin", methods: ["PUT", "PATCH", "DELETE"] },
  { pattern: /^\/api\/admin\/finance\/borrowers\/[^/]+$/, access: "admin", methods: ["DELETE"] },
  { pattern: /^\/api\/admin\/finance(\/|$)/, access: "finance" },
  // Coaches see registrations and run bookings (the handlers hide amounts from them);
  // changing or deleting a registration is the owner's
  { pattern: /^\/api\/admin\/tournament-registrations(\/|$)/, access: "admin", methods: WRITE },
  { pattern: /^\/api\/admin\/(bookings|tournament-registrations|check-champid)(\/|$)/, access: "staff" },
  // The desk prefills a returning customer from their mobile; the customer book itself is the owner's
  { pattern: /^\/api\/admin\/customers\/lookup$/, access: "staff" },
  { pattern: /^\/api\/admin\/overview$/, access: "adminArea" },
  { pattern: /^\/api\/admin(\/|$)/, access: "admin" },
  // Players register themselves; reads stay public for the fixtures pages. A coach may enter
  // scores (match PUT — the handler limits a coach to score fields); creating, editing or
  // deleting tournaments, generating or reshuffling fixtures and adding or removing matches
  // is the owner's (handlers re-check the role)
  { pattern: /^\/api\/tournaments\/(public-register|[^/]+\/register)$/, access: "public" },
  { pattern: /^\/api\/tournaments\/[^/]+\/matches\/[^/]+$/, access: "staff", methods: ["PUT"] },
  { pattern: /^\/api\/matches-native\/[^/]+$/, access: "staff", methods: ["PUT"] },
  { pattern: /^\/api\/(tournaments|tournaments-native|players-native|matches-native)(\/|$)/, access: "admin", methods: WRITE },
  // Booking lookups expose customer contact details; payment proof goes through /api/payments
  { pattern: /^\/api\/bookings\/(?!simple-create$)[^/]+$/, access: "admin" },
  { pattern: /^\/api\/expenses(\/|$)/, access: "admin" },
  { pattern: /^\/api\/subscriptions(\/|$)/, access: "admin" },
  // Shop list and photos are public; changes are admin-only
  { pattern: /^\/api\/inventory(\/|$)/, access: "admin", methods: WRITE },

  // Fitness enrollments: public may enroll (POST), only admin reads/edits the list
  { pattern: /^\/api\/fitness-plans\/generate$/, access: "user" },
  { pattern: /^\/api\/fitness-plans\/[^/]+$/, access: "admin" },
  { pattern: /^\/api\/fitness-plans$/, access: "admin", methods: ["GET"] },

  // Performance board: the coach's overview is staff-only; a member's board checks ownership in the handler
  { pattern: /^\/api\/performance\/players$/, access: "staff" },
  { pattern: /^\/api\/performance(\/|$)/, access: "user" },
  // AI generation costs money per call — require a signed-in user
  { pattern: /^\/api\/coach(\/|$)/, access: "user" },
  { pattern: /^\/api\/user(\/|$)/, access: "user" },
];

const PAGE_RULES: Rule[] = [
  { pattern: /^\/admin\/?$/, access: "adminArea" },
  { pattern: /^\/admin\/(fees|payments|club|settings)(\/|$)/, access: "clubAdmin" },
  { pattern: /^\/admin\/finance\/settings(\/|$)/, access: "admin" },
  { pattern: /^\/admin\/finance(\/|$)/, access: "finance" },
  // Coach pages: bookings (no money), tournaments (scores only — the page hides set-up actions),
  // attendance, the check-in QR. The legacy tournament editors stay with the owner.
  { pattern: /^\/admin\/(manage|tournaments|tournament-registrations|attendance|universal-qr|performance)(\/|$)/, access: "staff" },
  { pattern: /^\/admin(\/|$)/, access: "admin" },
  { pattern: /^\/expenses(\/|$)/, access: "admin" },
  { pattern: /^\/subscription$/, access: "admin" },
  { pattern: /^\/coach\/(attendance|admin)(\/|$)/, access: "staff" },
  { pattern: /^\/(my-bookings|profile|review|s3\/enrolled|performance)(\/|$)/, access: "user" },
];

function findRule(rules: Rule[], pathname: string, method: string): Rule | undefined {
  return rules.find(
    (r) => r.pattern.test(pathname) && (!r.methods || r.methods.includes(method))
  );
}

function isAllowed(access: Access, role: string | undefined): boolean {
  if (!role) return false;
  if (access === "user") return true;
  if (access === "staff") return role === "admin" || role === "coach";
  if (access === "clubAdmin") return role === "admin" || role === "club_admin";
  if (access === "finance") return role === "admin" || role === "finance";
  if (access === "adminArea") return role === "admin" || role === "coach" || role === "club_admin" || role === "finance";
  return role === "admin";
}

interface Tenant {
  slug: string;
  /** Chosen by the preview cookie / ?club= on the main site, not by the host name */
  preview?: boolean;
  /** Value to store in the preview cookie with this response */
  setCookie?: string;
}

/**
 * The club this request is for: a club subdomain, else (on preview hosts, which include the main
 * site) the preview a visitor switched on with `?club=<slug>` on a PAGE, else Sathiyan.
 * `?club=` on an API call is that API's own parameter (the fee board and Verify payments send
 * the club they are listing) and never switches the site: it once did, so looking at a partner
 * club's fees turned the owner's whole site into that club's for a day and every Sathiyan page
 * (Book a slot, Bookings & members) went back to the home page.
 */
function resolveTenant(req: NextRequest, isApi: boolean): Tenant {
  const host = req.headers.get("host");
  const fromHost = tenantFromHost(host);
  if (fromHost) return { slug: fromHost };
  if (isPreviewHost(host)) {
    const wanted = isApi ? null : req.nextUrl.searchParams.get("club");
    if (wanted !== null) {
      const slug = wanted.toLowerCase() || DEFAULT_CLUB;
      if (isClubSlug(slug)) return { slug, preview: !isDefaultClub(slug), setCookie: slug };
    }
    const cookie = req.cookies.get(TENANT_COOKIE)?.value;
    if (cookie && isClubSlug(cookie) && !isDefaultClub(cookie)) return { slug: cookie, preview: true };
  }
  return { slug: DEFAULT_CLUB };
}

/**
 * A page the browser is really opening (address bar, reload, an ordinary link) — not the
 * router's own fetches, which also load pages ahead of a click. Next removes its router headers
 * before the middleware runs, so the browser's own headers tell the two apart.
 */
function isPageLoad(req: NextRequest): boolean {
  const dest = req.headers.get("sec-fetch-dest");
  if (dest) return dest === "document";
  return (req.headers.get("accept") || "").includes("text/html");
}

export async function middleware(req: NextRequest) {
  const { pathname } = req.nextUrl;
  const isApi = pathname.startsWith("/api/");
  let tenant = resolveTenant(req, isApi);

  // Partner-club sites only show the parts that work per club: everything else (court booking,
  // tournaments, shop, AI coach, the owner's pages) goes back to the club's home page.
  if (!isApi && !isDefaultClub(tenant.slug) && !isPartnerPage(pathname)) {
    if (!tenant.preview) return NextResponse.redirect(new URL("/", req.url));
    // On the main site a club is only being previewed, and Sathiyan's own pages must always
    // open: the page is served as Sathiyan's, and the preview ends when it is really opened
    // (a link followed inside the site is reloaded once by TenantProvider's PreviewSync).
    tenant = { slug: DEFAULT_CLUB, ...(isPageLoad(req) && { setCookie: DEFAULT_CLUB }) };
  }

  // Admins and club admins register members at the desk, many in a row from one phone
  const deskRegistration =
    pathname === "/api/register" &&
    ["admin", "club_admin"].includes(String((await getToken({ req, secret: process.env.NEXTAUTH_SECRET }))?.role || ""));

  if (isApi && !deskRegistration) {
    // counted under the caller's address and, when the caller sent its own forwarded-for
    // header, under the address the platform added (see clientKeys)
    let limited = false;
    let retryAfterSec = 0;
    for (const { key, room } of clientKeys(req.headers.get("x-forwarded-for"), req.ip)) {
      const result = checkRateLimit(pathname, req.method, key, room);
      if (result.limited) {
        limited = true;
        retryAfterSec = Math.max(retryAfterSec, result.retryAfterSec);
      }
    }
    if (limited) {
      return NextResponse.json(
        { success: false, error: "Too many requests. Please try again later." },
        { status: 429, headers: { "Retry-After": String(retryAfterSec) } }
      );
    }
  }

  // Pass the tenant to server components and route handlers
  const requestHeaders = new Headers(req.headers);
  requestHeaders.set(TENANT_HEADER, tenant.slug);
  const next = () => {
    const res = NextResponse.next({ request: { headers: requestHeaders } });
    if (tenant.setCookie) res.cookies.set(TENANT_COOKIE, tenant.setCookie, { path: "/", sameSite: "lax", maxAge: 60 * 60 * 24 });
    return res;
  };

  const rule = findRule(isApi ? API_RULES : PAGE_RULES, pathname, req.method);
  if (!rule || rule.access === "public") return next();

  const token = await getToken({ req, secret: process.env.NEXTAUTH_SECRET });
  // Signed-in users without a role are treated as customers
  const role = token ? ((token.role as string) || "customer") : undefined;
  // A club admin only manages the club whose site they are on
  const wrongClub = role === "club_admin" && String(token?.club || DEFAULT_CLUB) !== tenant.slug && !isDefaultClub(tenant.slug);

  if (isAllowed(rule.access, role) && !wrongClub) return next();

  if (isApi) {
    return NextResponse.json(
      { success: false, error: token ? "Forbidden" : "Authentication required" },
      { status: token ? 403 : 401 }
    );
  }

  const loginUrl = new URL("/auth/login", req.url);
  if (token) loginUrl.searchParams.set("error", "AccessDenied");
  else loginUrl.searchParams.set("callbackUrl", pathname);
  return NextResponse.redirect(loginUrl);
}

export const config = {
  // Every page and API (the tenant header must reach all of them); skip static files — but never
  // an API path: "/api/admin/users/<id>.json" looks like a file and once went round every rule
  // and limit here, straight to the handler.
  matcher: ["/((?!_next/static|_next/image|favicon.ico|.*\\.(?:png|jpg|jpeg|gif|svg|ico|webp|css|js|map|txt|xml|json|woff2?)$).*)", "/api/:path*"],
};
