// What an admin pastes, turned into what the builder stores: lines into list
// items, and a listing's address into a named card.

import type { ListingType } from "../utils/landing";

const MARKER = /^\s*(?:[•●▪◦‣·]\s*|[-*–]\s+)/;

/** Is this a line someone typed as a bullet? A "-" or "*" needs a space after it ("-5°" and "**bold**" are words). */
export const isBulletLine = (line: string) => MARKER.test(line) && line.replace(MARKER, "").trim() !== "";

/** One item per line that says something, without its bullet. */
export function linesToItems(text: string): string[] {
  return text
    .split(/\r\n|\r|\n/)
    .map((l) => l.replace(MARKER, "").trim())
    .filter((l) => l && !/^[-*•–]+$/.test(l));
}

/**
 * The bulleted lines of a body, and the body without them. Null when there are
 * fewer than two, since one dash is not a list.
 */
export function pullBullets(body: string | null | undefined): { body: string; items: string[] } | null {
  const lines = (body ?? "").split(/\r\n|\r|\n/);
  const bullets = lines.filter(isBulletLine);
  if (bullets.length < 2) return null;
  return {
    items: linesToItems(bullets.join("\n")),
    body: lines
      .filter((l) => !isBulletLine(l))
      .join("\n")
      .replace(/\n{3,}/g, "\n\n")
      .trim(),
  };
}

/** "Rooftop pool: heated all year" as a title and its text; null when the line is one thought. */
export function splitLead(line: string): { title: string; text: string } | null {
  const m = /^(.{2,48}?)(?::\s+|\s+[-–—]\s+)(\S.*)$/.exec(line.trim());
  return m ? { title: m[1]!.trim(), text: m[2]!.trim() } : null;
}

export interface PastedListing {
  url: string;
  title: string;
  description: string;
  icon: string;
  type: ListingType;
  /** False when the site is not one we know: the name is only its address. */
  known: boolean;
}

// Bare icon names, as in ./icons.
const PORTALS: { host: string; title: string; description: string; icon: string; rent?: boolean }[] = [
  { host: "zillow.com", title: "Zillow", description: "Homes for sale and rent, with prices and photos", icon: "house" },
  { host: "redfin.com", title: "Redfin", description: "Current listings and recent sales in the building", icon: "chart-column" },
  { host: "trulia.com", title: "Trulia", description: "Listings and a look at the neighborhood", icon: "map-pin" },
  { host: "realtor.com", title: "Realtor.com", description: "Homes for sale from local agents", icon: "badge-dollar-sign" },
  { host: "apartments.com", title: "Apartments.com", description: "Homes available to rent", icon: "key-round", rent: true },
  { host: "streeteasy.com", title: "StreetEasy", description: "Sales and rentals in the building", icon: "building-2" },
];

/** A pasted listing address as a card, or null when it is not a web address. */
export function listingFromUrl(input: string): PastedListing | null {
  const raw = input.trim();
  if (!raw || /\s/.test(raw)) return null;
  let u: URL;
  try {
    u = new URL(/^[a-z][a-z0-9+.-]*:/i.test(raw) ? raw : `https://${raw}`);
  } catch {
    return null;
  }
  if (!/^https?:$/.test(u.protocol) || !/\.[a-z]{2,}$/i.test(u.hostname) || u.username) return null;
  const host = u.hostname.toLowerCase().replace(/^www\./, "");
  const portal = PORTALS.find((p) => host === p.host || host.endsWith(`.${p.host}`));
  const rent = portal?.rent || /(^|[/_-])(for-rent|rent|rentals?)([/_-]|$)/i.test(u.pathname);
  return {
    url: u.href,
    title: portal?.title ?? host,
    description: portal?.description ?? "",
    icon: `lucide:${portal?.icon ?? "house"}`,
    type: rent ? "rental" : "sale",
    known: !!portal,
  };
}
