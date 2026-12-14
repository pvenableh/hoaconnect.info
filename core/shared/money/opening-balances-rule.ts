/**
 * Books rule 24: opening balances (docs/spec-payments-onboarding.md §8,
 * package 5.2; plan §8 "opening balances (5)"). Pure. "Not used" (0 checked)
 * for a community with no owner opening adjustments and no import.
 *
 *   (a) no home has, in one fund, a posted brought-forward total above the
 *       largest figure any source entered for it: an import or list line
 *       (its snapshot's entered figure), a Past Years line (the home's
 *       difference for the year), or 4.11's single asks (each its own debt,
 *       so they add up). Two sources posting the same debt fail here.
 *       A home with a Past Years line is also checked on its TOTAL across
 *       funds (Decided, Peter 2026-12-14): Past Years holds the whole balance
 *       in Operating, so a file's Reserve part asked again passes per fund but
 *       not here. A list's figure is its lines for the home added up, or the
 *       home total 5.2 froze on its lines (`homeEnteredCents`)
 *   (b) every 5.2 line (its snapshot's `source` is `import` or `grid`) is its
 *       source line less what was already there, to the cent: the import's
 *       stored line (`setup_imports.balances`) or the list's figures frozen on
 *       the line
 *   (c) no posted balance brought forward is owed by a member who did not own
 *       the home on the start date (rule 20 already checks no charge is due
 *       before it)
 *   (d) no member an import made has an invitation made with the import: one
 *       within ten minutes of it for that member's email (a person inviting
 *       later is fine)
 */
import { adjustmentOf, type AdjustmentRecord } from "./opening";

type Ref = string | { id?: unknown } | null | undefined;
const idOf = (v: unknown): string | null =>
  v && typeof v === "object" ? (((v as { id?: unknown }).id as string | undefined) ?? null) : v ? String(v) : null;
