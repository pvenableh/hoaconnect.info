/**
 * DELETE /api/org/past-books/accounts/:id?orgId — remove an account kept from
 * statements that has nothing uploaded to it (no statement, no row). The
 * reports and files of its removed statements that were never published go
 * with it; its removed import rows go by the database (cascade).
 *
 * Who: admins, the Treasurer and the Secretary (`records:keep`), then payments or funds, then
 * the QuickBooks lock; the demo community is read only.
 */
import { deleteItem } from "@directus/sdk";
import { bankOrgId, bankRefId, guardBank, isStatementsAccount } from "#core/server/utils/bank";
import { pastBooksGate, refusePast } from "#core/server/utils/past-books";
import { deleteUnpublishedReport } from "#core/server/utils/financial-report-delete";

export default defineEventHandler(async (event) => {
  const raw = (await readBody(event).catch(() => null)) ?? {};
  const orgId = await bankOrgId(event, getQuery(event).orgId ?? raw.orgId);
  const id = String(getRouterParam(event, "id") ?? "").trim();
  const org = { organization: { _eq: orgId } };
  const { read } = await pastBooksGate(event, orgId, "canUpload", "Removing an account", {
    write: true,
    specs: {
      account: { collection: "bank_accounts", fields: ["id", "status"], filter: { ...org, id: { _eq: id || "-" } }, limit: 1 },
      imports: {
        collection: "bank_statement_imports",
        fields: ["id", "state", "report.id", "report.source", "report.audience", "report.published_at", "report.file.id", "report.file.filesize"],
        filter: { ...org, account: { _eq: id || "-" } },
        limit: -1,
      },
      rows: { collection: "bank_transactions", fields: ["id"], filter: { ...org, account: { _eq: id || "-" } }, limit: 1 },
    },
  });
  const account = read.account?.[0];
  if (!id || !account) return refusePast(404, "not_found", "Not found");
  if (!isStatementsAccount(account)) refusePast(409, "account_linked", "This account is connected to your bank. Manage it on Bank.");
  const imports = read.imports ?? [];
  if (imports.some((i) => i.state !== "removed") || read.rows?.length) refusePast(409, "account_in_use", "Remove this account's statements first.");

  for (const i of imports) {
    const report = i.report && typeof i.report === "object" ? (i.report as Record<string, any>) : null;
    if (report && !report.published_at && report.source === "bank" && report.audience === "board") {
      await deleteUnpublishedReport(orgId, { id: String(report.id), fileId: bankRefId(report.file), filesize: report.file?.filesize });
    }
  }
  await guardBank(() => getTypedDirectus().request(deleteItem("bank_accounts" as any, id as any)));
  return { deleted: true };
});
