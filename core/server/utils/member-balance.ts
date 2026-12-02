// One read of an organisation's open charges, for the readers that used to take
// `hoa_members.outstanding_balance` (email merge, AI notices, entity context).
import { readItems } from "@directus/sdk";
import { OPEN_CHARGE_STATUSES, withBalances, type OpenCharge } from "#core/shared/money/member-balance";

/**
 * The open charges of `memberIds` in one read (every member of the org when
 * `memberIds` is null). A failed read is "no charges", so a notice or merge
 * field degrades to $0 rather than failing the send.
 */
export async function readOpenCharges(
  directus: { request: (op: any) => Promise<any> },
  organizationId: string,
  memberIds: string[] | null,
): Promise<OpenCharge[]> {
  if (memberIds && !memberIds.length) return [];
  const rows = await directus
    .request(
      (readItems as any)("payment_requests", {
        filter: {
          organization: { _eq: organizationId },
          status: { _in: [...OPEN_CHARGE_STATUSES] },
          ...(memberIds ? { member: { _in: memberIds } } : { member: { _nnull: true } }),
        },
        fields: ["member", "amount_remaining"],
        limit: -1,
      }),
    )
    .catch(() => []);
  return (rows ?? []) as OpenCharge[];
}

/** Member rows with `outstanding_balance` computed from open charges: one extra read for the lot. */
export async function withOpenBalances<T extends { id?: string }>(
  directus: { request: (op: any) => Promise<any> },
  organizationId: string,
  members: T[],
): Promise<Array<T & { outstanding_balance: number }>> {
  const charges = await readOpenCharges(directus, organizationId, members.map((m) => String(m.id)));
  return withBalances(members, charges);
}
