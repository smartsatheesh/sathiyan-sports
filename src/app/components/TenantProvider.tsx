"use client";

import React, { createContext, useContext, useEffect } from "react";
import { usePathname } from "next/navigation";
import { isDefaultClub, PublicClub } from "../lib/clubs";
import { isPartnerPage, isPreviewHost, previewSlugIn, TENANT_COOKIE } from "../lib/tenant";

const TenantContext = createContext<PublicClub | null>(null);

const RELOADED = "tenant-reloaded";

/**
 * On the main site a partner club can be previewed (`?club=<slug>`, kept in a cookie). The
 * header, colours and menu are drawn once per full page load, so a link that switches the
 * preview on or off without one would leave the other club's look on screen while the data
 * already belongs to the new one. This reloads the page once when that happens, and whenever
 * a Sathiyan-only page is opened during a preview (the server ends the preview on that load).
 * A club's own subdomain is never touched: there the host name decides.
 */
function PreviewSync({ tenant, requested }: { tenant: PublicClub; requested: string }) {
  const pathname = usePathname() || "/";
  useEffect(() => {
    if (!isPreviewHost(window.location.host)) return;
    try {
      let cookie = previewSlugIn(document.cookie);
      const shown = tenant.isDefault ? "" : tenant.slug;
      // the cookie names a club that does not exist (the page already shows Sathiyan): drop it
      if (cookie && tenant.isDefault && cookie === requested) {
        document.cookie = `${TENANT_COOKIE}=; Max-Age=0; path=/`;
        cookie = "";
      }
      const stale = cookie !== shown || (!!cookie && !isPartnerPage(pathname));
      if (!stale) {
        window.sessionStorage.removeItem(RELOADED);
        return;
      }
      const mark = `${cookie}|${shown}|${pathname}`;
      if (window.sessionStorage.getItem(RELOADED) === mark) return; // tried once already: never loop
      window.sessionStorage.setItem(RELOADED, mark);
      window.location.reload();
    } catch {
      // no cookie or storage access: leave the page as it is
    }
  }, [pathname, tenant, requested]);
  return null;
}

/**
 * Makes the current club (from the host name, resolved in the root layout) available to client
 * components. `requested` is the club the request asked for, which differs from `tenant` only
 * when no such club exists.
 */
export default function TenantProvider({ tenant, requested, children }: { tenant: PublicClub; requested?: string; children: React.ReactNode }) {
  return (
    <TenantContext.Provider value={tenant}>
      <PreviewSync tenant={tenant} requested={isDefaultClub(requested) ? "" : String(requested)} />
      {children}
    </TenantContext.Provider>
  );
}

/** The club this site is showing. `isDefault` is true on Sathiyan's own site. */
export function useTenant(): PublicClub {
  const t = useContext(TenantContext);
  if (!t) throw new Error("useTenant must be used inside TenantProvider");
  return t;
}
