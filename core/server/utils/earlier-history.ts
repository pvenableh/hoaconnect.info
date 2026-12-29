/**
 * Earlier history for owners (package PB.7a, docs/spec-past-books.md §10, §11,
 * §13; plan §2.7). The reads behind three readers of one pure builder
 * (`earlierHistory`):
 *
 *   ownerHistory     GET /api/org/my-account/earlier-history: the caller's own
 *                    homes, own ownership dates, shared years only
 *   previewHistory   GET past-books/years/:year/owner-view: one home as its
 *                    owner will see it, shared or not (admins, the Treasurer)
 *   (share, notes and the reference ledger below write)
 *
 * Nothing here is read by a balance, a statement, a notice or the books check
 * (tests/shared/earlier-history-imports.test.ts). Sharing sends nothing: an
 * owner finds the year on My account. A note's answer shows there too.
 */
import type { H3Event } from "h3";
import * as sdk from "@directus/sdk";
import { readFile } from "@directus/sdk";
import { cents } from "#core/shared/money/charge-corrections";
import { earlierHistory, homesWithoutStart, ownershipOf, type EarlierNote, type EarlierYear, type HistoryLine, type Ownership } from "#core/shared/money/earlier-history";
import { matchReferenceHomes, parseReferenceLedger, type ReferenceRow } from "#core/shared/bank/reference-ledger";
import { monthsOfYear } from "#core/shared/bank/past-summary";
import { owedTable, pastRateOf } from "#core/shared/bank/past-rates";
import { unitFactsOf } from "#core/shared/billing/dues-plan";
import { fiscalYearOf, fiscalYearRange } from "#core/shared/finance/reports";
import { buildPastYearSharedEntry } from "#core/shared/ledger/entries";
import { bankRefId, booksStartFrom, booksStartSpecs, guardBank } from "#core/server/utils/bank";
import { readItemsBatch } from "#core/server/utils/directus-graphql";
import { startMonthOf } from "#core/server/utils/financial-reports";
import { overridesOf, RATE_FIELDS, UNIT_FACT_FIELDS } from "#core/server/utils/past-rate-routes";
import { pastBooksGate, refusePast, type PastBooksViewer } from "#core/server/utils/past-books";
import { yearScopeKey } from "#core/server/utils/past-lines";
import { typedMonthsSpec, typedYearsOf } from "#core/server/utils/past-year-rules";
import { unitWords } from "#core/server/utils/my-account";
import { orgToday, ownedSinceRefusal, writeOwnedSince } from "#core/server/utils/owned-since";
import { createAs, createManyAs } from "#core/server/utils/create-as";
import { storeRecordUpload } from "#core/server/utils/private-uploads";
import { streamDirectusFile } from "#core/server/utils/asset-stream";
import { orgName } from "#core/server/utils/org-name";

const updateItem = (...a: unknown[]) => (sdk as any).updateItem(...a);
const deleteItems = (...a: unknown[]) => (sdk as any).deleteItems(...a);

/** The kinds of line an owner's history reads. Every other kind is the board's. */
export const OWNER_LINE_KINDS = ["owner_payment", "paid_ahead", "owner_refund"] as const;

export const SHARE_YEAR_FIELDS = ["id", "year", "source", "state", "closed_at", "shared_at", "shared_by", "unshared_at", "overrides"] as const;

/** A year owners may read: shared and not taken back. */
export const isShared = (y: { shared_at?: unknown; unshared_at?: unknown } | null | undefined): boolean => !!y?.shared_at && !y?.unshared_at;

const sharedFilter = (orgId: string) => ({ organization: { _eq: orgId }, shared_at: { _nnull: true }, unshared_at: { _null: true } });

// ── The history of some homes in some years ─────────────────────────────────

interface Home {
  unitId: string;
  ownership: Ownership[];
}

