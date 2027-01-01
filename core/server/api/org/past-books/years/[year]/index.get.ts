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
 * read and never stored (docs/spec-bank-learner.md §5); none in a month
 * A row in a month shared with owners (`lockedMonths`) with no confirmed line
 * may still be labelled, once; one labelled after sharing carries
 * `afterSharing`: when and by whom.
 */
import { NOT_REFERENCE } from "#core/shared/vendors/history";
import { bankOrgId, bankRefId, booksStartFrom, guardBank } from "#core/server/utils/bank";
import { accountFundOf } from "#core/shared/bank/row-lines";
import { canEnterMoney } from "#core/server/utils/money-access";
import { readItemsBatch } from "#core/server/utils/directus-graphql";
import { ORG_GATE_KEY, gateOn } from "#core/server/utils/addons";
import { helpersReady, pastBooksGate, refusePast, suggestedByFields } from "#core/server/utils/past-books";
import { memberNameByUser, rowNoteOut, ROW_NOTE_FIELDS } from "#core/server/utils/past-helpers";
import { LINE_FIELDS, loanFundsOf, loanSpec, lineOut, rowYearOf, suggestionsFor } from "#core/server/utils/past-lines";
import { lockedMonthsIn, yearSpecs } from "#core/server/utils/past-year-rules";
import { labelledAfterSharing } from "#core/shared/bank/past-sharing";
import { RATE_FIELDS, UNIT_FACT_FIELDS } from "#core/server/utils/past-rate-routes";
import { unitFactsOf } from "#core/shared/billing/dues-plan";
import { memoryFactsFor, memoryIndex, memorySpec } from "#core/server/utils/bank-learner";
import { storedPayeeKey } from "#core/shared/bank/payee-key";
import { addMonths, duesPerBill, monthsBetween, owedTable, pastRateOf } from "#core/shared/bank/past-rates";
import { chargesByHome } from "#core/shared/bank/past-charges";
import { overridesOf } from "#core/server/utils/past-rate-routes";
import { PAYMENT_NAME_FIELDS, partyUnitLabel, partyVendorLabel, paymentNameFacts } from "#core/server/utils/payment-names";
import { projectPaymentsReady } from "#core/server/utils/project-payments";
import { isSchemaMissing } from "#core/server/bank/sync";
import { homeOfSender, isPastLink, type HomeAnswer, type HomePerson } from "#core/shared/bank/past-homes";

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
  const seesLoans = !viewer.helper || viewer.access.canRead;
  const specs: Record<string, any> = {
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
      // The project a payment was for (docs/spec-project-story.md): not a helper's to see.
      ...(seesLoans && projectPaymentsReady() ? { projects: { collection: "project_payments", fields: ["row", "project.id", "project.title"], filter: { ...org, row: { _nnull: true } }, limit: -1 } } : {}),
      units: { collection: "hoa_units", fields: [...UNIT_FACT_FIELDS], filter: org, sort: ["unit_number"], limit: -1 },
      rates: { collection: "past_rates", fields: [...RATE_FIELDS], filter: org, sort: ["from_month", "id"], limit: -1 },
      funds: { collection: "finance_funds", fields: ["id", "name", "kind"], filter: org, limit: -1 },
      vendors: { collection: "hoa_vendors", fields: ["id", "name", "company"], filter: { ...org, ...NOT_REFERENCE }, limit: -1 },
      accounts: { collection: "bank_accounts", fields: ["id", "name", "mask", "fund"], filter: org, limit: -1 },
      // Past books helpers cannot see loans.
      ...(seesLoans ? { loans: loanSpec(orgId) } : {}),
      // What a person typed a home owed in a month: the bills a payment's amount is read against.
      overrides: { collection: "past_years", fields: ["id", "overrides"], filter: org, limit: -1 },
      // Who is on each home, and the names saved on them: whose home a sender is (past-homes.ts).
      owners: {
        collection: "hoa_member_units",
        fields: ["unit_id", "member_type", "start_date", "end_date", "status", "member_id.first_name", "member_id.last_name"],
        filter: { unit_id: { organization: { _eq: orgId } } },
        limit: -1,
      },
      payerNames: { collection: "payment_names", fields: [...PAYMENT_NAME_FIELDS], filter: org, limit: -1 },
  };
  // The names on payments came after Past Years: without them the year still reads.
  const data = (await guardBank(async () => {
    try {
      return await readItemsBatch(specs);
    } catch (e) {
      if (!isSchemaMissing(e)) throw e;
      const { payerNames: _none, ...rest } = specs;
      return await readItemsBatch(rest);
    }
  })) as Record<string, any[]>;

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
  const projectsOf = new Map<string, Map<string, string>>();
  for (const p of data.projects ?? []) {
    const row = String(bankRefId(p.row));
    if (p.project?.id) projectsOf.set(row, (projectsOf.get(row) ?? new Map()).set(String(p.project.id), String(p.project.title ?? "Project")));
  }
  const nameOf = memberNameByUser(read.members ?? []);
  const made = (read.years ?? []).find((y) => Number(y.year) === year);
  const lockedMonths = [...lockedMonthsIn(read)].filter((m) => rowYearOf(`${m}-01`, read) === year).sort();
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
  const keyOf = (r: Record<string, any>): string => storedPayeeKey(r);
  // The homes each sender's confirmed money-in rows name.
  const confirmed = new Map<string, string[]>();
  for (const r of data.rows ?? []) {
    const key = Number(r.amount) > 0 ? keyOf(r) : "";
    const homes = key ? (linesOf.get(String(r.id)) ?? []).flatMap((l) => (bankRefId(l.confirmed_by) && bankRefId(l.unit) ? [String(bankRefId(l.unit))] : [])) : [];
    if (homes.length) confirmed.set(key, [...(confirmed.get(key) ?? []), ...homes]);
  }
  const homeFacts = {
    confirmed,
    names: (data.payerNames ?? []).map(paymentNameFacts),
    people: (data.owners ?? []).flatMap((l): HomePerson[] => {
      const person = typeof l.member_id === "object" ? l.member_id : null;
      const unitId = bankRefId(l.unit_id);
      if (!unitId || !person || !isPastLink(l)) return [];
      return [{ unitId: String(unitId), first: person.first_name ?? "", last: person.last_name ?? "", from: l.start_date ?? null, to: l.end_date ?? null, owner: l.member_type === "owner" }];
    }),
    labels: new Map((data.units ?? []).map((u) => [String(u.id), partyUnitLabel(u)])),
  };
  const senders = new Map<string, HomeAnswer>();
  const startMonth = start ? start.slice(0, 7) : null;
  const first = rates.map((r) => r.fromMonth).sort()[0];
  const charges = startMonth && first && first < startMonth
    ? chargesByHome(owedTable(rates, facts, monthsBetween(first, addMonths(startMonth, -1)), overridesOf(data.overrides ?? [])), startMonth)
    : undefined;
  const suggestions =
    made?.state === "closed"
      ? null
      : suggestionsFor(data.rows ?? [], (id) => linesOf.has(id), (month) => duesPerBill(rates, facts, month), (r) => {
          const factsFor = (amount: unknown) => memoryFactsFor(memory, { amount, payeeKey: keyOf(r), name: r.name, merchant: r.merchant }, now, (id) => vendorNames.get(id) ?? null);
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
        }, (r) => {
          if (!(Number(r.amount) > 0)) return null;
          const found = homeOfSender({ name: String(r.name || r.merchant || ""), date: String(r.date).slice(0, 10), payeeKey: keyOf(r) }, homeFacts);
          senders.set(String(r.id), found);
          return found;
        }, (r) => {
          const own = fundOfAccount.get(String(bankRefId(r.account) ?? "")) ?? null;
          const kind = funds.find((f) => f.id === (own ?? operating))?.kind ?? null;
          return { fundId: fundsOn ? own : null, fundKind: kind };
        }, charges);
  // The picker adds through the vendor routes, which ask this.
  const canAddVendors = viewer.access.canLabel && gateOn(read[ORG_GATE_KEY]?.[0], "expenses") && (await canEnterMoney(event, orgId));
  const afterSharingOf = (r: Record<string, any>) => {
    if (!lockedMonths.includes(String(r.date).slice(0, 7))) return null;
    const after = labelledAfterSharing((linesOf.get(String(r.id)) ?? []).map((l) => ({ by: bankRefId(l.confirmed_by), at: l.confirmed_at })), made?.shared_at);
    return after ? { at: after.at, by: nameOf(after.by) ?? "Someone" } : null;
  };
  return {
    year,
    canAddVendors,
    /** Each home's past bills: what the screen reads an answered question against (Q2). */
    charges: viewer.access.canLabel && made?.state !== "closed" && charges ? Object.fromEntries(charges) : undefined,
    state: (made?.state ?? null) as string | null,
    source: (made?.source ?? null) as string | null,
    /** The last month owners see, and every month shared: a labelled row there is read only. */
    sharedThrough: lockedMonths.at(-1) ?? null,
    lockedMonths,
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
          return { ...lineOut(l), ...(seesLoans ? {} : { loan: null }), suggestedBy: by ? (nameOf(by) ?? "A helper") : null };
        }),
        notes: (notesOf.get(String(r.id)) ?? []).map((n) => rowNoteOut(n, nameOf)),
        projects: [...(projectsOf.get(String(r.id)) ?? [])].map(([id, title]) => ({ id, title })),
        payeeKey: keyOf(r),
        suggestion: suggestions?.get(String(r.id)) ?? null,
        afterSharing: afterSharingOf(r),
        /** Why no home is suggested, when the sender is on several. */
        homeChoice: suggestions?.get(String(r.id))?.unit ? null : ((s) => (s && "choose" in s ? s.reason : null))(senders.get(String(r.id))),
      })),
    units: (data.units ?? []).map((u) => ({ id: String(u.id), label: partyUnitLabel(u) })),
    ...(data.loans?.length
      ? { loans: ((byId) => data.loans!.map((l) => ({ id: String(l.id), name: String(l.title ?? "Loan"), fund: byId.get(String(l.id)) ?? null, ...(bankRefId(l.lender) ? { lender: bankRefId(l.lender)! } : {}) })))(loanFundsOf(data.loans, funds, fundsOn)) }
      : {}),
    funds: (data.funds ?? []).map((f) => ({ id: String(f.id), name: String(f.name ?? "Fund"), kind: (f.kind ?? null) as string | null })),
    vendors: (data.vendors ?? []).map((v) => ({ id: String(v.id), name: partyVendorLabel(v) })),
    accounts: (data.accounts ?? []).map((a) => ({ id: String(a.id), name: (a.name ?? null) as string | null, mask: (a.mask ?? null) as string | null, fund: fundOfAccount.get(String(a.id)) ?? null })),
  };
});
