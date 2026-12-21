/**
 * Creating and changing a pay-to account (docs/spec-payment-options.md §2.1,
 * §5). Admin only: whoever changes a Zelle address decides where every owner's
 * money goes. One account is the default among the active ones.
 */
import type { H3Event } from "h3";
import { createItem, updateItem } from "@directus/sdk";
import { z } from "zod";
import { cleanZelleAddress, detailsChanged } from "#core/shared/payments/pay-to";
import { buildPayToChangedEntry } from "#core/shared/ledger/entries";
import { auditSafely, payToRows, refId, type PaymentContext } from "./payment-settings";

const words = (max: number) => z.string().max(max, `Keep it to ${max} characters.`).nullable().optional();

export const PAY_TO_BODY = {
  orgId: z.string().min(1, "orgId is required"),
  name: z.string().max(80, "Keep the name to 80 characters.").optional(),
  bankAccount: z.string().nullable().optional(),
  zelleAddress: words(120),
  zelleName: words(120),
  checkPayee: words(120),
  checkAddress: words(300),
  checkDropbox: words(200),
  billPayReference: words(80),
  memo: words(80),
  isDefault: z.boolean().optional(),
  status: z.enum(["active", "archived"]).optional(),
  fundIds: z.array(z.string()).max(50).optional(),
};

const COLUMNS: Record<string, string> = {
  name: "name",
  zelleName: "zelle_name",
  checkPayee: "check_payee",
  checkAddress: "check_address",
  checkDropbox: "check_dropbox",
  billPayReference: "bill_pay_reference",
  memo: "memo",
};

export function payToPatch(input: Record<string, any>, ctx: PaymentContext, selfId: string | null): Record<string, unknown> {
  const patch: Record<string, unknown> = {};
  for (const [key, column] of Object.entries(COLUMNS)) {
    if (input[key] !== undefined) patch[column] = String(input[key] ?? "").trim() || null;
  }
  if (input.zelleAddress !== undefined) {
    const raw = String(input.zelleAddress ?? "").trim();
    const clean = raw ? cleanZelleAddress(raw) : null;
    if (raw && !clean) throw createError({ statusCode: 422, message: "Enter the email address or US phone number your bank shows for Zelle." });
    patch.zelle_address = clean;
  }
  if (input.bankAccount !== undefined) {
    const bank = input.bankAccount || null;
    if (bank && !ctx.bankAccounts.some((b) => String(b.id) === bank)) throw createError({ statusCode: 400, message: "Pick one of this community's bank accounts." });
    if (bank && ctx.payTo.some((a) => String(a.id) !== selfId && a.status !== "archived" && refId(a.bank_account) === bank)) {
      throw createError({ statusCode: 409, message: "That bank account already has its details.", data: { reason: "bank_account_used" } });
    }
    patch.bank_account = bank;
  }
  if (input.fundIds?.some((id: string) => !ctx.funds.some((f) => String(f.id) === id))) {
    throw createError({ statusCode: 400, message: "Pick this community's funds." });
  }
  return patch;
}

async function setFunds(ids: readonly string[], payTo: string | null) {
  const directus = getTypedDirectus();
  for (const id of ids) await directus.request(updateItem("finance_funds" as never, id as never, { pay_to: payTo } as never, { fields: ["id"] } as never));
}

async function recordChange(event: H3Event, orgId: string, account: string, fields: string[]) {
  if (!fields.length) return;
  const session = await requireUserSession(event);
  await auditSafely("pay-to", async () =>
    buildPayToChangedEntry({
      organizationId: orgId,
      account,
      fields,
      actor: await ledgerActorFor(orgId, (session.user ?? {}) as Record<string, any>),
      occurredAt: new Date().toISOString(),
    }),
  );
}

async function clearOtherDefaults(ctx: PaymentContext, keep: string) {
  const directus = getTypedDirectus();
  for (const a of ctx.payTo) {
    if (String(a.id) !== keep && a.is_default) await directus.request(updateItem("pay_to_accounts" as never, a.id as never, { is_default: false } as never, { fields: ["id"] } as never));
  }
}

export async function createPayTo(event: H3Event, ctx: PaymentContext, input: Record<string, any>) {
  const patch = payToPatch(input, ctx, null);
  if (!patch.name) throw createError({ statusCode: 422, message: "Name this account (only staff see it)." });
  const active = ctx.payTo.filter((a) => a.status !== "archived");
  const isDefault = input.isDefault === true || !active.some((a) => a.is_default);
  const changed = detailsChanged(null, patch as any);
  const created = (await getTypedDirectus().request(
    createItem("pay_to_accounts" as never, {
      ...patch,
      organization: ctx.orgId,
      is_default: isDefault,
      status: "active",
      sort: ctx.payTo.length + 1,
      ...(changed.length ? { details_changed_at: new Date().toISOString(), details_changed_by: ctx.userId } : {}),
    } as never, { fields: ["id"] } as never),
  )) as unknown as { id: string };
  if (isDefault) await clearOtherDefaults(ctx, String(created.id));
  if (input.fundIds?.length) await setFunds(input.fundIds, String(created.id));
  await recordChange(event, ctx.orgId, String(patch.name), changed);
  return { id: String(created.id), isDefault };
}

export async function updatePayTo(event: H3Event, ctx: PaymentContext, id: string, input: Record<string, any>, extra: Record<string, unknown> = {}) {
  const current = payToRows(ctx.payTo).find((a) => a.id === id);
  if (!current) throw createError({ statusCode: 404, message: "That account wasn't found." });
  const patch = { ...payToPatch(input, ctx, id), ...extra };
  if (patch.name === null) throw createError({ statusCode: 422, message: "Name this account (only staff see it)." });
  if (input.status === "archived") {
    if (current.is_default) throw createError({ statusCode: 409, message: "Make another account the default first.", data: { reason: "default_account" } });
    patch.status = "archived";
    patch.is_default = false;
  } else if (input.status === "active") patch.status = "active";
  if (input.isDefault === true && input.status !== "archived") patch.is_default = true;

  const changed = detailsChanged(current, patch as any);
  if (changed.length) Object.assign(patch, { details_changed_at: new Date().toISOString(), details_changed_by: ctx.userId });
  if (Object.keys(patch).length) {
    await getTypedDirectus().request(updateItem("pay_to_accounts" as never, id as never, patch as never, { fields: ["id"] } as never));
  }
  if (patch.is_default === true) await clearOtherDefaults(ctx, id);
  if (input.status === "archived") {
    // Its funds go back to the default.
    await setFunds(ctx.funds.filter((f) => refId(f.pay_to) === id).map((f) => String(f.id)), null);
  } else if (input.fundIds) {
    // The list is the whole answer: a fund left out goes back to the default account.
    const keep = new Set<string>(input.fundIds);
    await setFunds(ctx.funds.filter((f) => refId(f.pay_to) === id && !keep.has(String(f.id))).map((f) => String(f.id)), null);
    await setFunds(input.fundIds.filter((f: string) => !ctx.funds.some((x) => String(x.id) === f && refId(x.pay_to) === id)), id);
  }
  await recordChange(event, ctx.orgId, String(patch.name ?? current.name ?? "Account"), changed);
  return { id };
}