/** The reads the builder needs for these homes and years, beside the caller's. */
function historySpecs(orgId: string, unitIds: readonly string[], years: readonly Record<string, any>[]): Record<string, any> {
  const org = { organization: { _eq: orgId } };
  const statementYears = years.filter((y) => y.source !== "reference_ledger").map((y) => String(y.id));
  const referenceYears = years.filter((y) => y.source === "reference_ledger").map((y) => Number(y.year));
  const units = [...unitIds];
  return {
    ...booksStartSpecs(orgId),
    histOrg: { collection: "hoa_organizations", fields: ["id", "fiscal_year_start_month"], filter: { id: { _eq: orgId } }, limit: 1 },
    histUnits: { collection: "hoa_units", fields: [...UNIT_FACT_FIELDS], filter: org, limit: -1 },
    ...(statementYears.length
      ? {
        histRates: { collection: "past_rates", fields: [...RATE_FIELDS], filter: org, sort: ["from_month", "id"], limit: -1 },
        histLines: {
          collection: "bank_row_lines",
          fields: ["id", "kind", "unit", "amount", "for_months", "confirmed_by", "confirmed_at", "row.id", "row.date", "row.name", "row.merchant"],
          filter: {
            ...org,
            unit: { _in: units },
            kind: { _in: [...OWNER_LINE_KINDS] },
            confirmed_by: { _nnull: true },
            row: { removed_at: { _null: true }, pending: { _eq: false } },
          },
          limit: -1,
        },
        histCarried: {
          collection: "opening_adjustments",
          fields: ["id", "unit", "amount", "fees_amount", "status", "posted_at", "past_year"],
          filter: { ...org, kind: { _eq: "owner" }, status: { _eq: "posted" }, unit: { _in: units }, past_year: { _in: statementYears } },
          limit: -1,
        },
      }
      : {}),
    ...(referenceYears.length
      ? {
        histReference: {
          collection: "past_reference_rows",
          fields: ["id", "year", "unit", "date", "description", "charged", "paid", "date_created", "date_updated"],
          filter: { ...org, unit: { _in: units }, year: { _in: referenceYears } },
          sort: ["date", "id"],
          limit: -1,
        },
      }
      : {}),
  };
}

/** Every (home, year) the owner held the home in, newest year first. */
function historiesFrom(read: Record<string, any[]>, homes: readonly Home[], years: readonly Record<string, any>[]): EarlierYear[] {
  const start = booksStartFrom(read);
  const startMonth = startMonthOf(read.histOrg?.[0]);
  const unitRows = read.histUnits ?? [];
  const label = new Map(unitRows.map((u) => [String(u.id), unitWords(u.unit_number)]));
  const rates = (read.histRates ?? []).map(pastRateOf);
  const facts = unitFactsOf(unitRows);
  const lines: Array<HistoryLine & { id: string }> = (read.histLines ?? []).map((l) => ({
    id: String(l.id),
    kind: String(l.kind),
    unitId: bankRefId(l.unit),
    cents: cents(l.amount),
    forMonths: Array.isArray(l.for_months) ? l.for_months.map((m: any) => ({ month: String(m.month), cents: Number(m.cents ?? 0) })) : null,
    confirmed: !!bankRefId(l.confirmed_by),
    confirmedAt: l.confirmed_at ?? null,
    rowId: bankRefId(l.row),
    rowDate: String(l.row?.date ?? "").slice(0, 10),
    rowName: l.row?.name ?? null,
    rowMerchant: l.row?.merchant ?? null,
  }));
  const overrides = overridesOf(years as Record<string, any>[]);
  const out: EarlierYear[] = [];
  for (const y of [...years].sort((a, b) => Number(b.year) - Number(a.year))) {
    const year = Number(y.year);
    const months = monthsOfYear(year, startMonth, start);
    const source = y.source === "reference_ledger" ? "reference_ledger" : "statements";
    const owed = source === "statements" && rates.length && months.length ? owedTable(rates, facts, months, overrides) : null;
    for (const h of homes) {
      const built = earlierHistory({
        year,
        source,
        unitId: h.unitId,
        unitLabel: label.get(h.unitId) ?? "Unit",
        months,
        ownership: h.ownership,
        lines: lines.filter((l) => l.unitId === h.unitId),
        owed: owed?.get(h.unitId)?.map((m) => ({ month: m.month, lines: m.lines.map((l) => ({ title: l.title, cents: l.cents })) })) ?? null,
        reference: (read.histReference ?? [])
          .filter((r) => Number(r.year) === year && bankRefId(r.unit) === h.unitId)
          .map((r) => ({ date: String(r.date).slice(0, 10), description: r.description ?? null, chargedCents: cents(r.charged ?? 0), paidCents: cents(r.paid ?? 0), changedAt: r.date_updated ?? r.date_created ?? null })),
        broughtForward: (read.histCarried ?? [])
          .filter((a) => bankRefId(a.unit) === h.unitId && bankRefId(a.past_year) === String(y.id))
          .map((a) => ({ cents: cents(a.amount) + cents(a.fees_amount ?? 0), postedAt: a.posted_at ?? null })),
        sharedAt: y.shared_at ?? null,
      });
      if (built) out.push(built);
    }
  }
  return out;
}

// ── The owner's own ─────────────────────────────────────────────────────────

const NOTE_FIELDS = ["id", "year", "unit", "member", "note", "file", "state", "answer", "answered_at", "date_created"] as const;

const noteOut = (n: Record<string, any>): EarlierNote => ({
  id: String(n.id),
  year: Number(n.year),
  unitId: bankRefId(n.unit),
  note: String(n.note ?? ""),
  hasPhoto: !!bankRefId(n.file),
  state: n.state === "answered" ? "answered" : "open",
  answer: n.answer ?? null,
  answeredAt: n.answered_at ?? null,
  sentAt: n.date_created ?? null,
});

