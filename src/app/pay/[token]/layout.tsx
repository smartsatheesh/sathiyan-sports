import type { Metadata } from "next";
import { getTenant } from "@/app/lib/tenant.server";

// The pay link travels in WhatsApp fee reminders, so its link preview matters: the club's name,
// a line saying what the link is for, and the current logo (Sathiyan's comes from the root
// layout's Open Graph image; a partner club shows its own).
export async function generateMetadata(): Promise<Metadata> {
  const tenant = await getTenant();
  const name = tenant.isDefault ? "Sathiyan Sports" : tenant.name;
  const title = `Pay your fee · ${name}`;
  const description = `Pay your ${name} membership or coaching fee by UPI in a minute.`;
  return {
    title,
    description,
    robots: { index: false, follow: false },
    openGraph: {
      title,
      description,
      siteName: name,
      type: "website",
      ...(tenant.isDefault
        ? { images: [{ url: "/og-logo.jpg", width: 1200, height: 630, alt: "Sathiyan Multi-Sport Club" }] }
        : tenant.logoUrl
          ? { images: [{ url: tenant.logoUrl, alt: name }] }
          : {}),
    },
  };
}

export default function PayLayout({ children }: { children: React.ReactNode }) {
  return children;
}
