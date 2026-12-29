/**
 * POST /api/org/past-books/accounts/:id/same-as — { orgId, accountId } — "This
 * Is the Account I Uploaded" (docs/spec-past-books.md §2.2). `:id` is the
 * account kept from statements; `accountId` the linked one the bank sync
 * brought, with the same last four digits.
 *
 * The uploaded rows and statements move to the linked account. A row the feed
 * already holds (§2.3) keeps the feed's row: the uploaded twin's lines, unit or
 * vendor and note move onto it and the twin is deleted. The statements account
 * is then deleted. Refused while any pair has lines on both rows (409
 * `rows_labelled_twice`, the rows named): a person clears one side first. Also
 * refused (409 `month_shared`) when a pair is dated in two months and either is
 * shared with owners: the labels would move between them.
 *
 * The order (lines, twins, rows, statements, account) leaves a retry able to
 * finish.
 *
 * Who: admins, the Treasurer and the Secretary (`records:keep`), then payments or funds, then
 * the QuickBooks lock; the demo community is read only.
 */
import { deleteItem, deleteItems, updateItem, updateItems } from "@directus/sdk";
import { pairTwins } from "#core/shared/bank/statement-import";
import { bankOrgId, bankRefId, guardBank, isStatementsAccount } from "#core/server/utils/bank";
import { pastBooksGate, refusePast, storedRowsOf } from "#core/server/utils/past-books";
import { lockedMonthsIn, refuseShared, yearSpecs } from "#core/server/utils/past-year-rules";
import { postLedgerSafely } from "#core/server/utils/ledger-post";

const CHUNK = 500;
const chunks = <T>(list: T[]) => Array.from({ length: Math.ceil(list.length / CHUNK) }, (_, i) => list.slice(i * CHUNK, (i + 1) * CHUNK));

export default defineEventHandler(async (event) => {
  const raw = (await readBody(event).catch(() => null)) ?? {};
  const orgId = await bankOrgId(event, raw.orgId);
  const fromId = String(getRouterParam(event, "id") ?? "").trim();
  const toId = typeof raw.accountId === "string" ? raw.accountId.trim() : "";
  const org = { organization: { _eq: orgId } };
  const both = { _in: [fromId || "-", toId || "-"] };
  const { read } = await pastBooksGate(event, orgId, "canUpload", "Linking an uploaded account", {
    write: true,
    specs: {
      ...yearSpecs(orgId),
      accounts: { collection: "bank_accounts", fields: ["id", "mask", "status", "connection"], filter: { ...org, id: both }, limit: 2 },
      rows: {
        collection: "bank_transactions",
        fields: ["id", "account", "date", "amount", "source", "pending", "removed_at", "date_created", "unit", "vendor", "party_by", "party_at", "note"],
        filter: { ...org, account: both },
        limit: -1,
      },
      lines: { collection: "bank_row_lines", fields: ["id", "row", "kind", "amount"], filter: { ...org, row: { account: both } }, limit: -1 },
      imports: { collection: "bank_statement_imports", fields: ["id"], filter: { ...org, account: { _eq: fromId || "-" } }, limit: -1 },
    },
  });
  const from = (read.accounts ?? []).find((a) => String(a.id) === fromId);
  const to = (read.accounts ?? []).find((a) => String(a.id) === toId);
  if (!from || !to) return refusePast(404, "not_found", "Not found");
  if (!isStatementsAccount(from)) refusePast(409, "not_statements", "Only an account kept from uploaded statements can be linked this way.");
  if (!bankRefId(to.connection) || to.status === "hidden" || isStatementsAccount(to)) refusePast(409, "not_linked", "Choose an account your bank is connected to.");
  if (!from.mask || String(from.mask) !== String(to.mask ?? "")) refusePast(409, "mask_differs", "The last four digits of the two accounts differ.");

  const all = read.rows ?? [];
  const moving = all.filter((r) => String(bankRefId(r.account)) === fromId);
  const feed = all.filter((r) => String(bankRefId(r.account)) === toId && !r.removed_at && !r.pending);
  const pairs = pairTwins(storedRowsOf(moving), storedRowsOf(feed));

  const lines = read.lines ?? [];
  const linesOf = (rowId: string) => lines.filter((l) => String(bankRefId(l.row)) === rowId);
  const byId = new Map(all.map((r) => [String(r.id), r]));
  const monthOf = (id: string) => String(byId.get(id)!.date).slice(0, 7);
  refuseShared(pairs.filter((p) => monthOf(p.uploadedId) !== monthOf(p.linkedId)).flatMap((p) => [monthOf(p.uploadedId), monthOf(p.linkedId)]), lockedMonthsIn(read));
  const twice = pairs.filter((p) => linesOf(p.uploadedId).length && linesOf(p.linkedId).length);
  if (twice.length) {
    refusePast(409, "rows_labelled_twice", "Some rows are labelled on both accounts. Clear one side's labels first.", {
      rows: twice.map((p) => ({ date: String(byId.get(p.linkedId)!.date).slice(0, 10), amount: Number(byId.get(p.linkedId)!.amount) })),
    });
  }

  // The live books read a feed row's lines, and take no expense that is money in.
  const refunds = pairs.filter((p) => linesOf(p.uploadedId).some((l) => l.kind === "expense" && Number(l.amount) > 0));
  if (refunds.length) {
    refusePast(409, "refunds_labelled", "Some refunds are labelled on the uploaded rows. Clear those labels first.", {
      rows: refunds.map((p) => ({ date: String(byId.get(p.linkedId)!.date).slice(0, 10), amount: Number(byId.get(p.linkedId)!.amount) })),
    });
  }

  const d = getTypedDirectus();
  await guardBank(async () => {
    for (const p of pairs) {
      for (const l of linesOf(p.uploadedId)) await d.request(updateItem("bank_row_lines" as any, String(l.id), { row: p.linkedId } as any));
      const twin = byId.get(p.uploadedId)!;
      const kept = byId.get(p.linkedId)!;
      const patch: Record<string, unknown> = {};
      if (!bankRefId(kept.unit) && !bankRefId(kept.vendor) && (bankRefId(twin.unit) || bankRefId(twin.vendor))) {
        Object.assign(patch, { unit: bankRefId(twin.unit), vendor: bankRefId(twin.vendor), party_by: bankRefId(twin.party_by), party_at: twin.party_at ?? null });
      }
      if (!kept.note && twin.note) patch.note = twin.note;
      if (Object.keys(patch).length) await d.request(updateItem("bank_transactions" as any, p.linkedId, patch as any, { fields: ["id"] } as any));
    }
    const twins = new Set(pairs.map((p) => p.uploadedId));
    for (const c of chunks([...twins])) await d.request(deleteItems("bank_transactions" as any, c as any));
    for (const c of chunks(moving.map((r) => String(r.id)).filter((id) => !twins.has(id)))) {
      await d.request(updateItems("bank_transactions" as any, c as any, { account: toId } as any, { fields: ["id"] } as any));
    }
    const imports = (read.imports ?? []).map((i) => String(i.id));
    if (imports.length) await d.request(updateItems("bank_statement_imports" as any, imports as any, { account: toId } as any, { fields: ["id"] } as any));
    await d.request(deleteItem("bank_accounts" as any, fromId));
  });
  await postLedgerSafely(orgId);
  return { moved: moving.length - pairs.length, merged: pairs.length };
});