/** The caller's own links and the community's shared years: the first read of the owner's route. */
function ownerSpecs(orgId: string, memberId: string): Record<string, any> {
  return {
    ownLinks: {
      collection: "hoa_member_units",
      fields: ["id", "unit_id", "member_type", "start_date", "end_date", "status"],
      filter: { member_id: { id: { _eq: memberId } }, unit_id: { organization: { _eq: orgId } } },
      limit: 200,
    },
    ownPerson: { collection: "hoa_members", fields: ["id", "member_type"], filter: { id: { _eq: memberId }, organization: { _eq: orgId } }, limit: 1 },
    sharedYears: { collection: "past_years", fields: [...SHARE_YEAR_FIELDS], filter: sharedFilter(orgId), sort: ["-year"], limit: -1 },
  };
}

function homesOfLinks(read: Record<string, any[]>): Home[] {
  const fallback = read.ownPerson?.[0]?.member_type ?? null;
  const own = ownershipOf(
    (read.ownLinks ?? []).map((l) => ({
      unitId: bankRefId(l.unit_id),
      memberType: l.member_type ?? null,
      memberDefault: fallback,
      start: l.start_date ?? null,
      end: l.end_date ?? null,
      archived: l.status === "archived",
    })),
  );
  return [...own.entries()].map(([unitId, ownership]) => ({ unitId, ownership }));
}

/**
 * An owner's earlier history: every shared year of every home they own or
 * owned, cut to their own ownership. A tenant, a representative or someone
 * with no shared year gets `years: []` after one read.
 */
export async function ownerHistory(orgId: string, memberId: string, unitId: string | null): Promise<{ years: EarlierYear[]; notes: EarlierNote[] }> {
  const first = (await guardBank(() => readItemsBatch(ownerSpecs(orgId, memberId)))) as Record<string, any[]>;
  const homes = homesOfLinks(first).filter((h) => !unitId || h.unitId === unitId);
  const years = first.sharedYears ?? [];
  if (!homes.length || !years.length) return { years: [], notes: [] };
  const read = (await guardBank(() =>
    readItemsBatch({
      ...historySpecs(orgId, homes.map((h) => h.unitId), years),
      ownNotes: {
        collection: "past_year_notes",
        fields: [...NOTE_FIELDS],
        filter: { organization: { _eq: orgId }, member: { _eq: memberId }, year: { _in: years.map((y) => Number(y.year)) } },
        sort: ["date_created"],
        limit: 200,
      },
    }),
  )) as Record<string, any[]>;
  const built = historiesFrom(read, homes, years);
  const shown = new Set(built.map((y) => `${y.year}|${y.unitId}`));
  return { years: built, notes: (read.ownNotes ?? []).map(noteOut).filter((n) => shown.has(`${n.year}|${n.unitId}`)) };
}

// ── Preview as an owner (admins, the Treasurer) ─────────────────────────────

/**
 * One home in one year exactly as its owner will see it: cut at the dates of
 * the home's owner today, shared or not. A home with no owner on record shows
 * the whole year, and says so.
 */
export async function previewHistory(event: H3Event, orgId: string, year: number, unitId: string) {
  const org = { organization: { _eq: orgId } };
  const { read: gate } = await pastBooksGate(event, orgId, "canUpload", "Previewing a home as its owner", {
    write: false,
    specs: {
      pvYear: { collection: "past_years", fields: [...SHARE_YEAR_FIELDS], filter: { ...org, year: { _eq: year } }, limit: 1 },
      pvUnit: { collection: "hoa_units", fields: ["id", "unit_number"], filter: { ...org, id: { _eq: unitId } }, limit: 1 },
      pvLinks: {
        collection: "hoa_member_units",
        fields: ["id", "member_id.id", "member_id.member_type", "member_id.first_name", "member_id.last_name", "member_type", "start_date", "end_date", "status"],
        filter: { unit_id: { _eq: unitId } },
        limit: 200,
      },
    },
  });
  const y = gate.pvYear?.[0];
  if (!y) refusePast(404, "no_year", `${year} is not in Past Years.`);
  if (!gate.pvUnit?.[0]) refusePast(404, "no_home", "That home is not in this community.");
  const today = new Date().toISOString().slice(0, 10);
  const owners = (gate.pvLinks ?? []).filter((l) => l.status !== "archived" && (l.member_type ?? l.member_id?.member_type) === "owner");
  const current = owners.filter((l) => (!l.start_date || String(l.start_date).slice(0, 10) <= today) && (!l.end_date || String(l.end_date).slice(0, 10) >= today));
  const member = current[0]?.member_id ?? null;
  const ownerName = member ? [member.first_name, member.last_name].filter(Boolean).join(" ") || "The owner" : null;
  const ownership: Ownership[] = member
    ? current
        .filter((l) => bankRefId(l.member_id) === bankRefId(member) && l.start_date)
        .map((l) => ({ start: String(l.start_date).slice(0, 10), end: l.end_date ? String(l.end_date).slice(0, 10) : null }))
    : [{ start: null, end: null }];
  // An owner link with no start date shows its owner nothing (PB.9): so does the preview.
  if (member && !ownership.length) {
    return {
      year,
      unitId,
      shared: isShared(y),
      owner: null,
      ownerWords: `${ownerName} has no start date on this home, so they see nothing until the day they took over is added.`,
      history: null,
    };
  }
  const read = (await guardBank(() => readItemsBatch(historySpecs(orgId, [unitId], [y!])))) as Record<string, any[]>;
  const history = historiesFrom(read, [{ unitId, ownership }], [y!])[0] ?? null;
  return {
    year,
    unitId,
    shared: isShared(y),
    owner: ownerName,
    ownerWords: member ? null : "No owner on record today: the whole year is shown.",
    history,
  };
}

