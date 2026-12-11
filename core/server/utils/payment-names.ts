/**
 * What the payment name routes share (docs/spec-bank-accounts.md §12): who may
 * see and change the names, the answer shapes, and the refusal before
 * `pnpm add:payment-names` is applied.
 *
 * - Read: admin, or a board seat (`money:read`). Change: those with
 *   `money:enter`. The same rights as the bank feed, but NOT its module: who
 *   holds title to a unit is worth recording before a bank is connected.
 * - Names are ended, never deleted, so a past match can always be explained.
 */
import type { H3Event } from "h3";
import { isSchemaMissing } from "#core/server/bank/sync";
import { bankRefId, bankSpecs, bankViewerFrom, refuseBank, type BankViewer } from "#core/server/utils/bank";
import { readItemsBatch } from "#core/server/utils/directus-graphql";
import { isDay, nameKey, MAX_PAYMENT_NAME, type PaymentNameFacts } from "#core/shared/bank/payment-names";
import { readItems } from "@directus/sdk";

export const PAYMENT_NAME_FIELDS = [
  "id", "name", "key", "holds_title", "start_date", "end_date", "added_by", "ended_by", "date_created", "ended_at",
  "unit.id", "unit.unit_number", "vendor.id", "vendor.company", "vendor.name",
] as const;

/** The unit or vendor a person confirmed on a bank row. */
export const PARTY_FIELDS = ["unit.id", "unit.unit_number", "vendor.id", "vendor.company", "vendor.name", "party_by", "party_at"] as const;

/** Run a read or write on the names; a missing schema answers 409. */
export async function guardNames<T>(run: () => Promise<T>): Promise<T> {
  try {
    return await run();
  } catch (e) {
    if (isSchemaMissing(e)) return refuseBank(409, "names_not_available");
    throw e;
  }
}

/** Who is asking; 403 without the right. `who` names each login for "added by". */
export async function namesGate(event: H3Event, orgId: string, need: "canReadFeed" | "canMatch"): Promise<BankViewer & { who: (user: unknown) => string | null }> {
  const read = (await readItemsBatch(bankSpecs(orgId))) as Record<string, any[]>;
  const viewer = await bankViewerFrom(event, orgId, read);
  if (!viewer.access[need]) throw createError({ statusCode: 403, statusMessage: "Names on payments are for the board and admins." });
  const names = new Map(
    (read.members ?? []).map((m) => [bankRefId(m.user), [m.first_name, m.last_name].filter(Boolean).join(" ").trim()] as const).filter(([id, n]) => id && n),
  );
  return { ...viewer, who: (user) => names.get(bankRefId(user)) ?? null };
}

export const partyUnitLabel = (u: { unit_number?: string | null } | null | undefined): string => `Unit ${u?.unit_number ?? "—"}`;
export const partyVendorLabel = (v: { company?: string | null; name?: string | null } | null | undefined): string => v?.company || v?.name || "Vendor";

export interface Party {
  kind: "unit" | "vendor";
  id: string;
  label: string;
}

/** A row's unit or vendor, expanded, as `{ kind, id, label }`. */
export function partyOf(row: Record<string, any>): Party | null {
  const unit = bankRefId(row.unit);
  if (unit) return { kind: "unit", id: unit, label: partyUnitLabel(typeof row.unit === "object" ? row.unit : null) };
  const vendor = bankRefId(row.vendor);
  return vendor ? { kind: "vendor", id: vendor, label: partyVendorLabel(typeof row.vendor === "object" ? row.vendor : null) } : null;
}

const day = (v: unknown): string | null => (v ? String(v).slice(0, 10) : null);

export function paymentNameOut(n: Record<string, any>, who: (user: unknown) => string | null) {
  return {
    id: String(n.id),
    party: partyOf(n),
    name: String(n.name ?? ""),
    holds_title: n.holds_title === true,
    start_date: day(n.start_date),
    end_date: day(n.end_date),
    added_by: who(n.added_by),
    added_at: n.date_created ?? null,
    ended_by: who(n.ended_by),
    ended_at: n.ended_at ?? null,
  };
}

export const paymentNameFacts = (n: Record<string, any>): PaymentNameFacts => ({
  id: String(n.id), unit: bankRefId(n.unit), vendor: bankRefId(n.vendor), name: String(n.name ?? ""), key: String(n.key ?? ""), start_date: day(n.start_date), end_date: day(n.end_date),
});

export async function readPaymentNames(orgId: string, extra: Record<string, unknown> = {}): Promise<Array<Record<string, any>>> {
  return guardNames(async () =>
    ((await getTypedDirectus().request(
      readItems("payment_names" as any, { filter: { organization: { _eq: orgId }, ...extra }, fields: [...PAYMENT_NAME_FIELDS], sort: ["name", "date_created"], limit: -1 } as any),
    )) ?? []) as Array<Record<string, any>>,
  );
}

/** Exactly one unit or vendor of this community from a body, or a 400. */
export async function partyFrom(orgId: string, body: any): Promise<Party> {
  const unit = typeof body?.unit === "string" ? body.unit.trim() : "";
  const vendor = typeof body?.vendor === "string" ? body.vendor.trim() : "";
  if (!unit === !vendor) refuseBank(400, "bad_party");
  const [row] = ((await getTypedDirectus().request(
    readItems((unit ? "hoa_units" : "hoa_vendors") as any, {
      filter: { id: { _eq: unit || vendor }, organization: { _eq: orgId } },
      fields: unit ? ["id", "unit_number"] : ["id", "company", "name"],
      limit: 1,
    } as any),
  )) ?? []) as Array<Record<string, any>>;
  if (!row) refuseBank(400, "bad_party");
  return unit ? { kind: "unit", id: String(row!.id), label: partyUnitLabel(row) } : { kind: "vendor", id: String(row!.id), label: partyVendorLabel(row) };
}

/** A name a person typed: trimmed, with its key, or a 400. */
export function paymentNameFrom(v: unknown): { name: string; key: string } {
  const name = typeof v === "string" ? v.replace(/\s+/g, " ").trim() : "";
  const key = nameKey(name);
  if (!key || name.length > MAX_PAYMENT_NAME) refuseBank(400, "bad_payment_name");
  return { name, key };
}

/** An optional day: undefined when not sent, null when cleared. */
export function paymentNameDayFrom(v: unknown): string | null | undefined {
  if (v === undefined) return undefined;
  if (v === null || v === "") return null;
  if (!isDay(v)) refuseBank(400, "bad_day");
  return v as string;
}

/** The name is on this unit's or vendor's list already, and not ended. */
export const paymentNameOnList = (rows: ReadonlyArray<Record<string, any>>, party: Pick<Party, "kind" | "id">, key: string, except?: string): boolean =>
  rows.some((n) => String(n.id) !== except && n.key === key && !n.end_date && bankRefId(n[party.kind]) === party.id);
