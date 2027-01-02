// server/utils/public-org.ts
// What a community's record says to someone who is not signed in.
//
// GET /api/hoa/find and /api/hoa/by-slug answer anyone who knows a slug. They
// used to read `hoa_organizations` with "*" (and settings.*, hero.*, …), which
// handed every visitor the Stripe customer / subscription / Connect ids, the
// billing account, dues and late-fee settings, payment instructions, inquiry
// routing, the library root folder, user_created/user_updated, and every
// block_settings column (from_email, the SendGrid domain and its DNS, reminder
// settings…). This is the list of what the public readers actually read; a
// field joins it only when a page that renders without a session needs it.
//
// Who reads it (trace these before adding or removing anything):
//  - the public landing: app/pages/[slug]/index.vue, app/pages/index.vue,
//    app/components/Org/PublicLanding.vue and Org/Landing/* (+ useLandingNav);
//  - [slug]/request-join, [slug]/signup, [slug]/board: id, name, logo;
//  - useActiveHoa → Nav, AuthShell, useOrgBranding (head/favicon), useModules
//    (`modules`), useChannelAccess / useCurrentDomainAccess / payments (`id`);
//  - the admin site preview, which renders the same landing.
//
// Kept although they describe the account rather than the community, because
// the landing decides what to show from them: `is_free_account` and
// `subscription_status` (the "This account has expired" hero), `maintenance_mode`
// ("under construction"), `modules` (which locked portal links the public nav
// lists), `show_board`, `external_url` (send visitors to the community's own site).
//
// `settings.id` and `hero.id` are row keys, not content: a key lets nobody read a
// row Directus would not already show them (the public role reads neither table).
// They stay public because the site builder saves onto them, and if its admin
// check ever disagreed with the server's, a missing `settings.id` would make it
// create a blank settings row and point the community at it — dropping its
// logo, colours and email sender setup.
import type { QueryFields } from "@directus/sdk";
import type { Schema, HoaOrganization } from "#core/types/directus";
import type { ReadSpec } from "#core/server/utils/directus-graphql";
import { phoneAddonsOf } from "#core/shared/phone/addons";

export const PUBLIC_ORG_FIELDS = [
  "id",
  "slug",
  "name",
  // The public footer's copyright line.
  "legal_name",
  "type",
  "street_address",
  "city",
  "state",
  "zip",
  "phone",
  "email",
  "member_count",
  "show_board",
  // A nav switch like show_board: the owners' Finances row hides when it is false. The route's 403 is the gate.
  "owners_see_finances",
  // Likewise: at the Records level owners have Finances only once the board typed a month.
  "month_totals_on",
  "maintenance_mode",
  "modules",
  // Read so toPublicOrg can answer `locked_keys`; the reasons never leave the server.
  "feature_locks",
  "external_url",
  "is_free_account",
  "subscription_status",
  {
    logo: ["id"],
    amenities: ["id", "title", "icon", "description"],
    hero: ["id", "title", "subtitle", { background_image: ["id"], foreground_image: ["id"] }],
    // Never "*" here: block_settings also holds the email sender (from_email,
    // email_domain, its DNS), reminder settings and the email footer.
    settings: [
      "id",
      "title",
      "app_name",
      "description",
      "theme",
      "colors",
      "seo",
      "landing",
      { logo: ["id", "type"], icon: ["id"], header_image: ["id"] },
    ],
  },
] as QueryFields<Schema, HoaOrganization>;

/**
 * The phone line's one public fact (docs/spec-phone-line.md §14.10): the number,
 * and only while the line is `active`, the add-on is on and the community chose
 * to show it. The read names the line's number and the add-on map; the answer
 * carries the number alone, so neither the add-on map, the SID nor any other
 * field of the line can reach a visitor.
 */
export const phoneLineSpec = (community: unknown): ReadSpec => ({
  collection: "phone_lines",
  filter: { _and: [{ organization: community }, { state: { _eq: "active" } }, { show_on_site: { _eq: true } }] } as any,
  fields: ["state", "show_on_site", "phone_number", "organization.active_addons"],
  limit: 1,
});

/** The number to show, from a row read with `phoneLineSpec`; null in every other case. The conditions are checked again here. */
export function publicPhoneNumber(rows: unknown): string | null {
  const row = Array.isArray(rows) ? (rows[0] as Record<string, any> | undefined) : undefined;
  if (!row || row.state !== "active" || row.show_on_site !== true) return null;
  const number = typeof row.phone_number === "string" ? row.phone_number : "";
  if (!/^\+[1-9]\d{7,14}$/.test(number)) return null;
  return phoneAddonsOf(row.organization?.active_addons).phone_line ? number : null;
}

/** SDK-style fields (strings and `{ relation: [...] }`) as REST's dotted paths, in order. */
export function fieldPaths(fields: readonly unknown[], prefix = ""): string[] {
  const out: string[] = [];
  for (const f of fields) {
    if (typeof f === "string") out.push(prefix + f);
    else if (f && typeof f === "object") {
      for (const [k, v] of Object.entries(f)) out.push(...fieldPaths(v as unknown[], `${prefix}${k}.`));
    }
  }
  return out;
}

/** PUBLIC_ORG_FIELDS as dotted paths, for readItemsBatch. */
export const PUBLIC_ORG_FIELD_PATHS = fieldPaths(PUBLIC_ORG_FIELDS as unknown[]);