// ── Share with Owners / Unshare ─────────────────────────────────────────────

/** The community's owner links with no start date, its fiscal start and its past years: the share check's reads. */
function noStartSpecs(orgId: string): Record<string, any> {
  return {
    nsLinks: {
      collection: "hoa_member_units",
      fields: ["id", "unit_id.id", "unit_id.unit_number", "member_type", "member_id.id", "member_id.member_type", "member_id.first_name", "member_id.last_name", "start_date", "end_date", "status"],
      filter: { unit_id: { organization: { _eq: orgId } }, start_date: { _null: true } },
      limit: -1,
    },
    nsOrg: { collection: "hoa_organizations", fields: ["id", "fiscal_year_start_month", "timezone"], filter: { id: { _eq: orgId } }, limit: 1 },
    nsYears: { collection: "past_years", fields: ["id", "year"], filter: { organization: { _eq: orgId } }, limit: -1 },
    nsEnded: {
      collection: "hoa_member_units",
      fields: ["id", "unit_id.id", "member_type", "member_id.member_type", "member_id.first_name", "member_id.last_name", "end_date", "status"],
      filter: { unit_id: { organization: { _eq: orgId } }, end_date: { _nnull: true } },
      limit: -1,
    },
  };
}

const listWords = (xs: readonly string[]) => (xs.length < 2 ? xs.join("") : `${xs.slice(0, -1).join(", ")} and ${xs.at(-1)}`);

const personName = (p: any): string => (p && typeof p === "object" ? [p.first_name, p.last_name].filter(Boolean).join(" ") || "An owner" : "An owner");

const ownerLinkOf = (l: Record<string, any>) => ({
  unitId: bankRefId(l.unit_id),
  memberType: l.member_type ?? null,
  memberDefault: l.member_id?.member_type ?? null,
  start: l.start_date ?? null,
  end: l.end_date ?? null,
  archived: l.status === "archived",
});

export interface NoStartHome {
  unitId: string;
  label: string;
  owners: Array<{ linkId: string; name: string; endDate: string | null }>;
  /** Ownerships of this home recorded as ended since the oldest year began: read before confirming. */
  ended: Array<{ name: string; endDate: string }>;
}

export interface NoStart {
  /** The oldest year in Past Years, and its first day: what "Owned This Home Before" sets. */
  oldestYear: number;
  oldestDay: string;
  homes: NoStartHome[];
}

/** The homes stopping `year` from being shared, in unit order; null when none. */
function noStartOf(read: Record<string, any[]>, year: number): NoStart | null {
  const links = read.nsLinks ?? [];
  const startMonth = startMonthOf(read.nsOrg?.[0]);
  const first = fiscalYearRange(year, startMonth).start;
  const units = homesWithoutStart(links.map(ownerLinkOf), first);
  if (!units.length) return null;
  const oldestYear = Math.min(year, ...(read.nsYears ?? []).map((y) => Number(y.year)));
  const oldestDay = fiscalYearRange(oldestYear, startMonth).start;
  const isOwner = (l: Record<string, any>) => (l.member_type ?? l.member_id?.member_type) === "owner" && l.status !== "archived";
  const homes = units.map((unitId): NoStartHome => {
    const own = links.filter((l) => bankRefId(l.unit_id) === unitId && isOwner(l));
    return {
      unitId,
      label: unitWords(own[0]?.unit_id?.unit_number),
      owners: own
        .map((l) => ({ linkId: String(l.id), name: personName(l.member_id), endDate: l.end_date ? String(l.end_date).slice(0, 10) : null }))
        .filter((o) => !o.endDate || o.endDate >= first),
      ended: (read.nsEnded ?? [])
        .filter((l) => bankRefId(l.unit_id) === unitId && isOwner(l) && String(l.end_date).slice(0, 10) >= oldestDay)
        .map((l) => ({ name: personName(l.member_id), endDate: String(l.end_date).slice(0, 10) })),
    };
  });
  homes.sort((a, b) => a.label.localeCompare(b.label, undefined, { numeric: true }));
  return { oldestYear, oldestDay, homes };
}

