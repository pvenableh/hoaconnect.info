/**
 * The pure parts of the scripted test year close (scripts/test-year-close.ts; plan §8, S16). No Directus, no clock.
 *
 * The script drives the real routes as real roles; what it can decide without any of that lives here so it is tested:
 * who plays which part, what a month needs next, what the closed year must look like, and how a pack and a journal
 * file are read.
 */
import { dayAfter } from "../books/draft";
import { balanceSheetOnly, periodsOfYear } from "./year-close";

// ── Who plays which part ───────────────────────────────────────────────────

export const PART_ROLES = ["checker", "signer", "author", "approver", "bills_author", "bills_approver", "ready", "closer"] as const;
export type Part = (typeof PART_ROLES)[number];
/** Seed role keys (core/shared/test-community/books-seed.ts). */
export type RoleKey = "admin" | "treasurer" | "board" | "president" | "manager" | "accountant" | "adviser" | "owner";

/**
 * The cast. The treasurer checks and the president signs off (never the same person in a month); the accountant
 * enters year-end entries and the treasurer approves them; the treasurer enters the board's unpaid bills and the
 * president approves; the accountant, who prepared the year, marks it ready for review and a board member closes it (two people, never the same one).
 */
export function castFor(closer: "president" | "board" = "president", ready: "accountant" | "treasurer" = "accountant"): Record<Part, RoleKey> {
  return { checker: "treasurer", signer: "president", author: "accountant", approver: "treasurer", bills_author: "treasurer", bills_approver: "president", ready, closer };
}

/** Problems with a cast: a month's checker is never its signer, an entry's author is never its approver. */
export function castProblems(cast: Record<Part, RoleKey>): string[] {
  const out: string[] = [];
  if (cast.checker === cast.signer) out.push("The person who checks a month must not sign it off.");
  if (cast.author === cast.approver) out.push("The person who enters a year-end entry must not approve it.");
  if (cast.bills_author === cast.bills_approver) out.push("The person who enters the unpaid bills must not approve them.");
  if (cast.ready === cast.closer) out.push("The person who marks the year ready must not be the one who closes it.");
  return out;
}

// ── Months ─────────────────────────────────────────────────────────────────

export type MonthState = "open" | "checked" | "signed_off";
export type MonthMove = "done" | "type_and_check" | "sign_off" | "wait_for_calendar";

/** What the next move on a month is. `today` is the community's local day; a month is over once its last day has passed. */
export function nextMonthMove(input: { state: MonthState; lastDay: string; today: string }): MonthMove {
  if (input.state === "signed_off") return "done";
  if (input.lastDay >= input.today) return "wait_for_calendar";
  return input.state === "checked" ? "sign_off" : "type_and_check";
}

/** The first month of the year that is not over yet, or null when every month is over (the year can be closed on the calendar). */
export function yearEndsInFuture(yearEnd: string, today: string): boolean {
  return yearEnd >= today;
}

// ── The closed year ────────────────────────────────────────────────────────

export interface StoredLine {
  entry: string;
  fund: string;
  account: string;
  amount_cents: number;
  date: string;
  kind: string;
}

/** Balances by fund and account of every line dated on or before `upTo`. */
export function balancesUpTo(lines: readonly StoredLine[], upTo: string): Map<string, number> {
  const out = new Map<string, number>();
  for (const l of lines) {
    if (l.date > upTo) continue;
    const k = `${l.fund}\u0000${l.account}`;
    out.set(k, (out.get(k) ?? 0) + l.amount_cents);
  }
  for (const [k, v] of out) if (v === 0) out.delete(k);
  return out;
}

/** The closing trial balance (every line to the year's last day) must hold only balance-sheet accounts, and each fund must sum to zero. */
export function closedYearProblems(lines: readonly StoredLine[], yearEnd: string): string[] {
  const upTo = lines.filter((l) => l.date <= yearEnd);
  const out: string[] = [];
  const bs = balanceSheetOnly(upTo);
  if (!bs.ok) out.push(`After closing, income or expense is still carried: ${bs.offenders.slice(0, 5).map((o) => `${o.account} ${(o.cents / 100).toFixed(2)}`).join(", ")}.`);
  const perFund = new Map<string, number>();
  for (const l of upTo) perFund.set(l.fund, (perFund.get(l.fund) ?? 0) + l.amount_cents);
  for (const [f, c] of perFund) if (c !== 0) out.push(`Fund ${f} is off by ${(c / 100).toFixed(2)} at the year's end.`);
  return out;
}

/**
 * Opening balances carry: what the next year starts with (every line to the year's last day, before any reversal
 * dated the next year's first day) is the closing trial balance. Returns the accounts that differ between the
 * closing balances and the balances the next year opens with, which are computed from different cuts of the
 * lines so a closing entry or a lock that moved a line would show here.
 */
