"use client";

import { useEffect, useState } from "react";
import { useSession } from "next-auth/react";
import { DEFAULT_SETTINGS, SiteSettings, withDefaults } from "@/app/lib/pricing";

// One fetch per page load, shared by every component that needs prices or UPI details.
let pending: Promise<SiteSettings> | null = null;
let loaded: SiteSettings | null = null;
// The owner's copy also carries the Money settings (people, categories, reserve cash), which the
// public answer leaves out; it comes from the admin route once the owner's session is known.
let ownerPending: Promise<SiteSettings> | null = null;
let ownerLoaded: SiteSettings | null = null;

function fetchSettings(): Promise<SiteSettings> {
  if (!pending) {
    pending = fetch("/api/settings")
      .then((r) => r.json())
      .then((d) => (loaded = withDefaults(d?.settings)))
      .catch(() => {
        pending = null; // retry on next mount
        return DEFAULT_SETTINGS;
      });
  }
  return pending;
}

function fetchOwnerSettings(): Promise<SiteSettings | null> {
  if (!ownerPending) {
    ownerPending = fetch("/api/admin/settings")
      .then((r) => r.json())
      .then((d) => {
        if (!d?.success || !d.settings) throw new Error("no owner settings");
        return (ownerLoaded = withDefaults(d.settings));
      })
      .catch(() => {
        ownerPending = null; // retry on next mount
        return null as unknown as SiteSettings;
      });
  }
  return ownerPending;
}

/** Call after the admin saves settings so open pages pick up the new values. */
export function invalidateSiteSettings(next?: SiteSettings) {
  // the saved document is the owner's copy; everyone else's is fetched again
  ownerLoaded = next ?? null;
  ownerPending = next ? Promise.resolve(next) : null;
  loaded = next ?? null;
  pending = next ? Promise.resolve(next) : null;
}

export function useSiteSettings(): { settings: SiteSettings; loading: boolean } {
  const { data: session } = useSession();
  const owner = session?.user?.role === "admin";
  const [settings, setSettings] = useState<SiteSettings>((owner && ownerLoaded) || loaded || DEFAULT_SETTINGS);
  const [loading, setLoading] = useState(!loaded && !(owner && ownerLoaded));

  useEffect(() => {
    let active = true;
    fetchSettings().then((s) => {
      // the owner's fuller copy, once it is in, is never replaced by the public one
      if (active) {
        setSettings((current) => (owner && ownerLoaded && current === ownerLoaded ? current : (owner && ownerLoaded) || s));
        setLoading(false);
      }
    });
    if (owner) {
      fetchOwnerSettings().then((s) => {
        if (active && s) {
          setSettings(s);
          setLoading(false);
        }
      });
    }
    return () => {
      active = false;
    };
  }, [owner]);

  return { settings, loading };
}
