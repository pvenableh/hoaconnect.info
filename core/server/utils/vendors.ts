/**
 * The vendor directory as the money routes read it (docs/plan-finance-dashboard.md §4a):
 * the vendors and their other names (`payment_names`) in one batch, and the
 * check that a vendor named in a body is this community's own.
 *
 * Who may read: admins and board seats (money:read). Who may add or choose:
 * money:enter. Merging is the admin's. Each route checks the role, then the
 * module, before it reads or writes anything here.
 */
import { REFERENCE } from "#core/shared/vendors/history";
import { vendorHistoryReady } from "#core/server/utils/vendor-history";
import { deleteItems, readItems, updateItem, updateItems } from "@directus/sdk";
import { createAs } from "#core/server/utils/create-as";
import { MAX_PAYMENT_NAME, nameKey } from "#core/shared/bank/payment-names";
import { vendorLabel, type DirectoryVendor, type VendorName } from "#core/shared/finance/vendors";

export const VENDOR_FIELDS = ["id", "company", "name", "status", "category", "default_category", "organization"] as const;

export interface Directory {
  vendors: Array<DirectoryVendor & { organization: string }>;
  names: VendorName[];
}

const idOf = (v: unknown): string | null =>
  typeof v === "string" ? v : ((v as { id?: unknown } | null)?.id as string | undefined) ?? null;

/** The community's vendors (archived included, so a merge can find them) and the names they go by at the bank. One request. */
export async function readDirectory(orgId: string): Promise<Directory> {
  const org = { organization: { _eq: orgId } };
  const read = (await readItemsBatch({
    vendors: { collection: "hoa_vendors", fields: [...VENDOR_FIELDS], filter: org, sort: ["company", "name"], limit: -1 },
    names: { collection: "payment_names", fields: ["id", "name", "end_date", "vendor"], filter: { ...org, vendor: { _nnull: true } }, limit: -1 },
  })) as Record<string, any[]>;
  return {
    vendors: (read.vendors ?? []).map((v) => ({ ...v, organization: idOf(v.organization) ?? orgId })),
    names: (read.names ?? []).map((n) => ({ vendor: idOf(n.vendor)!, name: String(n.name ?? ""), end_date: n.end_date ?? null })),
  };
}

/**
 * A vendor of this community that may take new expenses, or a 400. The form
 * can never save a vendor outside the directory: this is the server's half.
 */
export async function requireDirectoryVendor(orgId: string, vendorId: string): Promise<{ id: string; label: string; default_category: string | null }> {
  const [row] = ((await getTypedDirectus().request(
    readItems("hoa_vendors" as never, { filter: { id: { _eq: vendorId }, organization: { _eq: orgId } } as never, fields: [...VENDOR_FIELDS] as never, limit: 1 })
  )) ?? []) as Array<Record<string, any>>;
  if (!row || row.status === "archived") {
    throw createError({ statusCode: 400, message: "Choose a vendor from this community's directory, or add it as a new vendor.", data: { reason: "vendor_not_in_directory" } });
  }
  // Recording money to a vendor on file is hiring it.
  if (row.status === REFERENCE) await markHired(String(row.id));
  return { id: String(row.id), label: vendorLabel(row), default_category: row.default_category ?? null };
}

/** A vendor on file becomes one the community works with. */
export const markHired = (vendorId: string) => getTypedDirectus().request(updateItem("hoa_vendors" as never, vendorId as never, { status: "active" } as never));

/** Make a vendor with a name and a category; the rest can wait. Authored as the person who added it. */
export async function createDirectoryVendor(orgId: string, userId: string, input: { name: string; category: string; default_category?: string | null }): Promise<Record<string, any>> {
  const created = await createAs<Record<string, any>>(
    "hoa_vendors",
    {
      organization: orgId,
      company: input.name,
      category: input.category,
      default_category: input.default_category ?? null,
      status: "active",
      // Added from an expense form: the board's list, not the members' until someone says so.
      show_to_members: false,
    },
    userId,
    { query: { fields: [...VENDOR_FIELDS] } },
  );
  return { ...created, organization: orgId };
}

const CHUNK = 200;

/** Every id of `collection` whose `field` is `vendorId` (and this community's, where the collection has one). */
async function idsPointingAt(collection: string, field: string, vendorId: string, orgId: string | null): Promise<string[]> {
  const rows = ((await getTypedDirectus().request(
    readItems(collection as never, { filter: { [field]: { _eq: vendorId }, ...(orgId ? { organization: { _eq: orgId } } : {}) } as never, fields: ["id"] as never, limit: -1 })
  )) ?? []) as Array<{ id: string }>;
  return rows.map((r) => String(r.id));
}

