/**
 * What the payment-options routes share: the flag, one batched read of the
 * community's settings, and who the caller is in it
 * (docs/spec-payment-options.md §4, §5).
 */
import type { H3Event } from "h3";
import { orgGateSpecs, rememberOrgGate } from "#core/server/utils/addons";
import { paymentAccess, type PaymentAccess } from "#core/shared/payments/access";
import { paymentOptionsOn } from "./payment-options";

export function requirePaymentOptions(): void {
  if (!paymentOptionsOn()) {
    throw createError({ statusCode: 503, message: "Ways to pay isn't switched on yet.", data: { reason: "payment_options_not_ready" } });
  }
}

export const PAY_TO_FIELDS = [
  "id", "organization", "name", "bank_account", "is_default", "zelle_address", "zelle_name", "zelle_qr", "check_payee", "check_address",
  "check_dropbox", "bill_pay_reference", "memo", "status", "details_changed_at", "details_changed_by.first_name", "details_changed_by.last_name", "sort",
];

export const ORG_PAYMENT_FIELDS = [
  "id", "name", "slug", "is_demo", "state", "regime", "governing_law", "payment_setup", "payment_options", "payment_setup_next", "payment_setup_history",
  "convenience_fee_payer", "convenience_fee_bank_cents", "convenience_fee_card_bps", "payment_instructions", "stripe_connect_account_id",
  "connect_charges_enabled", "default_monthly_dues", "allocation_order",
];

export function paymentSettingsSpecs(orgId: string) {
  const mine = { organization: { _eq: orgId } };
  return {
    members: orgMembersSpec(orgId),
    ...orgGateSpecs(orgId),
    paymentOrg: { collection: "hoa_organizations", filter: { id: { _eq: orgId } }, fields: ORG_PAYMENT_FIELDS, limit: 1 },
    payTo: { collection: "pay_to_accounts", filter: mine, fields: PAY_TO_FIELDS, sort: ["sort", "date_created"], limit: -1 },
    funds: { collection: "finance_funds", filter: { ...mine, status: { _neq: "closed" } }, fields: ["id", "name", "kind", "pay_to", "status"], sort: ["sort", "name"], limit: -1 },
    bankAccounts: { collection: "bank_accounts", filter: { ...mine, status: { _neq: "hidden" } }, fields: ["id", "name", "mask"], limit: -1 },
  } as const;
}

export interface PaymentContext {
  orgId: string;
  userId: string;
  access: PaymentAccess;
  org: Record<string, any>;
  payTo: any[];
  funds: any[];
  bankAccounts: any[];
  read: Record<string, any[]>;
}

/**
 * Flag, session, one batch, the payments module, then the caller's right.
 * `need` names the access key the route requires; writes refuse the demo.
 */
export async function paymentContext(
  event: H3Event,
  orgId: string,
  need: keyof PaymentAccess,
  opts: { write?: boolean; more?: Record<string, unknown> } = {},
): Promise<PaymentContext> {
  requirePaymentOptions();
  await requireUserSession(event);
  if (!orgId) throw createError({ statusCode: 400, message: "orgId is required" });
  const read = (await readItemsBatch({ ...paymentSettingsSpecs(orgId), ...(opts.more ?? {}) } as any)) as Record<string, any[]>;
  const members = read.members ?? [];
  const hats = await orgHatsFrom(event, members, seatsOfMembers(members, orgId));
  const access = paymentAccess(hats);
  if (!access[need]) {
    throw createError({ statusCode: 403, message: need === "admin" ? "Only an admin can do that." : "You can't see this community's payment settings." });
  }
  rememberOrgGate(event, orgId, read);
  await requireModule(event, orgId, "payments");
  const org = read.paymentOrg?.[0];
  if (!org) throw createError({ statusCode: 404, message: "Community not found." });
  if (opts.write && org.is_demo) throw createError({ statusCode: 403, message: "The demo community's settings can't be changed.", data: { reason: "demo" } });
  return { orgId, userId: hats.userId, access, org, payTo: read.payTo ?? [], funds: read.funds ?? [], bankAccounts: read.bankAccounts ?? [], read };
}

/** The relation as its id. */
export const refId = (v: unknown): string | null => (v == null ? null : typeof v === "object" ? String((v as { id?: unknown }).id ?? "") || null : String(v));

export const activeFundRows = (funds: any[]) => funds.map((f) => ({ id: String(f.id), name: String(f.name ?? ""), kind: f.kind ?? null, pay_to: refId(f.pay_to) }));

export const payToRows = (rows: any[]) => rows.map((a) => ({ ...a, id: String(a.id), bank_account: refId(a.bank_account), zelle_qr: refId(a.zelle_qr) }));

/** Write one audit line; a ledger that is down never fails the change. */
export async function auditSafely(tag: string, entry: () => Promise<any>): Promise<void> {
  try {
    await writeAuditEntry(await entry());
  } catch (e) {
    console.error(`[${tag}] ledger write failed:`, e);
  }
}
