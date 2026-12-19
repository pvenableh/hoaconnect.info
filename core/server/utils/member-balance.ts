// One read of an organisation's open charges and held credit, for the readers
// that used to take `hoa_members.outstanding_balance` (email merge, AI notices,
// entity context). The figure is `withBalances` over `openCharges`: the Money
// hub's open filter (no drafts, no app charges while QuickBooks leads), less the
// credit a member holds (B.2 O10).
import { readItems } from "@directus/sdk";
import { OPEN_CHARGE_STATUSES, withBalances, type OpenCharge } from "#core/shared/money/member-balance";
import { openCharges } from "#core/shared/money/summary";
import { creditRowsFor } from "#core/shared/quickbooks/owner-view";
import type { AllocRow } from "#core/shared/funds/balances";
import { accountingLead } from "./quickbooks";

type Reader = { request: (op: any) => Promise<any> };

/**
 * The open charges of `memberIds` in one read (every member of the org when
 * `memberIds` is null). A failed read is "no charges", so a notice or merge
 * field degrades to $0 rather than failing the send.
 */
export async function readOpenCharges(directus: Reader, organizationId: string, memberIds: string[] | null): Promise<OpenCharge[]> {
  if (memberIds && !memberIds.length) return [];
  const rows = await directus
    .request(
      (readItems as any)("payment_requests", {
        filter: {
          organization: { _eq: organizationId },
          status: { _in: [...OPEN_CHARGE_STATUSES] },
          ...(memberIds ? { member: { _in: memberIds } } : { member: { _nnull: true } }),
        },
        fields: ["member", "status", "source", "amount", "amount_paid", "amount_remaining", "due_date"],
        limit: -1,
      }),
    )
    .catch(() => []);
  return (rows ?? []) as OpenCharge[];
}

/** The rows that make each member's held credit: allocation rows on no charge. */
async function readCreditRows(directus: Reader, organizationId: string, memberIds: string[]): Promise<AllocRow[]> {
  if (!memberIds.length) return [];
  const rows = await directus
    .request(
      (readItems as any)("payment_allocations", {
        filter: { organization: { _eq: organizationId }, member: { _in: memberIds }, payment_request: { _null: true } },
        fields: ["member", "payment_request", "kind", "amount", "refund_ref"],
        limit: -1,
      }),
    )
    .catch(() => []);
  return (rows ?? []) as AllocRow[];
}

/** QuickBooks leads this community? A failed read is "no", as the other reads here. */
async function leadOf(organizationId: string): Promise<boolean> {
  try {
    return await accountingLead(organizationId);
  } catch {
    return false;
  }
}

/** Member rows with `outstanding_balance`: open charges less held credit, 0 when neither (negative = credit). */
export async function withOpenBalances<T extends { id?: string }>(
  directus: Reader,
  organizationId: string,
  members: T[],
  opts: { pastDueOn?: string } = {},
): Promise<Array<T & { outstanding_balance: number; past_due_balance?: number; past_due_since?: string | null }>> {
  const ids = members.map((m) => String(m.id));
  const [charges, credit, leads] = await Promise.all([
    readOpenCharges(directus, organizationId, ids),
    readCreditRows(directus, organizationId, ids),
    leadOf(organizationId),
  ]);
  return withBalances(members, openCharges(charges as any[], { leads }) as OpenCharge[], creditRowsFor(leads, credit), opts);
}