async function updateInChunks(collection: string, ids: string[], data: Record<string, unknown>): Promise<void> {
  for (let i = 0; i < ids.length; i += CHUNK) {
    await getTypedDirectus().request(updateItems(collection as never, ids.slice(i, i + CHUNK) as never, data as never));
  }
}

/**
 * Move everything that points at `dropId` to `keepId`, and give the kept
 * vendor the other's name as an other name. Safe to run again: each pass
 * moves only what still points at the other vendor, and a name is added only
 * when the kept vendor does not already answer to it, so a retry after a
 * partial failure finishes the job and never doubles it. Returns what moved.
 *
 * Expenses take the kept vendor's name as their `vendor` text too, so every
 * reader of it shows one name. A bank name the kept vendor already has is
 * ended on the other rather than moved (a vendor lists a name once).
 */
export async function moveVendorRelations(
  orgId: string,
  keep: { id: string; label: string },
  drop: { id: string; label: string },
  actorUserId: string,
  today: string,
): Promise<{ moved: { expenses: number; bank_rows: number; names: number; other: number } }> {
  const moved = { expenses: 0, bank_rows: 0, names: 0, other: 0 };

  const expenses = await idsPointingAt("payment_expenses", "vendor_ref", drop.id, orgId);
  await updateInChunks("payment_expenses", expenses, { vendor_ref: keep.id, vendor: keep.label });
  moved.expenses = expenses.length;

  for (const [collection, field, kind] of [
    ["bank_transactions", "vendor", "bank_rows"],
    ["bank_row_lines", "vendor", "bank_rows"],
    ["hoa_channels", "vendor", "other"],
    ["hoa_responsibility_assignees", "vendor", "other"],
    ["hoa_loans", "lender", "other"],
    ...(vendorHistoryReady() ? ([["vendor_contacts", "vendor", "other"], ["vendor_records", "vendor", "other"]] as const) : []),
  ] as const) {
    const ids = await idsPointingAt(collection, field, drop.id, orgId);
    await updateInChunks(collection, ids, { [field]: keep.id });
    moved[kind] += ids.length;
  }

  // A project lists a vendor once: where the kept vendor is on it already, the other's line goes.
  const links = ((await getTypedDirectus().request(
    readItems("hoa_projects_vendors" as never, { filter: { hoa_vendors_id: { _in: [drop.id, keep.id] } } as never, fields: ["id", "hoa_projects_id", "hoa_vendors_id"] as never, limit: -1 })
  )) ?? []) as Array<Record<string, any>>;
  const keptOn = new Set(links.filter((l) => idOf(l.hoa_vendors_id) === keep.id).map((l) => idOf(l.hoa_projects_id)));
  const dropLinks = links.filter((l) => idOf(l.hoa_vendors_id) === drop.id);
  const toMove = dropLinks.filter((l) => !keptOn.has(idOf(l.hoa_projects_id))).map((l) => String(l.id));
  const dupes = dropLinks.filter((l) => keptOn.has(idOf(l.hoa_projects_id))).map((l) => String(l.id));
  await updateInChunks("hoa_projects_vendors", toMove, { hoa_vendors_id: keep.id });
  if (dupes.length) await getTypedDirectus().request(deleteItems("hoa_projects_vendors" as never, dupes as never));
  moved.other += dropLinks.length;

  // Names: the other's bank names, then its own name.
  const names = ((await getTypedDirectus().request(
    readItems("payment_names" as never, { filter: { organization: { _eq: orgId }, vendor: { _in: [drop.id, keep.id] } } as never, fields: ["id", "key", "vendor", "end_date"] as never, limit: -1 })
  )) ?? []) as Array<Record<string, any>>;
  const keptKeys = new Set(names.filter((n) => idOf(n.vendor) === keep.id && !n.end_date).map((n) => String(n.key)));
  for (const n of names.filter((x) => idOf(x.vendor) === drop.id)) {
    if (keptKeys.has(String(n.key))) {
      if (!n.end_date) {
        await getTypedDirectus().request(updateItem("payment_names" as never, n.id as never, { end_date: today, ended_at: new Date().toISOString(), ended_by: actorUserId } as never));
        moved.names += 1;
      }
    } else {
      await getTypedDirectus().request(updateItem("payment_names" as never, n.id as never, { vendor: keep.id } as never));
      keptKeys.add(String(n.key));
      moved.names += 1;
    }
  }
  const ownKey = nameKey(drop.label);
  if (ownKey && !keptKeys.has(ownKey) && nameKey(keep.label) !== ownKey) {
    await createAs(
      "payment_names",
      { organization: orgId, vendor: keep.id, name: drop.label.slice(0, MAX_PAYMENT_NAME), key: ownKey, holds_title: false, start_date: null, added_by: actorUserId },
      actorUserId,
    );
    moved.names += 1;
  }
  return { moved };
}
