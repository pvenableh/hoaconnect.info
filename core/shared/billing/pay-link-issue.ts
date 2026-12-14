/**
 * Which pay link each household gets (docs/spec-pay-link.md §2.4, D-103). Pure:
 * the keys, the origin and the clock are passed in, and nothing is read or
 * written here. The app (`core/server/utils/pay-links.ts`) and the billing
 * worker, which has no Nuxt (`scripts/lib/pay-cta.ts`), both plan here, so a
 * reminder from either carries the same link and code.
 */
import { randomUUID } from "node:crypto";
import { featureOn } from "../finance/levels";
import { formatPayCode, payCodeHash, payLinkCode, payLinkExpiry, signPayToken } from "./pay-link-token";

export type PayLinkSource = "email" | "statement" | "letter" | "staff";

export interface IssuedPayLink {
  memberId: string;
  linkId: string;
  url: string;
  shortUrl: string;
  /** Printed form, `K7M2-QX9R-4T`. */
  code: string;
  expiresAt: string;
}

/** A live link is reused while it has at least this long left (D-103). */
export const REUSE_MIN_LEFT_MS = 30 * 86_400_000;

export const payLinkUrlAt = (origin: string, token: string): string => `${origin}/pay/${token}`;
export const payLinkShortUrlAt = (origin: string, code: string): string => `${origin}/p/${formatPayCode(code)}`;

/** The households' links that may be reused: unrevoked, with 30 days left. One read. */
export function livePayLinksSpec(orgId: string, memberIds: string[], now: Date, minLeftMs: number = REUSE_MIN_LEFT_MS) {
  return {
    collection: "pay_links",
    filter: {
      _and: [
        { organization: { _eq: orgId } },
        { member: { _in: memberIds } },
        { revoked_at: { _null: true } },
        { expires_at: { _gt: new Date(now.getTime() + minLeftMs).toISOString() } },
      ],
    },
    fields: ["id", "member", "expires_at", "date_created", "sent_count"],
    sort: ["-expires_at"],
    limit: -1,
  };
}

export interface PayLinkOrgFacts {
  is_demo?: boolean | null;
  modules?: unknown;
  stripe_connect_account_id?: string | null;
  connect_charges_enabled?: boolean | null;
}

/**
 * May this community send pay links at all? Not when it is missing, demo, at
 * the Records level, has payments or pay links off, is led by QuickBooks, or
 * has no live connected account. Its emails then keep the `/payments` button.
 */
export function orgSendsPayLinks(org: PayLinkOrgFacts | null | undefined, quickbooksLeads: boolean): boolean {
  if (!org || quickbooksLeads || org.is_demo === true) return false;
  if (!featureOn(org.modules, "pay_links") || !featureOn(org.modules, "payments")) return false;
  return !!org.stripe_connect_account_id && org.connect_charges_enabled === true;
}

const memberOf = (v: unknown): string => String(v && typeof v === "object" ? (v as { id?: unknown }).id : v);

export interface PlannedPayLinks {
  links: Map<string, IssuedPayLink | null>;
  /** The `pay_links` rows to create, in one write. */
  rows: Array<Record<string, unknown>>;
  /** Reused links sent again: their new `sent_count` (§2.7, +1 per send), in one batched update. */
  bumps: Array<{ id: string; sent_count: number }>;
}

/**
 * Reuse each eligible household's newest live link, or plan a new one. A
 * household not in `eligible` (inactive or archived) gets null.
 */
export function planPayLinks(input: {
  orgId: string;
  memberIds: string[];
  eligible: ReadonlySet<string>;
  /** The rows of `livePayLinksSpec`, newest expiry first. */
  live: ReadonlyArray<{ id: unknown; member: unknown; expires_at: string; sent_count?: unknown }>;
  key: Buffer;
  origin: string;
  source: PayLinkSource;
  now: Date;
}): PlannedPayLinks {
  const { orgId, key, origin, source, now } = input;
  const newest = new Map<string, { id: unknown; expires_at: string; sent_count?: unknown }>();
  for (const l of input.live) {
    const m = memberOf(l.member);
    if (!newest.has(m)) newest.set(m, l);
  }
  const answer = (memberId: string, linkId: string, exp: number): IssuedPayLink => {
    const code = payLinkCode(linkId, key);
    return {
      memberId,
      linkId,
      url: payLinkUrlAt(origin, signPayToken({ linkId, exp }, key)),
      shortUrl: payLinkShortUrlAt(origin, code),
      code: formatPayCode(code),
      expiresAt: new Date(exp * 1000).toISOString(),
    };
  };
  const links = new Map<string, IssuedPayLink | null>();
  const rows: Array<Record<string, unknown>> = [];
  const bumps: Array<{ id: string; sent_count: number }> = [];
  for (const memberId of new Set(input.memberIds)) {
    if (!input.eligible.has(memberId)) {
      links.set(memberId, null);
      continue;
    }
    const reuse = newest.get(memberId);
    if (reuse) {
      // Staff copying a link is not a send.
      if (source !== "staff") bumps.push({ id: String(reuse.id), sent_count: (Number(reuse.sent_count) || 0) + 1 });
      links.set(memberId, answer(memberId, String(reuse.id), Math.floor(new Date(reuse.expires_at).getTime() / 1000)));
      continue;
    }
    const linkId = randomUUID();
    const exp = payLinkExpiry(now);
    rows.push({
      id: linkId,
      organization: orgId,
      member: memberId,
      code_hash: payCodeHash(payLinkCode(linkId, key), key),
      source,
      expires_at: new Date(exp * 1000).toISOString(),
      sent_count: source === "staff" ? 0 : 1,
    });
    links.set(memberId, answer(memberId, linkId, exp));
  }
  return { links, rows, bumps };
}