/**
 * Why the year cannot be shared yet: a home in it has an owner with no start
 * date, who would see nothing (PB.9, Peter 2026-12-13). Names the homes.
 */
function noStartProblem(noStart: NoStart | null): string | null {
  if (!noStart) return null;
  const names = noStart.homes.map((h) => h.label);
  return `Add the day each owner took over first: ${listWords(names)} ${names.length === 1 ? "has an owner" : "have owners"} with no start date, who would see nothing.`;
}

/**
 * "Owned This Home Before <oldest year>" for one home (PB.9b): its owner links
 * with no start date get that year's first day, and each is logged.
 */
export async function confirmOwnedBefore(event: H3Event, orgId: string, year: number, unitId: string) {
  const { viewer, read } = await pastBooksGate(event, orgId, "canUpload", "Confirming who owned a home", { write: true, specs: noStartSpecs(orgId) });
  const noStart = noStartOf(read, year);
  const home = noStart?.homes.find((h) => h.unitId === unitId);
  if (!noStart || !home) refusePast(409, "nothing_to_confirm", "That home has no owner waiting for a start date.");
  const refusal = home!.owners.map((o) => ownedSinceRefusal(noStart!.oldestDay, o.endDate, orgToday(read.nsOrg?.[0]))).find(Boolean);
  if (refusal) refusePast(422, "bad_date", refusal);
  const actor = actorOf(viewer, read.members ?? []);
  for (const o of home!.owners) {
    await writeOwnedSince({
      orgId,
      link: { id: (read.nsLinks ?? []).find((l) => String(l.id) === o.linkId)!.id, unitId, unitLabel: home!.label, ownerName: o.name, previous: null },
      startDate: noStart!.oldestDay,
      actor,
      beforeYear: noStart!.oldestYear,
    });
  }
  return { unitId, startDate: noStart!.oldestDay, count: home!.owners.length };
}

function actorOf(viewer: PastBooksViewer, members: readonly any[]) {
  const m = members.find((x: any) => bankRefId(x.user) === viewer.userId);
  return { userId: viewer.userId, name: m ? [m.first_name, m.last_name].filter(Boolean).join(" ") || "Someone" : "Someone", email: m?.email ?? null };
}

/**
 * Shares a year with owners, or takes it back. A statements year is shared
 * once closed; a reference-ledger year once it has rows. Sends nothing: no
 * email, no notice. Owners find it on My account.
 */
export async function setShared(event: H3Event, orgId: string, year: number, share: boolean) {
  const org = { organization: { _eq: orgId } };
  const { viewer, read } = await pastBooksGate(event, orgId, "canUpload", share ? "Sharing a year with owners" : "Taking a year back from owners", {
    write: true,
    specs: {
      shYear: { collection: "past_years", fields: [...SHARE_YEAR_FIELDS], filter: { ...org, year: { _eq: year } }, limit: 1 },
      shRef: { collection: "past_reference_rows", fields: ["id"], filter: { ...org, year: { _eq: year } }, limit: 1 },
      ...(share
        ? {
            ...noStartSpecs(orgId),
            ...typedMonthsSpec(orgId),
            shOrg: { collection: "hoa_organizations", fields: ["id", "fiscal_year_start_month"], filter: { id: { _eq: orgId } }, limit: 1 },
          }
        : {}),
    },
  });
  const y = read.shYear?.[0];
  if (!y) refusePast(404, "no_year", `${year} is not in Past Years.`);
  if (share && isShared(y)) return { shared: true, already: true, sharedAt: y!.shared_at };
  if (!share && !isShared(y)) return { shared: false, already: true };
  if (share && y!.source !== "reference_ledger" && y!.state !== "closed") {
    refusePast(409, "not_closed", `Close ${year} first: owners see a closed year only.`);
  }
  if (share && y!.source === "reference_ledger" && !read.shRef?.length) refusePast(409, "no_rows", `${year} has no earlier records loaded.`);
  // One source for a year (docs/spec-finance-dashboard.md §6.2).
  if (share && y!.source !== "reference_ledger" && typedYearsOf(read, startMonthOf(read.shOrg?.[0])).has(year)) {
    refusePast(409, "typed_months", `Finances uses months the board typed for ${year}. Remove them there before you share this year.`);
  }
  const noStart = share ? noStartProblem(noStartOf(read, year)) : null;
  if (noStart) refusePast(409, "no_start_date", noStart);
  const now = new Date().toISOString();
  const patch = share ? { shared_at: now, shared_by: viewer.userId, unshared_at: null } : { unshared_at: now };
  await guardBank(() => getTypedDirectus().request(updateItem("past_years", y!.id, patch)));
  await writeAuditEntry(
    buildPastYearSharedEntry({ organizationId: orgId, organizationName: await orgName(orgId), year, shared: share, actor: actorOf(viewer, read.members ?? []), occurredAt: now }),
  ).catch((e) => console.error("[past-books] ledger write failed:", e));
  return share ? { shared: true, already: false, sharedAt: now } : { shared: false, already: false };
}

