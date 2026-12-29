/**
 * GET /api/org/past-books/years/:year?orgId — one fiscal year's past rows with
 * their lines, and what the labelling screen picks from: homes, funds,
 * vendors and accounts (docs/spec-past-books.md §13, §14). Every row of the
 * year comes at once, so the screen's filters and counts are over all of them.
 * The past rows are the ones `GET years` counts.
 *
 * Who: admins, `money:read`, the bookkeeper, a past books helper (PB.11);
 * then payments or funds. Once PB.11's schema is there, each row also carries
 * its notes, and a helper's suggested line names the helper.
 *
 * A row with no lines, in an open year, carries `suggestion`, computed on each
 * read and never stored (docs/spec-bank-learner.md §5).
 */
import { bankOrgId, bankRefId, booksStartFrom, guardBank } from "#core/server/utils/bank";
import { accountFundOf } from "#core/shared/bank/row-lines";
import { canEnterMoney } from "#core/server/utils/money-access";
import { readItemsBatch } from "#core/server/utils/directus-graphql";
import { ORG_GATE_KEY, gateOn } from "#core/server/utils/addons";
import { helpersReady, pastBooksGate, refusePast, suggestedByFields } from "#core/server/utils/past-books";
import { memberNameByUser, rowNoteOut, ROW_NOTE_FIELDS } from "#core/server/utils/past-helpers";
import { LINE_FIELDS, lineOut, rowYearOf, suggestionsFor } from "#core/server/utils/past-lines";
import { yearSpecs } from "#core/server/utils/past-year-rules";
import { RATE_FIELDS, UNIT_FACT_FIELDS } from "#core/server/utils/past-rate-routes";
import { unitFactsOf } from "#core/shared/billing/dues-plan";
import { memoryFactsFor, memoryIndex, memorySpec } from "#core/server/utils/bank-learner";
import { payeeKey } from "#core/shared/bank/payee-key";
import { duesPerBill, pastRateOf } from "#core/shared/bank/past-rates";
import { partyUnitLabel, partyVendorLabel } from "#core/server/utils/payment-names";

