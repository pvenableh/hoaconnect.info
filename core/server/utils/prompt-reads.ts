/**
 * The facts behind the suggested prompts (docs/plan-ai-access.md §3.5), for
 * GET /api/ai/prompts and /api/ai/suggestions.
 *
 * Two requests (Directus reads serialize): the caller's standing, then every
 * fact their prompts may use as ONE batch. A read their role cannot use is not
 * in the batch at all (`promptReads`).
 */
import type { H3Event } from "h3";
import { readItems } from "@directus/sdk";
import {
  openRequestScope,
  promptReads,
  promptsFor,
  type AiPrompt,
  type PromptFacts,
  type PromptRole,
} from "#core/shared/ai/prompts";
import { setupIssues } from "#core/shared/home/setup-health";
import { featureIsOn } from "#core/shared/features/feature-state";
import { meetingVisibleTo } from "#core/shared/meetings/audience";
import { OPEN_CHARGE_STATUSES } from "#core/shared/money/member-balance";
import { pastDueOf } from "#core/shared/reporting/ledger";
import { localIsoDate, orgTimeZone } from "#core/shared/org-timezone";
import type { AudienceResidency } from "#core/shared/audience/reach";
import { ANNOUNCEMENT_TYPES, mayReadEmail } from "#core/shared/search";
import { searchViewerFrom } from "#core/shared/search/viewer";
import { entitlementFields } from "#core/shared/utils/entitlement";
import type { ReadSpec } from "./directus-graphql";
import { leadFilter } from "./quickbooks";
import { getRoleContextWith, resolveCapabilities } from "./role-context";

const DAY = 86_400_000;

/** The community facts every member's prompts are built from. */
function communitySpecs(orgId: string, userId: string, now: Date): Record<string, ReadSpec> {
  const org = { organization: { _eq: orgId } };
  return {
    pr_org: { collection: "hoa_organizations", filter: { id: { _eq: orgId } }, fields: ["modules", "feature_locks", "timezone"], limit: 1 },
    pr_meetings: {
      collection: "hoa_meetings",
      filter: { _and: [org, { is_published: { _eq: true } }, { meeting_date: { _gte: new Date(now.getTime() - DAY).toISOString() } }] },
      fields: ["title", "status", "meeting_date", "is_published", "target_audience"],
      sort: ["meeting_date"],
      limit: 10,
    },
    pr_rules: { collection: "hoa_governance", filter: { ...org, status: { _eq: "published" } }, fields: ["title"], limit: 1 },
    pr_emails: {
      collection: "hoa_emails",
      filter: { _and: [org, { status: { _eq: "sent" } }, { email_type: { _in: ANNOUNCEMENT_TYPES } }] },
      fields: ["id", "subject", "web_slug", "visibility", "recipient_filter"],
      sort: ["-sent_at"],
      limit: 10,
    },
    // Which restricted emails were delivered to the caller.
    pr_delivered: {
      collection: "hoa_email_recipients",
      filter: { member: { user: { _eq: userId }, organization: { _eq: orgId } } },
      fields: ["email"],
      limit: -1,
    },
  };
}

/** The reads this caller's role may use, and no others. */
export function roleSpecs(
  orgId: string,
  role: PromptRole,
  reads: ReturnType<typeof promptReads>,
  now: Date,
  withDocs: boolean,
): Record<string, ReadSpec> {
  const org = { organization: { _eq: orgId } };
  const today = now.toISOString().slice(0, 10);
  const specs: Record<string, ReadSpec> = {};
  if (reads.has("pastDue")) {
    specs.pr_past_due = {
      collection: "payment_requests",
      filter: {
        _and: [org, { status: { _in: [...OPEN_CHARGE_STATUSES] } }, { due_date: { _lte: today } }, { amount_remaining: { _gt: 0 } }],
      },
      fields: ["id", "unit", "member", "source", "status", "due_date", "amount", "amount_paid", "amount_remaining"],
      // No cap; `_lte` covers every zone, pastDueOf cuts the community's day (B.2 O13).
      limit: -1,
    };
    specs.pr_lead = { collection: "quickbooks_links", filter: leadFilter(orgId), fields: ["id"], limit: 1 };
  }
  if (reads.has("unminuted")) {
    specs.pr_unminuted = {
      collection: "hoa_meetings",
      filter: {
        _and: [
          org,
          { status: { _neq: "canceled" } },
          { meeting_date: { _lt: now.toISOString() } },
          { meeting_date: { _gte: new Date(now.getTime() - 365 * DAY).toISOString() } },
          { _or: [{ minutes: { _null: true } }, { minutes: { _empty: true } }] },
          // A secretary who does not work the meetings area counts only what they can open.
          ...(role.hats.admin || role.areas.meetings.canWork ? [] : [{ is_published: { _eq: true } }]),
        ],
      },
      fields: ["id"],
      limit: 100,
    };
  }
  if (reads.has("openRequests")) {
    specs.pr_requests = {
      collection: "hoa_requests",
      filter: {
        ...org,
        status: { _in: ["open", "in_progress", "waiting"] },
        ...(openRequestScope(role) === "violations" ? { type: { _eq: "violation" } } : {}),
      },
      fields: ["id"],
      limit: 500,
    };
  }
  if (reads.has("pendingChanges")) {
    specs.pr_changes = { collection: "hoa_member_change_requests", filter: { ...org, status: { _eq: "pending" } }, fields: ["id"], limit: 200 };
  }
  if (reads.has("setup")) {
    specs.pr_setup = {
      collection: "hoa_organizations",
      filter: { id: { _eq: orgId } },
      fields: ["custom_domain", "domain_verified", "external_url", "connect_onboarding_status", "connect_payouts_enabled", ...entitlementFields()],
      limit: 1,
    };
  }
  if (reads.has("document") && withDocs) {
    specs.pr_chunks = { collection: "ai_doc_chunks", filter: org, fields: ["source_title"], limit: 1 };
  }
  return specs;
}

