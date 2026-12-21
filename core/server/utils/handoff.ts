/**
 * What both handoff sheet routes share (docs/spec-guides.md §5): the flag, who
 * is asking, the community's row and its funds. Reads only; nothing is emailed.
 */
import type { H3Event } from "h3";
import { readItems } from "@directus/sdk";
import { setupOf } from "#core/shared/payments/options";
import { localIsoDate, orgTimeZone } from "#core/shared/org-timezone";
import { documentBrand, DOCUMENT_BRAND_FIELDS } from "./document-brand";
import { requirePaymentOptions } from "./payment-settings";
import { renderMoneyPdf, sendPdf } from "./money-pdf";
import type { MoneyPdfDoc } from "#core/shared/reporting/receipt-pdf";

const ORG_FIELDS = [
  "id", "name", "timezone", "governing_law", "state", "regime", "payment_setup", "payment_options", "convenience_fee_payer", "books_start_date",
  "late_fee_enabled", "late_fee_kind", "late_fee_amount", "late_fee_percent", "interest_enabled", "interest_rate",
];

export async function handoffContext(event: H3Event) {
  requirePaymentOptions();
  await requireUserSession(event);
  const orgId = String(getQuery(event).orgId ?? "");
  if (!orgId) throw createError({ statusCode: 400, message: "orgId is required" });
  const { context, allowed } = await getRoleContextWith(event, orgId, {});
  if (!allowed) throw createError({ statusCode: 403, message: "Not a member of this community" });
  await requireModule(event, orgId, "payments");
  const directus = getTypedDirectus();
  const rows = (await directus.request(
    readItems("hoa_organizations" as never, { filter: { id: { _eq: orgId } } as never, fields: [...new Set([...ORG_FIELDS, ...DOCUMENT_BRAND_FIELDS])] as never, limit: 1 }),
  )) as unknown as Array<Record<string, any>>;
  const org = rows[0];
  if (!org) throw createError({ statusCode: 404, message: "Community not found." });
  const funds = (await directus.request(
    readItems("finance_funds" as never, { filter: { organization: { _eq: orgId }, status: { _neq: "closed" } } as never, fields: ["id", "name", "pay_to"] as never, sort: ["sort", "name"] as never, limit: -1 }),
  )) as unknown as Array<{ id: string; name?: string; pay_to?: unknown }>;
  const date = new Date(`${localIsoDate(orgTimeZone(org), new Date())}T00:00:00Z`).toLocaleDateString("en-US", { month: "long", day: "numeric", year: "numeric", timeZone: "UTC" });
  return { orgId, role: context, org, funds, date, ...setupOf(org) };
}

export async function sendHandoff(event: H3Event, doc: MoneyPdfDoc, org: Record<string, any>) {
  return sendPdf(event, await renderMoneyPdf(doc, await documentBrand(org)), doc.filename);
}