export default defineEventHandler(async (event) => {
  const year = Number(getRouterParam(event, "year"));
  if (!Number.isInteger(year) || year < 1990 || year > 2100) refusePast(400, "bad_year", "Choose a year.");
  const orgId = await bankOrgId(event, getQuery(event).orgId);
  const org = { organization: { _eq: orgId } };
  const { viewer, read } = await pastBooksGate(event, orgId, "canRead", "Past Years", {
    write: false,
    helper: true,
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
        fields: ["id", "date", "amount", "name", "merchant", "account", "unit", "vendor", "match_kind", "payee_key", "source", "note"],
        filter: { _and: [org, { removed_at: { _null: true } }, { pending: { _eq: false } }, past] },
        sort: ["date", "id"],
        limit: -1,
      },
      lines: { collection: "bank_row_lines", fields: [...LINE_FIELDS, ...suggestedByFields()], filter: org, sort: ["position"], limit: -1 },
      // The payee memory rides in this batch: one more spec, no more requests (spec §6.3).
      memory: memorySpec(orgId),
      ...(helpersReady() ? { notes: { collection: "past_row_notes", fields: [...ROW_NOTE_FIELDS], filter: org, sort: ["date_created"], limit: -1 } } : {}),
      units: { collection: "hoa_units", fields: [...UNIT_FACT_FIELDS], filter: org, sort: ["unit_number"], limit: -1 },
      rates: { collection: "past_rates", fields: [...RATE_FIELDS], filter: org, sort: ["from_month", "id"], limit: -1 },
      funds: { collection: "finance_funds", fields: ["id", "name", "kind"], filter: org, limit: -1 },
      vendors: { collection: "hoa_vendors", fields: ["id", "name", "company"], filter: org, limit: -1 },
      accounts: { collection: "bank_accounts", fields: ["id", "name", "mask", "fund"], filter: org, limit: -1 },
    }),
  )) as Record<string, any[]>;

  const linesOf = new Map<string, Record<string, any>[]>();
  for (const l of data.lines ?? []) {
    const row = String(bankRefId(l.row));
    linesOf.set(row, [...(linesOf.get(row) ?? []), l]);
  }
  const notesOf = new Map<string, Record<string, any>[]>();
  for (const n of data.notes ?? []) {
    const row = String(bankRefId(n.row));
    notesOf.set(row, [...(notesOf.get(row) ?? []), n]);
  }
  const nameOf = memberNameByUser(read.members ?? []);
  const made = (read.years ?? []).find((y) => Number(y.year) === year);
  const closer = read.closed?.[0]?.closed_by;
  const rates = (data.rates ?? []).map(pastRateOf);
  const facts = unitFactsOf(data.units ?? []);
  // Every past row, not only this year's: a transfer may straddle the year end.
  const memory = memoryIndex(data.memory);
  const now = new Date();
  const fundsOn = gateOn(read[ORG_GATE_KEY]?.[0], "funds");
  const funds = (data.funds ?? []).map((f) => ({ id: String(f.id), kind: (f.kind ?? null) as string | null }));
  // With funds on, an account with none of its own counts as Operating.
  const fundOfAccount = new Map((data.accounts ?? []).map((a) => [String(a.id), fundsOn ? accountFundOf({ fund: bankRefId(a.fund) }, funds) : bankRefId(a.fund)]));
  const operating = accountFundOf(null, funds);
  const vendorNames = new Map((data.vendors ?? []).map((v) => [String(v.id), partyVendorLabel(v)]));
  const suggestions =
    made?.state === "closed"
      ? null
      : suggestionsFor(data.rows ?? [], (id) => linesOf.has(id), (month) => duesPerBill(rates, facts, month), (r) => {
          const factsFor = (amount: unknown) => memoryFactsFor(memory, { amount, payeeKey: r.payee_key || payeeKey(r), name: r.name, merchant: r.merchant }, now, (id) => vendorNames.get(id) ?? null);
          const found = factsFor(r.amount);
          // A returned payment takes what that payee's payments are.
          const paid = Number(r.amount) > 0 && /^credit return:/i.test(String(r.name ?? "")) ? factsFor(-Number(r.amount)).memory : null;
          const refund = paid?.kind === "expense" ? { category: paid.category ?? null, vendorId: paid.vendorId ?? null } : null;
          // A remembered fund is for Operating accounts: one payee paid from two accounts keeps each one's fund.
          const own = fundOfAccount.get(String(bankRefId(r.account) ?? ""));
          return fundsOn && found.memory && own && own !== operating ? { ...found, refund, memory: { ...found.memory, fundId: own } } : { ...found, refund };
        }, {
          masks: new Map((data.accounts ?? []).flatMap((a) => (a.mask ? [[String(a.id), String(a.mask)] as const] : []))),
          // Its other side is gone or has nothing on it: a statement removed and uploaded again.
          lone: (id) => {
            const [l, more] = linesOf.get(id) ?? [];
            return !!l && !more && l.kind === "transfer" && !!bankRefId(l.confirmed_by) && !linesOf.has(String(bankRefId(l.other_row)));
          },
        });
  // The picker adds through the vendor routes, which ask this.
  const canAddVendors = viewer.access.canLabel && gateOn(read[ORG_GATE_KEY]?.[0], "expenses") && (await canEnterMoney(event, orgId));
  return {
    year,
    canAddVendors,
    state: (made?.state ?? null) as string | null,
    source: (made?.source ?? null) as string | null,
    closedAt: (made?.closed_at ?? null) as string | null,
    closedBy: closer && typeof closer === "object" ? [closer.first_name, closer.last_name].filter(Boolean).join(" ") || null : null,
    startDate: start,
    fundsOn,
    canLabel: viewer.access.canLabel,
    canUpload: viewer.access.canUpload,
    canReopen: viewer.access.canReopen,
    canNote: viewer.access.canNote && helpersReady(),
    canSuggest: viewer.access.canSuggest,
    canConfirmHelper: viewer.access.canConfirmHelper,
    /** Here as a past books helper only: Rows, Summary, Homes and Compare. */
    helper: viewer.helper && !viewer.access.canRead ? { level: viewer.helper.level, expiresAt: viewer.helper.expiresAt } : null,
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
        uploaded: r.source === "upload",
        /** The check or slip number and the bank's type, from the statement. */
        bankNote: r.source === "upload" ? ((r.note ?? null) as string | null) : null,
        lines: (linesOf.get(String(r.id)) ?? []).map((l) => {
          const by = bankRefId(l.suggested_by);
          return { ...lineOut(l), suggestedBy: by ? (nameOf(by) ?? "A helper") : null };
        }),
        notes: (notesOf.get(String(r.id)) ?? []).map((n) => rowNoteOut(n, nameOf)),
        payeeKey: (r.payee_key || payeeKey(r)) as string,
        suggestion: suggestions?.get(String(r.id)) ?? null,
      })),
    units: (data.units ?? []).map((u) => ({ id: String(u.id), label: partyUnitLabel(u) })),
    funds: (data.funds ?? []).map((f) => ({ id: String(f.id), name: String(f.name ?? "Fund") })),
    vendors: (data.vendors ?? []).map((v) => ({ id: String(v.id), name: partyVendorLabel(v) })),
    accounts: (data.accounts ?? []).map((a) => ({ id: String(a.id), name: (a.name ?? null) as string | null, mask: (a.mask ?? null) as string | null, fund: fundOfAccount.get(String(a.id)) ?? null })),
  };
});
