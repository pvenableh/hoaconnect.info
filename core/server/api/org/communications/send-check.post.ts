/**
 * POST /api/org/communications/send-check — a dry run of Send for the composer's
 * dialog: who the picked audience resolves to on the server, who the send would skip
 * by itself, and which merge tags would come out blank or print as written. It reads
 * only: nothing is saved, no unsubscribe token is minted, nothing is mailed.
 *
 * Who: whoever may send (requireAreaWork "communications", as send.post.ts).
 */
import { readItem } from "@directus/sdk";
import { requireOrgId } from "#core/server/utils/area-reads";
import { emailComplianceSchema } from "#core/server/utils/email-compliance";
import { resolveMergeFields } from "#core/server/utils/email-merge";
import { resolveScheduledAudience } from "#core/server/utils/email-send-enqueue";
import { RENDER_ORG_FIELDS, type RenderOrg } from "#core/server/utils/email-send-render";
import { withOpenBalances } from "#core/server/utils/member-balance";
import { withWaysToPay } from "#core/server/utils/ways-to-pay";
import { resolveEmailClass, suppressionReason } from "#core/shared/email/email-class";
import { checkMergeTags } from "#core/shared/email/merge-check";
import type { SendCheckResult } from "#core/shared/email/send-check";
import { checkSendCompliance } from "#core/shared/email/unsubscribe";
import { isEmailAudience } from "#core/shared/email/visibility";

interface SendCheckBody {
  organizationId?: string;
  emailId?: string;
  recipientFilter?: string;
  recipientIds?: string[];
  emailType?: string;
  emailClass?: string;
  subject?: string;
  greeting?: string;
  salutation?: string;
  content?: string;
}

const idOf = (v: unknown) => (v && typeof v === "object" ? (v as { id?: string }).id : v) as string | undefined;

export default defineEventHandler(async (event): Promise<SendCheckResult> => {
  await requireUserSession(event);
  const body = (await readBody<SendCheckBody>(event)) ?? {};
  const orgId = requireOrgId(body.organizationId);
  await requireAreaWork(event, orgId, "communications");
  // No default: a missing audience must never read as everyone.
  if (!isEmailAudience(body.recipientFilter)) {
    throw createError({ statusCode: 400, message: "Choose who this goes to" });
  }

  const directus = getTypedDirectus();
  const org = (await directus.request(
    readItem("hoa_organizations", orgId, { fields: RENDER_ORG_FIELDS as any })
  )) as unknown as RenderOrg | null;
  if (!org) throw createError({ statusCode: 404, message: "Organization not found" });

  let alreadySent = false;
  if (body.emailId) {
    const email = (await directus.request(
      readItem("hoa_emails", body.emailId, { fields: ["id", "status", "organization"] })
    )) as unknown as {
      status?: string | null;
      organization?: unknown;
    } | null;
    const owner = idOf(email?.organization);
    if (!email || (owner && owner !== orgId)) throw createError({ statusCode: 404, message: "Email not found" });
    alreadySent = ["sending", "paused", "sent"].includes(email.status ?? "");
  }

  const compliance = checkSendCompliance({ emailType: body.emailType, requestedClass: body.emailClass, org });
  const resolved = resolveEmailClass(body.emailType, body.emailClass);
  const emailClass = resolved.ok === false ? "community" : resolved.emailClass;

  const schema = await emailComplianceSchema(directus);
  const audience = await resolveScheduledAudience(directus, orgId, body.recipientFilter, body.recipientIds ?? null, schema.members);

  // The values Send merges, for the people it would mail. The two money fields cost
  // reads of their own, so only an email that uses them pays for them.
  // The greeting counts for MJML too: it opens the plain-text part.
  const merged = [body.subject, body.greeting, body.content];
  const uses = (tag: string) => merged.some((t) => t?.toLowerCase().includes(tag));
  let mailed = audience.filter((m) => !suppressionReason(m, emailClass));
  if (uses("outstanding_balance")) mailed = await withOpenBalances(directus, orgId, mailed);
  if (uses("ways_to_pay")) mailed = await withWaysToPay(orgId, mailed, useRuntimeConfig().public.appUrl as string);

  return {
    people: audience
      .filter((m) => m.email)
      .map((m) => ({
        id: String(m.id),
        name: [m.first_name, m.last_name].filter(Boolean).join(" ") || String(m.email),
        email: String(m.email),
        held: suppressionReason(m, emailClass),
      })),
    alreadySent,
    refusal: compliance.ok === false ? compliance.message : null,
    ...checkMergeTags({
      merged,
      literal: [body.salutation],
      recipients: mailed.map((m) => ({ id: String(m.id), values: resolveMergeFields(m, org) })),
    }),
  };
});