export function carryDifferences(lines: readonly StoredLine[], yearEnd: string): Array<{ fund: string; account: string; closing: number; opening: number }> {
  const nextFirst = dayAfter(yearEnd);
  const closing = balancesUpTo(lines.filter((l) => l.kind !== "reversal"), yearEnd);
  // The next year's opening: everything dated before its first day, minus nothing; the reversals sit ON the first day.
  const opening = balancesUpTo(lines.filter((l) => l.date < nextFirst && l.kind !== "reversal"), yearEnd);
  const out: Array<{ fund: string; account: string; closing: number; opening: number }> = [];
  for (const k of new Set([...closing.keys(), ...opening.keys()])) {
    const c = closing.get(k) ?? 0;
    const o = opening.get(k) ?? 0;
    if (c !== o) {
      const [fund, account] = k.split("\u0000") as [string, string];
      out.push({ fund, account, closing: c, opening: o });
    }
  }
  return out;
}

export interface AdjustmentSeen {
  source_key: string;
  id: string;
  entry_date: string;
  lines: ReadonlyArray<{ fund: string; account: string; amount_cents: number }>;
}
export interface ReversalSeen {
  reverses: string | null;
  entry_date: string;
  lines: ReadonlyArray<{ fund: string; account: string; amount_cents: number }>;
}

/** Every accrual marked "reverse next year" has exactly one reversal, dated the next year's first day, with every line negated. */
export function reversalProblems(accruals: readonly AdjustmentSeen[], reversals: readonly ReversalSeen[], yearEnd: string): string[] {
  const first = dayAfter(yearEnd);
  const out: string[] = [];
  for (const a of accruals) {
    const mine = reversals.filter((r) => r.reverses === a.id);
    if (mine.length !== 1) {
      out.push(`${a.source_key} has ${mine.length} reversals, not one.`);
      continue;
    }
    const r = mine[0]!;
    if (r.entry_date !== first) out.push(`${a.source_key} is reversed on ${r.entry_date}, not ${first}.`);
    const key = (l: { fund: string; account: string; amount_cents: number }) => `${l.fund}|${l.account}`;
    const sum = (ls: ReadonlyArray<{ fund: string; account: string; amount_cents: number }>) => {
      const m = new Map<string, number>();
      for (const l of ls) m.set(key(l), (m.get(key(l)) ?? 0) + l.amount_cents);
      return m;
    };
    const was = sum(a.lines);
    const now = sum(r.lines);
    for (const k of new Set([...was.keys(), ...now.keys()])) if ((was.get(k) ?? 0) + (now.get(k) ?? 0) !== 0) out.push(`${a.source_key}: the reversal does not undo ${k.replace("|", " ")}.`);
  }
  return out;
}

// ── Files ──────────────────────────────────────────────────────────────────

/** Lines of the pack's cover that did not pass, and whether it calls itself a draft. */
export function coverVerdict(cover: string): { draft: boolean; failed: string[]; passed: number; checkedBooks: boolean } {
  const lines = cover.split(/\r?\n/);
  return {
    draft: /\bDRAFT\b/.test(cover),
    failed: lines.filter((l) => /^DID NOT PASS/.test(l) || /at least one rule did not pass/.test(l) || /Some totals do not agree/.test(l)),
    passed: lines.filter((l) => /^Passed:/.test(l)).length,
    checkedBooks: /every rule passed/.test(cover),
  };
}

/** A small CSV reader: quoted cells, doubled quotes, CRLF, a leading byte-order mark. */
export function parseCsv(text: string): string[][] {
  const rows: string[][] = [];
  let row: string[] = [];
  let cur = "";
  let q = false;
  const s = text.replace(/^\uFEFF/, "");
  for (let i = 0; i < s.length; i++) {
    const ch = s[i]!;
    if (q) {
      if (ch === '"' && s[i + 1] === '"') {
        cur += '"';
        i++;
      } else if (ch === '"') q = false;
      else cur += ch;
    } else if (ch === '"') q = true;
    else if (ch === ",") {
      row.push(cur);
      cur = "";
    } else if (ch === "\n" || ch === "\r") {
      if (ch === "\r" && s[i + 1] === "\n") i++;
      row.push(cur);
      cur = "";
      if (row.some((c) => c !== "")) rows.push(row);
      row = [];
    } else cur += ch;
  }
  if (cur !== "" || row.length) {
    row.push(cur);
    if (row.some((c) => c !== "")) rows.push(row);
  }
  return rows;
}

const toCents = (s: string | undefined) => (s ? Math.round(Number(s.replace(/[$,]/g, "")) * 100) : 0);

/** The QuickBooks journal file: every journal number's debits equal its credits. Returns the numbers that do not, and how many were read. */
export function qboProblems(csv: string): { entries: number; lines: number; off: string[]; header: boolean } {
  const rows = parseCsv(csv);
  const head = rows[0] ?? [];
  const col = (n: string) => head.indexOf(n);
  const no = col("Journal No."), dr = col("Debits"), cr = col("Credits");
  if (no < 0 || dr < 0 || cr < 0) return { entries: 0, lines: 0, off: [], header: false };
  const sums = new Map<string, number>();
  for (const r of rows.slice(1)) sums.set(r[no]!, (sums.get(r[no]!) ?? 0) + toCents(r[dr]) - toCents(r[cr]));
  return { entries: sums.size, lines: rows.length - 1, off: [...sums].filter(([, v]) => v !== 0).map(([k]) => k), header: true };
}