/**
 * What only an admin of the community gets on top of the public shape — the
 * site builder (app/components/pages/LandingBuilderPage.vue) reads them:
 *  - `folder`, the library root its image uploads go into;
 *  - `settings.landing` as stored, i.e. with the inquiry recipient it edits;
 *  - `settings.date_updated`, the stamp the builder sends back so a stale save is caught;
 *  - `launched_at`, which picks the admin's nav: Setup until Go live, then the hubs.
 */
export const ORG_ADMIN_EXTRA_FIELDS = ["folder", "launched_at", { settings: ["landing", "date_updated"] }] as QueryFields<
  Schema,
  HoaOrganization
>;

/**
 * settings.landing is one JSON column, so Directus cannot leave part of it out.
 * Everything in it is page content the landing renders, except who receives the
 * inquiry form: `inquiry.email` (an address) or `inquiry.user` (a user id). The
 * landing reads only `inquiry.enabled`; the inquiry route looks the recipient
 * up on the server.
 */
export function redactLandingForPublic(landing: unknown): unknown {
  if (landing == null) return landing;
  // The landing treats anything that isn't an object as "use the defaults".
  if (typeof landing !== "object" || Array.isArray(landing)) return null;
  const { inquiry, ...rest } = landing as Record<string, any>;
  if (inquiry === undefined) return rest;
  return {
    ...rest,
    inquiry: inquiry && typeof inquiry === "object" ? { enabled: inquiry.enabled } : inquiry,
  };
}

/** The keys an operator has locked, from a stored `feature_locks` map. */
export function lockedKeysOf(locks: unknown): string[] {
  if (!locks || typeof locks !== "object" || Array.isArray(locks)) return [];
  return Object.entries(locks as Record<string, unknown>)
    .filter(([, v]) => v && typeof v === "object")
    .map(([k]) => k);
}

/** The public shape of a row read with PUBLIC_ORG_FIELDS. */
export function toPublicOrg<T extends Record<string, any>>(org: T): T {
  // Operator locks reach the browser as keys only (spec 6f, Q5): the reason text
  // is for org admins. `feature_locks` joins PUBLIC_ORG_FIELDS when P3b's schema
  // script has created the column; until then there is nothing to read.
  if (org && "feature_locks" in org) {
    const { feature_locks, ...rest } = org as Record<string, any>;
    org = { ...rest, locked_keys: lockedKeysOf(feature_locks) } as unknown as T;
  }
  const settings = org?.settings;
  if (!settings || typeof settings !== "object" || !("landing" in settings)) return org;
  return { ...org, settings: { ...settings, landing: redactLandingForPublic(settings.landing) } };
}

/** ORG_ADMIN_EXTRA_FIELDS as dotted paths, for readItemsBatch. */
export const ORG_ADMIN_EXTRA_FIELD_PATHS = fieldPaths(ORG_ADMIN_EXTRA_FIELDS as unknown[]);

/**
 * Put the admin-only fields (a row read with ORG_ADMIN_EXTRA_FIELDS) onto a
 * public-shaped org (mutates it). No row, no change: the answer then stays
 * the public one, which the site builder will not save.
 */
export function applyOrgAdminExtras(org: Record<string, any>, extra: Record<string, any> | null | undefined): void {
  if (!extra) return;
  org.folder = extra.folder ?? null;
  // Setting up or running: the admin's nav picks its layout from it (useNavContext).
  org.launched_at = extra.launched_at ?? null;
  const extraSettings = extra.settings;
  if (extraSettings && typeof extraSettings === "object") {
    org.settings = {
      ...(org.settings && typeof org.settings === "object" ? org.settings : {}),
      landing: extraSettings.landing ?? null,
      date_updated: extraSettings.date_updated ?? null,
    };
  }
  // The site builder saves only an answer carrying this: anything else has the
  // public, redacted landing, and saving it would erase the inquiry recipient.
  org.admin_view = true;
}

/**
 * The building widget's unit count and owner-occupancy, from the community's
 * non-archived units counted by `occupancy` ({ occupancy, count } rows). A
 * unit count describes a building better than the denormalized member_count.
 */
export function unitStatsFrom(groups: ReadonlyArray<{ occupancy?: unknown; count?: unknown }>) {
  let total = 0;
  let ownerOccupied = 0;
  for (const g of groups) {
    const n = Number(g?.count ?? 0) || 0;
    total += n;
    if (g?.occupancy === "owner") ownerOccupied += n;
  }
  return total
    ? {
        total,
        owner_occupied: ownerOccupied,
        // Only meaningful once somebody has actually recorded occupancy.
        ownership_pct: ownerOccupied ? Math.round((ownerOccupied / total) * 100) : null,
      }
    : null;
}

/**
 * How much a community communicates, from its sent emails' `sent_at` (oldest
 * first): how many, since when, and roughly how often. A count and a cadence
 * only — nothing a visitor could read.
 */
export function announcementStatsFrom(emails: ReadonlyArray<{ sent_at?: unknown }>) {
  const sent = emails
    .map((e) => (e?.sent_at ? new Date(e.sent_at as string) : null))
    .filter((d: Date | null): d is Date => !!d && !Number.isNaN(d.getTime()));
  if (!sent.length) return null;
  const first = sent[0]!;
  const last = sent[sent.length - 1]!;
  // Inclusive month span, so a single month reads as 1 rather than 0 and the
  // average never divides by zero.
  const months = Math.max(
    1,
    (last.getFullYear() - first.getFullYear()) * 12 + (last.getMonth() - first.getMonth()) + 1
  );
  return {
    total: sent.length,
    since: first.toISOString(),
    avg_per_month: Math.round((sent.length / months) * 10) / 10,
  };
}