/** What the board's Owners part shows for a year: sharing, homes, owners' notes. */
export async function ownersPart(event: H3Event, orgId: string, year: number) {
  const org = { organization: { _eq: orgId } };
  const { viewer, read } = await pastBooksGate(event, orgId, "canRead", "Past Years", {
    write: false,
    specs: {
      opYear: { collection: "past_years", fields: [...SHARE_YEAR_FIELDS, "shared_by.first_name", "shared_by.last_name"], filter: { ...org, year: { _eq: year } }, limit: 1 },
      opUnits: { collection: "hoa_units", fields: ["id", "unit_number"], filter: org, sort: ["unit_number"], limit: -1 },
      opNotes: {
        collection: "past_year_notes",
        fields: [...NOTE_FIELDS, "member.first_name", "member.last_name", "answered_by.first_name", "answered_by.last_name"],
        filter: { ...org, year: { _eq: year } },
        sort: ["-date_created"],
        limit: -1,
      },
      opLoads: { collection: "past_reference_rows", fields: ["id", "import_key", "unit", "date", "date_created"], filter: { ...org, year: { _eq: year } }, limit: -1 },
      ...noStartSpecs(orgId),
    },
  });
  const y = read.opYear?.[0] ?? null;
  const units = (read.opUnits ?? []).map((u) => ({ id: String(u.id), label: unitWords(u.unit_number) }));
  const label = new Map(units.map((u) => [u.id, u.label]));
  const name = (p: any) => (p && typeof p === "object" ? [p.first_name, p.last_name].filter(Boolean).join(" ") || null : null);
  const loads = new Map<string, { importKey: string; rows: number; homes: Set<string>; first: string; last: string; loadedAt: string | null }>();
  for (const r of read.opLoads ?? []) {
    const key = String(r.import_key ?? "");
    const d = String(r.date ?? "").slice(0, 10);
    const l = loads.get(key) ?? { importKey: key, rows: 0, homes: new Set<string>(), first: d, last: d, loadedAt: r.date_created ?? null };
    l.rows++;
    if (bankRefId(r.unit)) l.homes.add(String(bankRefId(r.unit)));
    if (d < l.first) l.first = d;
    if (d > l.last) l.last = d;
    loads.set(key, l);
  }
  const source = y?.source === "reference_ledger" ? "reference_ledger" : "statements";
  // The homes waiting for a start date, shown before the year is closed too.
  const noStart = y && !isShared(y) ? noStartOf(read, year) : null;
  const shareProblem = !y
    ? `${year} is not in Past Years.`
    : source === "statements" && y.state !== "closed"
      ? `Close ${year} first: owners see a closed year only.`
      : source === "reference_ledger" && !(read.opLoads ?? []).length
        ? `${year} has no earlier records loaded.`
        : isShared(y)
          ? null
          : noStartProblem(noStart);
  return {
    year,
    source,
    shared: isShared(y),
    sharedAt: isShared(y) ? (y!.shared_at as string) : null,
    sharedBy: isShared(y) ? name(y!.shared_by) : null,
    takenBackAt: y?.shared_at && y?.unshared_at ? (y.unshared_at as string) : null,
    canShare: viewer.access.canUpload,
    shareProblem,
    noStart,
    units,
    notes: (read.opNotes ?? []).map((n) => ({
      ...noteOut(n),
      home: label.get(String(bankRefId(n.unit))) ?? "A home",
      from: name(n.member) ?? "An owner",
      answeredBy: name(n.answered_by),
    })),
    loads: [...loads.values()].map((l) => ({ importKey: l.importKey, rows: l.rows, homes: l.homes.size, first: l.first, last: l.last, loadedAt: l.loadedAt })),
  };
}

// ── Something Looks Wrong ───────────────────────────────────────────────────

export const NOTE_MAX = 2000;
const NOTE_PHOTO_MAX = 4 * 1024 * 1024;
/** Open notes one owner may leave on one home's year at a time. */
export const OPEN_NOTES_MAX = 5;

/**
 * An owner's note on a shared year of their own home, with a photo if they
 * add one (a check, a bank confirmation). It reaches the board as an item
 * on the year; it changes no figure. Nothing is emailed.
 */