/** The pack's files the year-end hand-over promises (spec §9), by number prefix. */
export const PACK_PREFIXES = ["00", "01", "02", "03", "04", "05", "06", "07", "09", "12", "13", "14", "15", "16"] as const;

export function missingPackFiles(names: readonly string[]): string[] {
  return PACK_PREFIXES.filter((p) => !names.some((n) => n.startsWith(`${p}-`))).map((p) => `${p}-*`);
}

// ── Assertions ─────────────────────────────────────────────────────────────

export interface Assertion {
  id: string;
  name: string;
  ok: boolean;
  detail: string;
}

/** Collects pass/fail lines; nothing throws, so one failure shows the rest of the run. */
export class Assertions {
  readonly list: Assertion[] = [];
  check(id: string, name: string, ok: boolean, detail = ""): boolean {
    this.list.push({ id, name, ok, detail });
    return ok;
  }
  get failed(): Assertion[] {
    return this.list.filter((a) => !a.ok);
  }
  get ok(): boolean {
    return this.failed.length === 0;
  }
  lines(): string[] {
    return this.list.map((a) => `${a.ok ? "PASS" : "FAIL"} ${a.id} ${a.name}${a.detail ? `: ${a.detail}` : ""}`);
  }
}

/** The refusal text must say something in plain words; a status line or a stack is not that. */
export function isPlainRefusal(message: string | null | undefined): boolean {
  const m = (message ?? "").trim();
  return m.length > 12 && !/^(FetchError|Error|\[|\{)/.test(m) && !/statusCode|stack|undefined|ECONN/i.test(m);
}

// ── The plan, for --dry ────────────────────────────────────────────────────

export function planSteps(input: { slug: string; year: number; startMonth?: number; cast: Record<Part, RoleKey> }): string[] {
  const months = periodsOfYear({ starts_on: `${input.year}-${String(input.startMonth ?? 1).padStart(2, "0")}-01` });
  const c = input.cast;
  return [
    `0. Sign in as ${[...new Set(Object.values(c))].join(", ")} (and adviser, owner to see what they may not do) on ${input.slug}; read the state; make a note of it.`,
    `1. Try to close ${input.year} first, while something is open: expect 409 with the reasons in plain words.`,
    `2. For ${months[0]} to ${months[11]}: ${c.checker} types each account's bank balance and marks the month checked; ${c.signer} signs it off (never the same person).`,
    `3. Year-end entries: ${c.author} enters an accrual marked reverse next year; ${c.approver} approves it. Waiting entries are approved by someone who did not enter them.`,
    `4. Unpaid bills: ${c.bills_author} enters one bill dated ${input.year}-12-31; ${c.bills_approver} approves it (or "none" when the board's answer is already given).`,
    `5. Try to close again with a month or entry still open if any is left: expect 409. Try to close before anyone marked it ready: expect 409.`,
    `6. ${c.ready} marks ${input.year} ready for review; ${c.ready} cannot close it too (409); ${c.closer} closes it.`,
    `7. Check: year closed; closing entry; only balance-sheet accounts carry; accruals reversed on ${input.year + 1}-01-01; opening balances carry; locked months; a write dated in ${input.year} is refused or booked as a correction in the open year; pack and QuickBooks file tie; the tier rule is recorded; pnpm check:books green.`,
    `8. A second close is refused.`,
  ];
}

// ── Opening balances, as the app's own pack states them ────────────────────

const dollarsToCents = (s: string | undefined) => Math.round(Number((s ?? "0").replace(/[$,]/g, "") || 0) * 100);

/** File 02 of a pack: fund|account → opening and balance after the closing entry, in cents. */
export function readTrialBalanceFile(csv: string): Map<string, { open: number; after: number }> {
  const rows = parseCsv(csv);
  const head = rows[0] ?? [];
  const f = head.indexOf("Fund"), a = head.indexOf("Account"), o = head.indexOf("Opening balance"), z = head.indexOf("Balance after closing entry");
  const out = new Map<string, { open: number; after: number }>();
  if (f < 0 || a < 0 || o < 0 || z < 0) return out;
  for (const r of rows.slice(1)) out.set(`${r[f]}|${r[a]}`, { open: dollarsToCents(r[o]), after: dollarsToCents(r[z]) });
  return out;
}

/** The next year's pack must open with what the closed year's pack closed with, account by account. */
export function openingCarryProblems(closedFile02: string, nextFile02: string): string[] {
  const closed = readTrialBalanceFile(closedFile02);
  const next = readTrialBalanceFile(nextFile02);
  const out: string[] = [];
  if (!closed.size) out.push("The closed year's trial balance file could not be read.");
  for (const k of new Set([...closed.keys(), ...next.keys()])) {
    const c = closed.get(k)?.after ?? 0;
    const n = next.get(k)?.open ?? 0;
    if (c !== n) out.push(`${k.replace("|", " ")}: closed with ${(c / 100).toFixed(2)}, next year opens with ${(n / 100).toFixed(2)}.`);
  }
  return out;
}
