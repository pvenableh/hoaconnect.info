/**
 * The billing worker's pay links (docs/spec-pay-link.md §8.1). The worker has
 * no Nuxt, so it cannot call `issuePayLinks`; it plans with the same pure
 * functions (core/shared/billing/pay-link-issue.ts), from the community and
 * members it has already read. One `pay_links` read and one write per list of
 * households, remembered for the rest of the community's run, so a household
 * told twice in one morning carries one link.
 *
 * A dry run reads but writes nothing. No URL is ever logged (§1 rule 10):
 * `describe` names the link by its row id.
 */
import { livePayLinksSpec, orgSendsPayLinks, planPayLinks, type PayLinkOrgFacts } from "../../core/shared/billing/pay-link-issue";

export interface WorkerPayLink {
  url: string;
  linkId: string;
  /** Planned in this run, not yet in the database on a dry run. */
  isNew: boolean;
}

export interface WorkerPayLinksDeps {
  /** One `pay_links` read, from `livePayLinksSpec`. */
  readLinks(spec: ReturnType<typeof livePayLinksSpec>): Promise<any[]>;
  /** One batched create. */
  createLinks(rows: Array<Record<string, unknown>>): Promise<unknown>;
  /** One batched update: reused links' new `sent_count` (§2.7). */
  bumpLinks?(rows: Array<{ id: string; sent_count: number }>): Promise<unknown>;
  warn(line: string): void;
}

export interface WorkerPayLinksInput {
  orgId: string;
  org: PayLinkOrgFacts;
  quickbooksLeads: boolean;
  /** Members who may get a new link: the active ones. */
  eligible: ReadonlySet<string>;
  /** `PAY_LINK_SECRET`'s keys, current first; empty means links are off. */
  keys: Buffer[];
  /** `APP_URL`; empty means links are off. */
  origin: string;
  dryRun: boolean;
  now?: Date;
}

export interface WorkerPayLinks {
  /** The households that get a link; the rest keep `/payments`. Never throws. */
  for(memberIds: string[]): Promise<Map<string, WorkerPayLink>>;
}

export function workerPayLinks(input: WorkerPayLinksInput, deps: WorkerPayLinksDeps): WorkerPayLinks {
  const origin = input.origin.replace(/\/+$/, "");
  const on = !!(input.keys.length && origin && orgSendsPayLinks(input.org, input.quickbooksLeads));
  const known = new Map<string, WorkerPayLink | null>();
  return {
    async for(memberIds) {
      const ids = [...new Set(memberIds.filter(Boolean))];
      const unknown = on ? ids.filter((id) => !known.has(id) && input.eligible.has(id)) : [];
      if (unknown.length) {
        try {
          const now = input.now ?? new Date();
          const live = await deps.readLinks(livePayLinksSpec(input.orgId, unknown, now));
          const { links, rows, bumps } = planPayLinks({ orgId: input.orgId, memberIds: unknown, eligible: input.eligible, live, key: input.keys[0]!, origin, source: "email", now });
          if (rows.length && !input.dryRun) await deps.createLinks(rows);
          if (bumps.length && !input.dryRun && deps.bumpLinks) await deps.bumpLinks(bumps).catch((e) => deps.warn(`   pay link sent_count not counted: ${(e as Error).message}`));
          const made = new Set(rows.map((r) => r.id as string));
          for (const id of unknown) {
            const l = links.get(id);
            known.set(id, l ? { url: l.url, linkId: l.linkId, isNew: made.has(l.linkId) } : null);
          }
        } catch (e) {
          deps.warn(`   pay links unavailable, emails link to /payments: ${(e as Error).message}`);
        }
      }
      return new Map(ids.flatMap((id) => (known.get(id) ? [[id, known.get(id)!] as const] : [])));
    },
  };
}

/** What a dry run says a button opens. */
export const describePayLink = (link: WorkerPayLink | undefined): string =>
  !link ? "/payments" : link.isNew ? "a new pay link" : `pay link ${link.linkId}`;

/** The reminder email's button. No address at all (no `APP_URL`) means no button. */
export function reminderButton(link: WorkerPayLink | undefined, paymentsUrl: string, esc: (s: string) => string): string {
  const href = link?.url || paymentsUrl;
  return href
    ? `<p style="margin:24px 0 4px"><a href="${esc(href)}" style="display:inline-block;background:#111827;color:#fff;text-decoration:none;padding:12px 24px;border-radius:9999px;font-weight:600;font-size:15px">Pay now</a></p>`
    : "";
}

/** The autopay notices that ask the owner to pay (§8.1): failed and over the limit. The 10-day and 3-day ones do not. */
export const autopayNoticeAsksToPay = (kind: string): boolean => kind !== "ten_day" && kind !== "three_day";