export async function leaveNote(
  input: { orgId: string; memberId: string; userId: string; year: number; unitId: string; note: string; photo: { filename?: string; type?: string; data: Buffer } | null },
) {
  const { orgId, memberId, userId, year, unitId } = input;
  const note = input.note.trim();
  if (!note) refusePast(422, "no_note", "Say what looks wrong.");
  if (note.length > NOTE_MAX) refusePast(422, "note_too_long", `Keep it under ${NOTE_MAX.toLocaleString("en-US")} characters.`);
  const mine = await ownerHistory(orgId, memberId, unitId);
  if (!mine.years.some((y) => y.year === year && y.unitId === unitId)) refusePast(404, "not_shared", "That year is not shared for your home.");
  const open = mine.notes.filter((n) => n.year === year && n.unitId === unitId && n.state === "open").length;
  if (open >= OPEN_NOTES_MAX) refusePast(409, "too_many_open", "The board has your earlier notes on this year. Wait for an answer first.");
  const file = input.photo?.data?.length
    ? await storeRecordUpload(orgId, userId, { name: "file", filename: input.photo.filename, type: input.photo.type, data: input.photo.data }, {
      record: "opening",
      accept: ["jpeg", "png", "webp", "pdf"],
      maxBytes: NOTE_PHOTO_MAX,
      missing: "Attach the photo.",
      wrongKind: "Attach a photo (JPEG, PNG or WebP) or a PDF.",
      tooBig: "That file is over 4 MB. Take a smaller photo and try again.",
      fallbackName: "earlier-history-note",
    })
    : null;
  if (file) await addOrgStorageUsage(orgId, input.photo!.data.length);
  const made = (await guardBank(() =>
    createAs("past_year_notes", { organization: orgId, year, unit: unitId, member: memberId, note, file: file?.id ?? null, state: "open" }, userId, { query: { fields: [...NOTE_FIELDS] } }),
  )) as Record<string, any>;
  return { note: noteOut(made) };
}

/** The board answers an owner's note; the owner reads it on My account. No email. */
export async function answerNote(event: H3Event, orgId: string, noteId: string, answer: string) {
  const text = answer.trim();
  if (!text) refusePast(422, "no_answer", "Write the answer.");
  if (text.length > NOTE_MAX) refusePast(422, "answer_too_long", `Keep it under ${NOTE_MAX.toLocaleString("en-US")} characters.`);
  const { viewer, read } = await pastBooksGate(event, orgId, "canUpload", "Answering an owner", {
    write: true,
    specs: { anNote: { collection: "past_year_notes", fields: [...NOTE_FIELDS], filter: { organization: { _eq: orgId }, id: { _eq: noteId } }, limit: 1 } },
  });
  const n = read.anNote?.[0];
  if (!n) refusePast(404, "no_note", "That note is not in this community.");
  const now = new Date().toISOString();
  const patch = { state: "answered", answer: text, answered_by: viewer.userId, answered_at: now };
  await guardBank(() => getTypedDirectus().request(updateItem("past_year_notes", n!.id, patch)));
  return { note: noteOut({ ...n, ...patch }) };
}

/** A note's photo, for whoever reads Past Years. */
export async function streamNoteFile(event: H3Event, orgId: string, noteId: string) {
  const { read } = await pastBooksGate(event, orgId, "canRead", "Past Years", {
    write: false,
    specs: { nfNote: { collection: "past_year_notes", fields: ["id", "file"], filter: { organization: { _eq: orgId }, id: { _eq: noteId } }, limit: 1 } },
  });
  const fileId = bankRefId(read.nfNote?.[0]?.file);
  if (!fileId) refusePast(404, "no_file", "That note has no photo.");
  let file: { id: string; filename_download?: string | null };
  try {
    file = (await getTypedDirectus().request(readFile(fileId!, { fields: ["id", "type", "filename_download"] }))) as typeof file;
  } catch {
    refusePast(404, "no_file", "The photo is missing.");
  }
  return streamDirectusFile(event, file!, { transforms: false });
}

// ── The reference ledger ────────────────────────────────────────────────────

/**
 * Loads a reference ledger (§8.4): every row's home found, every row before
 * the books' start, and no year it touches a bank-statements year or a year
 * with typed monthly totals. Makes the `reference_ledger` years it needs;
 * writes every row under one `import_key`. All or nothing: a problem writes
 * nothing.
 */
