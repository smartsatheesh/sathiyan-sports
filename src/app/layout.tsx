import "./globals.css";
import "./globals-tournament.css";
import "./navbar-responsive.css";
import { Suspense } from "react";
import type { Metadata } from "next";
import Providers from "./providers";
import Navbar from "./components/Navbar";
import ChatbotWidget from "./components/ChatbotWidget";
import { headers } from "next/headers";
import { getTenant, getTenantSlug } from "./lib/tenant.server";
import { tenantFromHost } from "./lib/tenant";
import { SITE_URL } from "./lib/site";

export const dynamic = "force-dynamic"; // the tenant comes from the request host

// Sathiyan's own metadata; a partner club's site gets its name and logo instead.
// The icons and the link-preview image are all cut from the current logo (public/sathiyanlogo.png):
// icon.png / apple-icon.png / app/favicon.ico (the emblem) and og-logo.jpg (1200×630, what WhatsApp
// shows beside a shared link such as a fee reminder's pay link). Regenerate them together when
// the logo changes.
const SITE_DESCRIPTION = "Sathiyan Multi-Sport Club: badminton, football and cricket coaching, memberships and court booking.";
const sathiyanMetadata: Metadata = {
  metadataBase: new URL(SITE_URL),
  title: "Sathiyan Sports",
  description: SITE_DESCRIPTION,
  icons: {
    icon: [{ url: "/icon.png", sizes: "512x512", type: "image/png" }],
    shortcut: [{ url: "/icon.png", type: "image/png" }],
    apple: [{ url: "/apple-icon.png", sizes: "180x180", type: "image/png" }],
  },
  openGraph: {
    title: "Sathiyan Sports",
    description: SITE_DESCRIPTION,
    siteName: "Sathiyan Sports",
    type: "website",
    images: [{ url: "/og-logo.jpg", width: 1200, height: 630, alt: "Sathiyan Multi-Sport Club" }],
  },
  twitter: { card: "summary_large_image", title: "Sathiyan Sports", description: SITE_DESCRIPTION, images: ["/og-logo.jpg"] },
  manifest: "/manifest.json",
};

export async function generateMetadata(): Promise<Metadata> {
  const tenant = await getTenant();
  if (tenant.isDefault) return sathiyanMetadata;
  const icon = tenant.logoUrl || "/club-logo.svg";
  return {
    title: { default: tenant.name, template: `%s · ${tenant.name}` },
    description: tenant.tagline || `${tenant.name}${tenant.city ? `, ${tenant.city}` : ""}: coaching programmes, memberships and easy UPI fee payments.`,
    icons: { icon: [{ url: icon }], shortcut: [{ url: icon }], apple: [{ url: icon }] },
  };
}

export default async function RootLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  const tenant = await getTenant();
  const favicon = tenant.isDefault ? "/icon.png" : tenant.logoUrl || "/club-logo.svg";
  // A partner club shown on the main site (a preview, not the club's own address): say so, with the way back
  const previewing = !tenant.isDefault && !tenantFromHost(headers().get("host"));
  return (
    <html lang="en">
      <head>
        <meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover" />
        
        {/* Additional favicon fallbacks for better browser compatibility */}
        <link rel="icon" href={favicon} type="image/png" />
        <link rel="shortcut icon" href={favicon} type="image/png" />
        <link rel="apple-touch-icon" href={tenant.isDefault ? "/apple-icon.png" : favicon} />
        
      </head>
      <body className="Arial">
        <Providers tenant={tenant} requested={getTenantSlug()}>
          {previewing && (
            <div data-testid="club-preview" style={{ background: "#111", color: "#fff", fontSize: 13, lineHeight: 1.4, padding: "6px 12px", textAlign: "center" }}>
              You are viewing {tenant.name} on the Sathiyan Sports site.{" "}
              <a href="/?club=sathiyan" style={{ color: "#ffc400", fontWeight: 700, whiteSpace: "nowrap" }}>Back to Sathiyan Sports</a>
            </div>
          )}
          <Navbar />
          <Suspense fallback={<div>Loading...</div>}>{children}</Suspense>
          {tenant.isDefault && <ChatbotWidget />}
        </Providers>
      </body>
    </html>
  );
}
