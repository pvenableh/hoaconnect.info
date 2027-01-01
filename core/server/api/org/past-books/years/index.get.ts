/**
 * GET /api/org/past-books/years?orgId — progress per fiscal year
 * (docs/spec-past-books.md §4.3, §13): the past rows (uploaded, or dated
 * before the books' start) and how many are labelled, partly labelled or
 * not yet, with the dollars not yet labelled. Suggestions count as not
 * labelled. Years with rows and years already made are both listed.
 *
 * Who: admins, `money:read`, the bookkeeper, a past books helper (PB.11); then
 * payments or funds. `helper` says what a helper may do here.
 *
 * `ownerNotes` counts the owners' Something Looks Wrong notes on a year with no
 * answer, for the count on Setup. Only those who read Past Years get it.
 */
import { bankOrgId, bankRefId, booksStartFrom, guardBank } from "#core/server/utils/bank";
import { readItemsBatch } from "#core/server/utils/directus-graphql";
import { pastBooksGate } from "#core/server/utils/past-books";
import { rowYearOf } from "#core/server/utils/past-lines";
import { lockedMonthsIn, yearSpecs } from "#core/server/utils/past-year-rules";
import { cents } from "#core/shared/money/charge-corrections";
import { rowState } from "#core/shared/bank/row-lines";

export default defineEventHandler(async (event) => {
  const orgId = await bankOrgId(event, getQuery(event).orgId);
  const { viewer, read } = await pastBooksGate(event, orgId, "canRead", "Past Years", { write: false, helper: true, specs: yearSpecs(orgId) });
  const start = booksStartFrom(read);
  const org = { organization: { _eq: orgId } };
  const past = start ? { _or: [{ source: { _eq: "upload" } }, { date: { _lt: start } }] } : { source: { _eq: "upload" } };
  const data = (await guardBank(() =>
    readItemsBatch({
      rows: { collection: "bank_transactions", fields: ["id", "date", "amount"], filter: { _and: [org, { removed_at: { _null: true } }, { pending: { _eq: false } }, past] }, limit: -1 },
      lines: { collection: "bank_row_lines", fields: ["id", "row", "amount", "kind", "confirmed_by"], filter: org, limit: -1 },
      // One more read in this batch; a helper never sees owners' messages.
      ...(viewer.access.canRead ? { ownerNotes: { collection: "past_year_notes", fields: ["id", "year"], filter: { ...org, state: { _eq: "open" } }, limit: -1 } } : {}),
    }),
  )) as Record<string, any[]>;

  const linesOf = new Map<string, Array<{ amountCents: number; kind: string; confirmed: boolean }>>();
  for (const l of data.lines ?? []) {
    const row = String(bankRefId(l.row));
    linesOf.set(row, [...(linesOf.get(row) ?? []), { amountCents: cents(l.amount), kind: l.kind, confirmed: !!bankRefId(l.confirmed_by) }]);
  }
  type Tally = { rows: number; labelled: number; partly: number; unlabelled: number; unlabelledCents: number };
  const tally = new Map<number, Tally>();
  const of = (y: number) => tally.get(y) ?? (tally.set(y, { rows: 0, labelled: 0, partly: 0, unlabelled: 0, unlabelledCents: 0 }), tally.get(y)!);
  for (const r of data.rows ?? []) {
    const t = of(rowYearOf(r.date, read));
    const rowCents = cents(r.amount);
    const lines = linesOf.get(String(r.id)) ?? [];
    const state = rowState(lines, rowCents);
    t.rows++;
    if (state === "labelled") continue;
    if (state === "partly") t.partly++;
    else t.unlabelled++;
    const done = lines.filter((l) => l.confirmed && l.kind !== "unexplained").reduce((s, l) => s + l.amountCents, 0);
    t.unlabelledCents += Math.abs(rowCents - done);
  }
  const made = new Map((read.years ?? []).map((y) => [Number(y.year), y]));
  for (const y of made.keys()) of(y);
  const locked = [...lockedMonthsIn(read)].sort();
  const waiting = new Map<number, number>();
  for (const n of data.ownerNotes ?? []) waiting.set(Number(n.year), (waiting.get(Number(n.year)) ?? 0) + 1);
  const years = [...tally.entries()]
    .sort(([a], [b]) => b - a)
    .map(([year, t]) => {
      const y = made.get(year);
      const lockedMonths = locked.filter((m) => rowYearOf(`${m}-01`, read) === year);
      return {
        year,
        id: y ? String(y.id) : null,
        source: y?.source ?? null,
        state: y?.state ?? null,
        /** The last month owners see, and every month that is read only for it. */
        sharedThrough: lockedMonths.at(-1) ?? null,
        lockedMonths,
        rows: t.rows,
        labelled: t.rows - t.partly - t.unlabelled,
        partly: t.partly,
        unlabelled: t.unlabelled,
        notLabelled: t.unlabelledCents / 100,
        ownerNotes: waiting.get(year) ?? 0,
      };
    });
  return {
    startDate: start,
    canLabel: viewer.access.canLabel,
    canUpload: viewer.access.canUpload,
    canGrant: viewer.access.canGrant,
    helper: viewer.helper && !viewer.access.canRead ? { level: viewer.helper.level, expiresAt: viewer.helper.expiresAt } : null,
    years,
  };
});
