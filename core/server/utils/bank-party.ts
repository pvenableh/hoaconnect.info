/**
 * The party writer (docs/spec-bank-accounts.md §12): whose payment a bank row
 * is, and, with `remember`, the bank's wording put on that unit's or vendor's
 * list so the next one is suggested. The feed's party route and Past Years'
 * labelling (docs/spec-past-books.md §4.1) both write through here; each
 * route checks its own access first.
 *
 * Several rows are one write (and one read and one create for the names), so
 * a bulk label stays a handful of requests whatever its size.
 */
import * as sdk from "@directus/sdk";
import { guardNames, paymentNameOnList, readPaymentNames, type Party } from "#core/server/utils/payment-names";
import { nameKey, payeeOf } from "#core/shared/bank/payment-names";

// Looked up at call time, so a test's partial mock of the SDK still loads this file.
const updateItem = (...a: unknown[]) => (sdk as any).updateItem(...a);
const updateItemsBatch = (...a: unknown[]) => (sdk as any).updateItemsBatch(...a);
const createItem = (...a: unknown[]) => (sdk as any).createItem(...a);
const createItems = (...a: unknown[]) => (sdk as any).createItems(...a);

export interface PartyWrite {
  row: { id: string; name?: string | null; merchant?: string | null };
  /** The unit or vendor; null clears the row's party. */
  party: Pick<Party, "kind" | "id"> | null;
  /** Put the bank's wording on the party's list. */
  remember: boolean;
}

/** Writes each row's party; answers the names newly remembered. */
export async function writeRowParties(orgId: string, userId: string | null, writes: readonly PartyWrite[]): Promise<{ remembered: string[] }> {
  if (!writes.length) return { remembered: [] };
  const d = getTypedDirectus();
  const at = new Date().toISOString();
  const data = writes.map(({ row, party }) => ({
    id: row.id,
    unit: party?.kind === "unit" ? party.id : null,
    vendor: party?.kind === "vendor" ? party.id : null,
    party_by: party ? userId : null,
    party_at: party ? at : null,
  }));
  const [first] = data;
  await guardNames(() => {
    if (data.length > 1) return d.request(updateItemsBatch("bank_transactions", data));
    const { id, ...one } = first!;
    return d.request(updateItem("bank_transactions", id, one, { fields: ["id"] }));
  });

  // One name per party and wording, even when several rows carry it.
  const wanted = new Map<string, { party: Pick<Party, "kind" | "id">; name: string; key: string }>();
  for (const { row, party, remember } of writes) {
    if (!party || !remember) continue;
    const name = payeeOf(row.name) ?? payeeOf(row.merchant);
    const key = name ? nameKey(name) : "";
    if (name && key) wanted.set(`${party.kind}:${party.id}:${key}`, { party, name, key });
  }
  if (!wanted.size) return { remembered: [] };
  const keys = [...new Set([...wanted.values()].map((w) => w.key))];
  const onList = await readPaymentNames(orgId, keys.length === 1 ? { key: { _eq: keys[0] } } : { key: { _in: keys } });
  const fresh = [...wanted.values()].filter((w) => !paymentNameOnList(onList, w.party, w.key));
  if (fresh.length) {
    const rows = fresh.map((w) => ({ organization: orgId, [w.party.kind]: w.party.id, name: w.name, key: w.key, holds_title: false, added_by: userId }));
    await guardNames(() => d.request(rows.length === 1 ? createItem("payment_names", rows[0], { fields: ["id"] }) : createItems("payment_names", rows, { fields: ["id"] })));
  }
  return { remembered: fresh.map((w) => w.name) };
}