const day = (v: unknown): string | null => (v ? String(v).slice(0, 10) : null);
const usd = (c: number): string => `${c < 0 ? "−" : ""}$${(Math.abs(c) / 100).toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
const obj = (v: unknown): Record<string, unknown> | null => {
  if (typeof v === "string") {
    try {
      v = JSON.parse(v);
    } catch {
      return null;
    }
  }
  return v && typeof v === "object" && !Array.isArray(v) ? (v as Record<string, unknown>) : null;
};
const list = (v: unknown): unknown[] => {
  if (typeof v === "string") {
    try {
      v = JSON.parse(v);
    } catch {
      return [];
    }
  }
  return Array.isArray(v) ? v : [];
};

export interface OpeningBalancesRows {
  /** `opening_adjustments` with `unit`, `client_key`, `past_year` and `worksheet_snapshot`. */
  adjustments: ReadonlyArray<Record<string, unknown>>;
  /** Owner links with their dates (`hoa_member_units`). */
  links: ReadonlyArray<{ member_id?: Ref; unit_id?: Ref; member_type?: string | null; start_date?: string | null; end_date?: string | null; status?: string | null }>;
  /** `setup_imports` (5.1). Absent before the schema: (b)'s import lines and (d) are not checked. */
  imports?: ReadonlyArray<{ id: string; status?: string | null; balances?: unknown; made?: unknown; date_created?: string | null }> | null;
  /** `hoa_invitations` (d). */
  invitations?: ReadonlyArray<{ id: string; email?: string | null; date_created?: string | null }> | null;
  /** Members, for their emails (d). */
  people?: ReadonlyArray<{ id: string; email?: string | null }> | null;
  startDate: string | null;
  operatingFundId: string | null;
}

export interface OpeningBalancesFailure {
  message: string;
  rows: Array<{ collection: "opening_adjustments" | "hoa_members"; id: string }>;
}

const INVITE_WINDOW_MS = 10 * 60 * 1000;

type Line = AdjustmentRecord & { snap: Record<string, unknown> | null };
const isListLine = (l: Line) => l.snap?.source === "import" || l.snap?.source === "grid";

export function openingBalancesRule(input: OpeningBalancesRows): { checked: number; failures: OpeningBalancesFailure[] } {
  const failures: OpeningBalancesFailure[] = [];
  const adj = (id: string) => ({ collection: "opening_adjustments" as const, id });
  const lines: Line[] = input.adjustments.map((raw) => ({ ...adjustmentOf(raw), snap: obj(raw.worksheet_snapshot) })).filter((a) => a.kind === "owner");
  const fundKey = (f: string | null) => (f && f !== input.operatingFundId ? f : "");
  let checked = 0;

  // (a) Σ posted per home and fund ≤ the largest figure entered for it.
  const groups = new Map<string, Line[]>();
  for (const l of lines) {
    if (l.status !== "posted" || l.amountCents < 0 || !l.unitId) continue;
    const k = `${l.unitId}|${fundKey(l.fundId)}`;
    groups.set(k, [...(groups.get(k) ?? []), l]);
  }
  for (const group of groups.values()) {
    checked++;
    const posted = group.reduce((s, l) => s + l.amountCents + l.feesCents, 0);
    const singles = group.filter((l) => !l.pastYearId && !isListLine(l)).reduce((s, l) => s + l.amountCents + l.feesCents, 0);
    const entered = group.map((l) => {
      if (isListLine(l)) return Number(l.snap!.enteredCents ?? 0) + Number(l.snap!.enteredFeesCents ?? 0);
      if (l.pastYearId) return Number(l.snap?.differenceCents ?? l.snap?.amountCents ?? l.amountCents + l.feesCents);
      return singles;
    });
    const most = Math.max(0, ...entered.map((n) => (Number.isFinite(n) ? n : 0)));
    if (posted > most) {
      failures.push({
        message: `${group.length} balances brought forward for one home${fundKey(group[0]!.fundId) ? "" : " in Operating"} add up to ${usd(posted)}, more than the ${usd(most)} any source entered: the same debt was brought forward twice`,
        rows: group.map((l) => adj(l.id)),
      });
    }
  }

  // (a) for a Past Years home: Σ posted across funds ≤ the largest total any source entered.
  const homes = new Map<string, Line[]>();
  for (const l of lines) {
    if (l.status !== "posted" || l.amountCents < 0 || !l.unitId) continue;
    homes.set(l.unitId, [...(homes.get(l.unitId) ?? []), l]);
  }
  for (const group of homes.values()) {
    // One fund only: the per-fund check above already covers it.
    if (!group.some((l) => l.pastYearId) || new Set(group.map((l) => fundKey(l.fundId))).size < 2) continue;
    checked++;
    const posted = group.reduce((s, l) => s + l.amountCents + l.feesCents, 0);
    const lists = new Map<string, number>();
    for (const l of group.filter(isListLine)) {
      const k = String(l.approvalId ?? l.snap!.importId ?? l.id);
      const line = Number(l.snap!.enteredCents ?? 0) + Number(l.snap!.enteredFeesCents ?? 0);
      // A home netted on its total froze the list's figure for the whole home on each line asked.
      const home = l.snap!.homeEnteredCents != null ? Number(l.snap!.homeEnteredCents) : null;
      lists.set(k, home != null ? Math.max(lists.get(k) ?? 0, home) : (lists.get(k) ?? 0) + line);
    }
    const entered = [
      ...lists.values(),
      ...group.filter((l) => l.pastYearId).map((l) => Number(l.snap?.differenceCents ?? l.snap?.amountCents ?? l.amountCents + l.feesCents)),
      group.filter((l) => !l.pastYearId && !isListLine(l)).reduce((s, l) => s + l.amountCents + l.feesCents, 0),
    ];
    const most = Math.max(0, ...entered.map((n) => (Number.isFinite(n) ? n : 0)));
    if (posted > most) {
      failures.push({
        message: `A home brought forward in Past Years has ${usd(posted)} brought forward across its funds, more than the ${usd(most)} any source entered: the same debt was brought forward twice`,
        rows: group.map((l) => adj(l.id)),
      });
    }
  }

  // (b) Each 5.2 line equals its source line, less what was already there, to the cent.
  const imports = new Map((input.imports ?? []).map((r) => [String(r.id), r]));
  for (const l of lines) {
    if (!isListLine(l) || l.status === "rejected" || l.status === "withdrawn") continue;
    checked++;
    const s = l.snap!;
    const credit = s.credit === true;
    const entered = Number(s.enteredCents ?? 0);
    const enteredFees = Number(s.enteredFeesCents ?? 0);
    const want = Math.max(0, entered - Number(s.alreadyCents ?? 0));
    const wantFees = credit ? 0 : Math.max(0, enteredFees - Number(s.alreadyFeesCents ?? 0));
    const has = credit ? -l.amountCents : l.amountCents;
    if (has !== want || l.feesCents !== wantFees || Number(s.amountCents) !== l.amountCents) {
      failures.push({ message: `A balance from a ${s.source === "import" ? "file" : "list"} line ${s.line} is ${usd(has + l.feesCents)}, not the ${usd(want + wantFees)} the line asked`, rows: [adj(l.id)] });
      continue;
    }
    if (s.source !== "import" || !input.imports) continue;
    const rec = imports.get(String(s.importId ?? ""));
    const fund = s.fundId ? String(s.fundId) : "";
    const src = rec
      ? (list(rec.balances) as Array<Record<string, unknown>>).find((b) => Number(b.line) === Number(s.line) && fundKey(b.fundId ? String(b.fundId) : null) === fundKey(fund || null))
      : undefined;
    const srcOwed = src ? Math.round(Number(src.cents) || 0) : null;
    const ok = src && (credit ? -srcOwed! === entered : Math.max(0, srcOwed!) === entered && Math.round(Number(src.feesCents) || 0) === enteredFees);
    if (!ok) failures.push({ message: `A balance from file line ${s.line} does not match the import's line`, rows: [adj(l.id)] });
  }

  // (c) A posted balance is owed by the home's owner on the start date.
  const start = day(input.startDate);
  if (start) {
    for (const l of lines) {
      if (l.status !== "posted" || l.amountCents + l.feesCents <= 0 || l.amountCents < 0 || !l.unitId || !l.memberId) continue;
      checked++;
      const owned = input.links.some(
        (k) =>
          (k.member_type ?? "owner") === "owner" &&
          k.status !== "archived" &&
          idOf(k.member_id) === l.memberId &&
          idOf(k.unit_id) === l.unitId &&
          !(day(k.start_date) && day(k.start_date)! > start) &&
          !(day(k.end_date) && day(k.end_date)! < start),
      );
      if (!owned) failures.push({ message: `A balance brought forward of ${usd(l.amountCents + l.feesCents)} is owed by a member who did not own the home on ${start}`, rows: [adj(l.id)] });
    }
  }

  // (d) The import invited nobody.
  if (input.imports && input.invitations) {
    const email = new Map((input.people ?? []).map((p) => [String(p.id), String(p.email ?? "").trim().toLowerCase()]));
    for (const rec of input.imports) {
      const made = obj(rec.made);
      const members = list(made?.members).map((m) => String(idOf(m) ?? m));
      if (!members.length || !rec.date_created) continue;
      const at = Date.parse(String(rec.date_created));
      for (const m of members) {
        const e = email.get(m);
        if (!e) continue;
        checked++;
        const invited = input.invitations.find((i) => String(i.email ?? "").trim().toLowerCase() === e && Math.abs(Date.parse(String(i.date_created ?? "")) - at) <= INVITE_WINDOW_MS);
        if (invited) failures.push({ message: `An imported owner was invited with the import (${e})`, rows: [{ collection: "hoa_members", id: m }] });
      }
    }
  }

  return { checked, failures };
}
