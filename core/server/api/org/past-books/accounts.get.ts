/**
 * GET /api/org/past-books/accounts?orgId — the accounts a statement can be
 * uploaded to, each with its imported statements
 * (docs/spec-past-books.md §2, §13). `GET bank/accounts` leaves out the
 * accounts kept from statements, so Setup › Bank and the upload sheet read
 * them here.
 *
 * Each import names the period, the balances and, for whoever may upload, the
 * filed file's name and size.
 *
 * Hidden accounts are left out. `linked` is an account the bank sync holds;
 * `statements` one kept from uploaded statements. `startDate` is the books'
 * start (null before one is chosen): only earlier rows are uploaded.
 * `closedMonths` (YYYY-MM) are the months that take no statement: closed years,
 * years from another source and months shared with owners.
 * `fiscalStartMonth` (1-12) names the years a download covers.
 *
 * Who: admins, board seats with `money:read` and the bookkeeper; `canUpload`
 * says whether the caller may upload and add accounts.
 */
import { pastBooksGate, IMPORT_FIELDS, importOut } from "#core/server/utils/past-books";
import { bankOrgId, bankRefId, booksStartFrom, isStatementsAccount } from "#core/server/utils/bank";
import { lockedMonthsIn, yearSpecs } from "#core/server/utils/past-year-rules";
import { startMonthOf } from "#core/server/utils/financial-reports";
import { fiscalYearRange } from "#core/shared/finance/reports";

export default defineEventHandler(async (event) => {
  const orgId = await bankOrgId(event, getQuery(event).orgId);
  const org = { organization: { _eq: orgId } };
  const { viewer, read } = await pastBooksGate(event, orgId, "canRead", "Past Years", {
    write: false,
    specs: {
      ...yearSpecs(orgId),
      accounts: { collection: "bank_accounts", fields: ["id", "name", "mask", "status", "connection"], filter: org, sort: ["sort", "name"], limit: -1 },
      imports: { collection: "bank_statement_imports", fields: [...IMPORT_FIELDS.filter((f) => f !== "file"), "file.id", "file.filename_download", "file.filesize"], filter: { ...org, state: { _neq: "removed" } }, sort: ["-period_end"], limit: -1 },
    },
  });
  // The filed file's name and size, for whoever may upload: a batch of PDFs
  // skips a file already filed (PB.10) instead of paying to read it again.
  const imports = (read.imports ?? []).map((i) => ({
    ...importOut(i),
    ...(viewer.access.canUpload ? { fileName: (i.file?.filename_download ?? null) as string | null, fileSize: i.file?.filesize == null ? null : Number(i.file.filesize) } : {}),
  }));
  const startMonth = startMonthOf(read.fiscalOrg?.[0]);
  const closed = new Set(lockedMonthsIn(read));
  for (const y of read.years ?? []) {
    if (y.state !== "closed" && (!y.source || y.source === "statements")) continue;
    const month = new Date(`${fiscalYearRange(Number(y.year), startMonth).start}T00:00:00Z`);
    for (let i = 0; i < 12; i++, month.setUTCMonth(month.getUTCMonth() + 1)) closed.add(month.toISOString().slice(0, 7));
  }
  return {
    closedMonths: [...closed].sort(),
    fiscalStartMonth: startMonth,
    canUpload: viewer.access.canUpload,
    startDate: booksStartFrom(read),
    accounts: (read.accounts ?? [])
      .filter((a) => a.status !== "hidden")
      .map((a) => ({
        id: String(a.id),
        name: (a.name ?? null) as string | null,
        mask: (a.mask ?? null) as string | null,
        linked: !!bankRefId(a.connection),
        statements: isStatementsAccount(a),
        imports: imports.filter((i) => i.account === String(a.id)),
      })),
  };
});
