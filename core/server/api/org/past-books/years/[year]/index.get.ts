/**
 * GET /api/org/past-books/years/:year?orgId — one fiscal year's past rows with
 * their lines, and what the labelling screen picks from: homes, funds,
 * vendors and accounts (docs/spec-past-books.md §13, §14). Every row of the
 * year comes at once, so the screen's filters and counts are over all of them.
 * The past rows are the ones `GET years` counts.
 *
 * Who: admins, `money:read`, the bookkeeper; then payments or funds.
 */
import { bankOrgId, bankRefId, booksStartFrom, guardBank } from "#core/server/utils/bank";
import { readItemsBatch } from "#core/server/utils/directus-graphql";
import { ORG_GATE_KEY, moduleOn } from "#core/server/utils/addons";
import { pastBooksGate, refusePast } from "#core/server/utils/past-books";
import { LINE_FIELDS, lineOut, rowYearOf, yearSpecs } from "#core/server/utils/past-lines";
import { partyUnitLabel, partyVendorLabel } from "#core/server/utils/payment-names";

export default defineEventHandler(async (event) => {
  const year = Number(getRouterParam(event, "year"));
  if (!Number.isInteger(year) || year < 1990 || year > 2100) refusePast(400, "bad_year", "Choose a year.");
  const orgId = await bankOrgId(event, getQuery(event).orgId);
  const org = { organization: { _eq: orgId } };
  const { viewer, read } = await pastBooksGate(event, orgId, "canRead", "Past Years", {
    write: false,
    specs: {
      ...yearSpecs(orgId),
      closed: { collection: "past_years", fields: ["id", "closed_by.first_name", "closed_by.last_name"], filter: { ...org, year: { _eq: year } }, limit: 1 },
    },
  });
  const start = booksStartFrom(read);
  const past = start ? { _or: [{ source: { _eq: "upload" } }, { date: { _lt: start } }] } : { source: { _eq: "upload" } };
  const data = (await guardBank(() =>
    readItemsBatch({
      rows: {
        collection: "bank_transactions",
        fields: ["id", "date", "amount", "name", "merchant", "account", "unit", "vendor"],
        filter: { _and: [org, { removed_at: { _null: true } }, { pending: { _eq: false } }, past] },
        sort: ["date", "id"],
        limit: -1,
      },
      lines: { collection: "bank_row_lines", fields: [...LINE_FIELDS], filter: org, sort: ["position"], limit: -1 },
      units: { collection: "hoa_units", fields: ["id", "unit_number"], filter: org, sort: ["unit_number"], limit: -1 },
      funds: { collection: "finance_funds", fields: ["id", "name"], filter: org, limit: -1 },
      vendors: { collection: "hoa_vendors", fields: ["id", "name", "company"], filter: org, limit: -1 },
      accounts: { collection: "bank_accounts", fields: ["id", "name", "mask", "fund"], filter: org, limit: -1 },
    }),
  )) as Record<string, any[]>;

  const linesOf = new Map<string, Record<string, any>[]>();
  for (const l of data.lines ?? []) {
    const row = String(bankRefId(l.row));
    linesOf.set(row, [...(linesOf.get(row) ?? []), l]);
  }
  const made = (read.years ?? []).find((y) => Number(y.year) === year);
  const closer = read.closed?.[0]?.closed_by;
  const modules = read[ORG_GATE_KEY]?.[0]?.modules;
  return {
    year,
    state: (made?.state ?? null) as string | null,
    source: (made?.source ?? null) as string | null,
    closedAt: (made?.closed_at ?? null) as string | null,
    closedBy: closer && typeof closer === "object" ? [closer.first_name, closer.last_name].filter(Boolean).join(" ") || null : null,
    startDate: start,
    fundsOn: moduleOn(modules, "funds"),
    canLabel: viewer.access.canLabel,
    canUpload: viewer.access.canUpload,
    canReopen: viewer.access.canReopen,
    rows: (data.rows ?? [])
      .filter((r) => rowYearOf(r.date, read) === year)
      .map((r) => ({
        id: String(r.id),
        date: String(r.date).slice(0, 10),
        amount: Number(r.amount),
        name: (r.name || r.merchant || "") as string,
        account: bankRefId(r.account),
        unit: bankRefId(r.unit),
        vendor: bankRefId(r.vendor),
        lines: (linesOf.get(String(r.id)) ?? []).map(lineOut),
      })),
    units: (data.units ?? []).map((u) => ({ id: String(u.id), label: partyUnitLabel(u) })),
    funds: (data.funds ?? []).map((f) => ({ id: String(f.id), name: String(f.name ?? "Fund") })),
    vendors: (data.vendors ?? []).map((v) => ({ id: String(v.id), name: partyVendorLabel(v) })),
    accounts: (data.accounts ?? []).map((a) => ({ id: String(a.id), name: (a.name ?? null) as string | null, mask: (a.mask ?? null) as string | null, fund: bankRefId(a.fund) })),
  };
});