export async function loadReference(event: H3Event, orgId: string, text: string, dryRun: boolean) {
  const org = { organization: { _eq: orgId } };
  const { viewer, read } = await pastBooksGate(event, orgId, "canUpload", "Loading earlier records", {
    write: true,
    specs: {
      ...booksStartSpecs(orgId),
      fiscalOrg: { collection: "hoa_organizations", fields: ["id", "fiscal_year_start_month"], filter: { id: { _eq: orgId } }, limit: 1 },
      years: { collection: "past_years", fields: ["id", "year", "scope_key", "source", "state"], filter: org, limit: -1 },
      refUnits: { collection: "hoa_units", fields: ["id", "unit_number"], filter: org, limit: -1 },
      ...typedMonthsSpec(orgId),
    },
  });
  const start = booksStartFrom(read);
  if (!start) refusePast(409, "no_start", "Choose the day your books start first.");
  const parsed = parseReferenceLedger(text);
  const matched = matchReferenceHomes(parsed.rows, (read.refUnits ?? []).map((u) => ({ id: String(u.id), unitNumber: String(u.unit_number ?? "") })));
  const startMonth = startMonthOf(read.fiscalOrg?.[0]);
  const yearOf = (d: string) => fiscalYearOf(d, startMonth);
  const problems = [...parsed.problems.map((p) => ({ line: p.line, problem: p.problem }))];
  for (const r of matched.rows) if (r.date >= start!) problems.push({ line: r.line, problem: `Dated on or after your books start (${r.date}).` });
  const years = [...new Set(matched.rows.map((r) => yearOf(r.date)))].sort();
  const had = new Map((read.years ?? []).map((y) => [Number(y.year), y]));
  const typed = typedYearsOf(read, startMonth);
  const yearProblems = years.flatMap((y) => {
    const was = had.get(y);
    if (was && was.source !== "reference_ledger") return [`${y} is in Past Years from bank statements.`];
    if (typed.has(y)) return [`${y} has monthly totals entered by the board.`];
    return [];
  });
  const summary = {
    rows: matched.rows.length,
    homes: new Set(matched.rows.map((r) => r.unitId).filter(Boolean)).size,
    years,
    charged: matched.rows.reduce((s, r) => s + r.chargedCents, 0) / 100,
    paid: matched.rows.reduce((s, r) => s + r.paidCents, 0) / 100,
    unmatched: matched.unmatched,
    problems: problems.slice(0, 50),
    yearProblems,
  };
  const ready = !!matched.rows.length && !problems.length && !matched.unmatched.length && !yearProblems.length;
  if (dryRun) return { ready, ...summary };
  if (!ready) {
    const why = !matched.rows.length ? "No rows could be read." : matched.unmatched.length ? `${matched.unmatched.length} homes were not found: ${matched.unmatched.slice(0, 5).join(", ")}.` : yearProblems[0] ?? "Some lines could not be read.";
    refusePast(422, "not_ready", why, summary);
  }
  const fresh = years.filter((y) => !had.has(y));
  if (fresh.length) {
    await guardBank(() =>
      createManyAs("past_years", fresh.map((year) => ({ organization: orgId, year, scope_key: yearScopeKey(orgId, year), source: "reference_ledger", state: "working" })), viewer.userId),
    );
  }
  const importKey = crypto.randomUUID();
  await guardBank(() =>
    createManyAs(
      "past_reference_rows",
      (matched.rows as Array<ReferenceRow & { unitId: string | null }>).map((r) => ({
        organization: orgId,
        year: yearOf(r.date),
        unit: r.unitId,
        date: r.date,
        description: r.description || null,
        charged: r.chargedCents / 100,
        paid: r.paidCents / 100,
        import_key: importKey,
      })),
      viewer.userId,
    ),
  );
  return { ready: true, importKey, ...summary };
}

/** Takes one load out whole. Refused while a year it is in is shared with owners. */
export async function removeReference(event: H3Event, orgId: string, importKey: string) {
  const org = { organization: { _eq: orgId } };
  const { read } = await pastBooksGate(event, orgId, "canUpload", "Removing earlier records", {
    write: true,
    specs: {
      rmRows: { collection: "past_reference_rows", fields: ["id", "year"], filter: { ...org, import_key: { _eq: importKey } }, limit: -1 },
      rmYears: { collection: "past_years", fields: [...SHARE_YEAR_FIELDS], filter: { ...org, source: { _eq: "reference_ledger" } }, limit: -1 },
      rmAll: { collection: "past_reference_rows", fields: ["id", "year", "import_key"], filter: org, limit: -1 },
    },
  });
  const rows = read.rmRows ?? [];
  if (!rows.length) refusePast(404, "no_load", "That load is not here.");
  const touched = new Set(rows.map((r) => Number(r.year)));
  const shared = (read.rmYears ?? []).filter((y) => touched.has(Number(y.year)) && isShared(y)).map((y) => Number(y.year));
  if (shared.length) refusePast(409, "shared", `Take ${shared.join(" and ")} back from owners first.`, { years: shared });
  await guardBank(() => getTypedDirectus().request(deleteItems("past_reference_rows", rows.map((r) => r.id))));
  // A reference year left with no rows goes too, so the year can be started from statements.
  const left = new Set((read.rmAll ?? []).filter((r) => r.import_key !== importKey).map((r) => Number(r.year)));
  const empty = (read.rmYears ?? []).filter((y) => touched.has(Number(y.year)) && !left.has(Number(y.year))).map((y) => y.id);
  if (empty.length) await guardBank(() => getTypedDirectus().request(deleteItems("past_years", empty)));
  return { removed: rows.length, yearsRemoved: empty.length };
}
