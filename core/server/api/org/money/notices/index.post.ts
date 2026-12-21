/**
 * POST /api/org/money/notices — "I've Sent It" (docs/spec-payment-options.md
 * §3.4, §5). A notice is never a payment: no charge, transaction or balance
 * changes. The same `clientKey` twice answers with the first notice.
 */
import { createItem } from "@directus/sdk";
import { z } from "zod";
import { validateNotice } from "#core/shared/payments/notices";
import { noticeView, NOTICE_FIELDS, waysMember } from "#core/server/utils/ways-to-pay";

const body = z
  .object({
    orgId: z.string().min(1),
    amount: z.union([z.number(), z.string()]),
    method: z.string(),
    sentOn: z.string(),
    reference: z.string().nullish(),
    payToId: z.string().nullish(),
    clientKey: z.string().uuid(),
  })
  .strict();

export default defineEventHandler(async (event) => {
  const parsed = body.safeParse(await readBody(event).catch(() => null));
  if (!parsed.success) throw createError({ statusCode: 400, message: "Check the amount, method and day sent." });
  const input = parsed.data;
  const who = await waysMember(event, input.orgId);
  const clientKey = `notice:${input.clientKey}`;
  const byKey = { collection: "payment_notices", filter: { client_key: { _eq: clientKey } }, fields: [...NOTICE_FIELDS, "organization"], limit: 1 };
  const read = await readItemsBatch({
    org: { collection: "hoa_organizations", filter: { id: { _eq: who.orgId } }, fields: ["is_demo"], limit: 1 },
    existing: byKey,
    payTo: { collection: "pay_to_accounts", filter: { organization: { _eq: who.orgId }, status: { _neq: "archived" } }, fields: ["id"], limit: -1 },
    units: { collection: "hoa_member_units", filter: { member_id: { id: { _eq: who.memberId } } }, fields: ["unit_id", "is_primary_unit"], limit: 100 },
  });
  if ((read.org?.[0] as any)?.is_demo) throw createError({ statusCode: 403, message: "The demo takes no notices.", data: { reason: "demo" } });
  const first = (row: any) => {
    if (String(row.member) !== who.memberId || String(row.organization) !== who.orgId) throw createError({ statusCode: 409, message: "Try sending that again." });
    return { notice: noticeView(row) };
  };
  if (read.existing?.[0]) return first(read.existing[0]);

  const check = validateNotice(input as Parameters<typeof validateNotice>[0], { today: new Date().toISOString().slice(0, 10), owedCents: Number.MAX_SAFE_INTEGER });
  if (check.ok === false) throw createError({ statusCode: 400, message: check.error });
  if (input.payToId && !(read.payTo ?? []).some((a: any) => String(a.id) === input.payToId)) {
    throw createError({ statusCode: 400, message: "That account isn't one this community uses." });
  }
  const units = (read.units ?? []) as any[];
  const home = units.find((u) => u.is_primary_unit) ?? (units.length === 1 ? units[0] : null);
  const row = {
    organization: who.orgId,
    member: who.memberId,
    unit: home?.unit_id ? String(home.unit_id.id ?? home.unit_id) : null,
    pay_to: input.payToId ?? null,
    method: check.method,
    amount: check.amountCents / 100,
    sent_on: check.sentOn,
    reference: check.reference,
    status: "open",
    client_key: clientKey,
    created_by: who.userId,
  };
  try {
    const created = await getTypedDirectus().request(createItem("payment_notices" as never, row as never));
    return { notice: noticeView(created) };
  } catch (e) {
    // Two taps at once: the key is unique, so the other one made it.
    const { existing } = await readItemsBatch({ existing: byKey });
    if (existing?.[0]) return first(existing[0]);
    throw e;
  }
});