/** The batch; if it fails (a field an older deploy lacks), each read on its own, a failed one left out. */
async function readSpecs(specs: Record<string, ReadSpec>): Promise<Record<string, any[]>> {
  if (!Object.keys(specs).length) return {};
  try {
    return await readItemsBatch(specs);
  } catch (e: any) {
    console.warn("[ai-prompts] batch failed; reading one by one:", e?.message ?? e);
  }
  const directus = getTypedDirectus();
  const out: Record<string, any[]> = {};
  await Promise.all(
    Object.entries(specs).map(async ([key, { collection, ...params }]) => {
      try {
        out[key] = (await directus.request(readItems(collection as any, params as any))) as any[];
      } catch {
        /* this prompt is left out */
      }
    }),
  );
  return out;
}

/** The session user's prompts in `orgId`. 401 without a session, 403 without a seat. */
export async function promptsForEvent(
  event: H3Event,
  orgId: string,
  opts: { scope?: string | null; now?: Date } = {},
): Promise<AiPrompt[]> {
  const session = await requireUserSession(event);
  const userId = String((session.user as { id?: string } | undefined)?.id ?? "");
  const now = opts.now ?? new Date();

  const { context, rows } = await getRoleContextWith(event, orgId, communitySpecs(orgId, userId, now));
  // Actors, grants and helper areas answer from the snapshot that read brought.
  const { actors, capabilities } = await resolveCapabilities(event, orgId);
  if (!actors.length) throw createError({ statusCode: 403, message: "Not a member of this organization" });

  const role: PromptRole = {
    active: context.active,
    residency: context.residency,
    hats: context.hats,
    areas: context.areas,
    actors,
  };
  const extra = await readSpecs(roleSpecs(orgId, role, promptReads(role, capabilities), now, isRagConfigured()));

  const viewer = searchViewerFrom({
    userId,
    actors,
    residency: context.residency as AudienceResidency,
    grants: await getManagerGrants(event, orgId),
    helps: context.helps,
    sentToMe: ((rows as any).pr_delivered ?? []).map((r: any) => String(r.email?.id ?? r.email)),
  });
  const read = rows as Record<string, any[]>;
  const org = read.pr_org?.[0] ?? null;
  const leads = !!extra.pr_lead?.length;

  const facts: PromptFacts = {
    org,
    meeting:
      (read.pr_meetings ?? []).find(
        (m) => m.status !== "canceled" && m.status !== "completed" && meetingVisibleTo(m, viewer.meeting),
      ) ?? null,
    rule: read.pr_rules?.[0] ?? null,
    announcement: (read.pr_emails ?? []).find((e) => mayReadEmail(e, viewer)) ?? null,
    document: extra.pr_chunks?.[0]?.source_title ? { title: extra.pr_chunks[0].source_title } : null,
    pastDueUnits: pastDueOf(
      (extra.pr_past_due ?? []) as any[],
      localIsoDate(orgTimeZone(org), now),
      (c: any) => ({ id: String(c.unit?.id ?? c.unit ?? c.member?.id ?? c.member), name: "" }),
      { leads },
    ).rows.length,
    unminuted: extra.pr_unminuted?.length ?? 0,
    openRequests: extra.pr_requests?.length ?? 0,
    pendingChanges: extra.pr_changes?.length ?? 0,
    setupPath: extra.pr_setup?.[0]
      ? setupIssues(extra.pr_setup[0], { paymentsOn: featureIsOn(org, "payments"), now })[0]?.path ?? null
      : null,
  };

  return promptsFor(role, capabilities, facts, opts.scope);
}
