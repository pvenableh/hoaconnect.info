/**
 * The icon links at the foot of a letter from the board: the member pages a
 * reader is likeliest to want next, each only while its part of the app is on
 * for the community (the same rule as the menu, `featureOn`). Pure.
 */
import { featureOn } from "../finance/levels";

export interface EmailQuickLink {
  /** The icon's address: a PNG drawn by scripts/build-email-icons.ts (mail apps do not draw SVG). */
  iconUrl: string;
  label: string;
  /** The label on a phone, when the full one is long: the end of `label`. */
  shortLabel?: string;
  href: string;
}

const LINKS = [
  { feature: "requests", icon: "request", label: "Make a request", shortLabel: "Request", path: "/requests?new=request" },
  { feature: "meetings", icon: "meetings", label: "Meetings", path: "/meetings" },
  { feature: "documents", icon: "documents", label: "Documents", path: "/documents" },
  { feature: "payments", icon: "payments", label: "Payments", path: "/payments" },
] as const;

export function emailQuickLinks(org: { slug?: string | null; modules?: unknown }, appUrl: string): EmailQuickLink[] {
  const base = appUrl.replace(/\/+$/, "");
  if (!base || !org.slug) return [];
  return LINKS.filter((l) => featureOn(org.modules, l.feature)).map((l) => ({
    ...("shortLabel" in l ? { shortLabel: l.shortLabel } : {}),
    iconUrl: `${base}/images/email/${l.icon}.png`, label: l.label, href: `${base}/${org.slug}${l.path}` }));
}
