/**
 * Balances on your first day, per home and per fund (package 5.2,
 * docs/spec-payments-onboarding.md §3). Pure, in cents.
 *
 *   readBalanceGrid    a pasted list (home, fund, owed, fees, note) → entries
 *   planBalances       entries (an import's balance lines or the grid's) read
 *                      against the homes, the funds and what is already on
 *                      each account → what goes to the board
 *   netBroughtForward  the one rule for every brought-forward proposal, 5.2's
 *                      and PB.7's: what was entered, less what that home (and
 *                      fund) already has brought forward from any source,
 *                      waiting or posted, never below zero (§3.3)
 *
 * A home with a Past Years line (Decided, Peter 2026-12-14) is netted on its
 * TOTAL across funds: Past Years brings a home's whole balance forward in
 * Operating, so a file that splits the same debt Operating/Reserve must not
 * ask for the Reserve part again. The pool is used up line by line; a line in
 * another fund that it covers says the money is held in Operating and to move
 * it with a transfer.
 *
 * One path (§1 rule 6): every line becomes an `owner` opening adjustment in a
 * board-approved batch (`writeOpeningBatch`), posted by `opening-post.ts`. A
 * home brought forward in Past Years and then listed in an import is asked once.
 *
 * Whose account: the home's paying owner ON THE START DATE (`paidAheadHomes`
 * on the start date), so a buyer after the start never gets the seller's debt.
 */
import { parseCsv, parseMoney } from "../bank/statement-import";
import { homeKey, type PaidAheadHome } from "./paid-ahead";
import { BALANCE_KEY_PREFIX, longDay, usd, type AdjustmentRecord } from "./opening";

// ── Shapes ─────────────────────────────────────────────────────────────────

export interface BalanceEntry {
  line: number;
  home: string;
  /** The fund as named (null: Operating). */
  fund: string | null;
  /** The fund's id when the source already resolved it (an import's lines); wins over `fund`. */
  fundId?: string | null;
  /** What the home owes in the fund; negative: a credit (they paid ahead). */
  owedCents: number;
  /** Old late fees, interest and costs (4.11's fees part). */
  feesCents: number;
  note: string | null;
  source: "import" | "grid";
  /** Why the line could not be read; planBalances lists it as a problem. */
  unreadable?: string | null;
}

export interface BalanceFund {
  id: string;
  name?: string | null;
  kind?: string | null;
  status?: string | null;
}

export interface PlannedBroughtForward {
  line: number;
  unitId: string;
  memberId: string;
  unitNumber: string;
  owner: string;
  /** Null is Operating, as 4.11 and PB.7 store it. */
  fundId: string | null;
  fundName: string;
  /** What is asked for now: entered less already, never below zero. */
  cents: number;
  feesCents: number;
  /** What the list says. */
  enteredCents: number;
  enteredFeesCents: number;
  /**
   * A Past Years home (netted on its total): the list's owed and fees for the
   * home across all its lines, frozen so books rule 24 can check the total.
   */
  homeEnteredCents?: number;
  /** Already brought forward for this home and fund, waiting or posted, from any source. */
  already: number;
  alreadyFees: number;
  reason: string;
  /** The list's own note for the line, as typed (it is also on the reason). */
  note: string | null;
  /** "$1,066.66 owed; $533.33 already brought forward; asking for $533.33", when part was already there. */
  words: string | null;
}

export interface PlannedCredit {
  line: number;
  unitId: string;
  memberId: string;
  unitNumber: string;
  owner: string;
  cents: number;
  enteredCents: number;
  already: number;
  reason: string;
  /** The list's own note for the line, as typed (it is also on the reason). */
  note: string | null;
  words: string | null;
}

export interface BalancePlan {
  broughtForward: PlannedBroughtForward[];
  credits: PlannedCredit[];
  /** Read fine but nothing asked: already on the account, or the list says less than is there. */
  listed: Array<{ line: number; home: string; words: string }>;
  /** Lines that cannot go: no such home, no owner on the start date, no such fund, a closed fund, unreadable. */
  problems: Array<{ line: number; words: string }>;
  /** "Unit 101 already has its January bill ($533.33). Is the $533.33 here January's? Then leave it out." */
  warnings: Array<{ line: number; words: string }>;
  totals: {
    broughtForwardCents: number;
    feesCents: number;
    creditCents: number;
    homes: number;
    byFund: Array<{ fundId: string | null; name: string; cents: number }>;
  };
}

// ── Already brought forward, and the one netting rule (§3.3) ────────────────

const LIVE = new Set(["proposed", "posted"]);

/** Where an adjustment came from, in words: "from Past Years, posted Jan 2, 2027". */
function sourceWords(a: Pick<AdjustmentRecord, "pastYearId" | "clientKey" | "status" | "postedAt">): string {
  const from = a.pastYearId ? "from Past Years" : a.clientKey?.startsWith(BALANCE_KEY_PREFIX) ? "from an earlier list" : "brought forward one at a time";
  const when = a.status === "posted" && a.postedAt ? `posted ${longDay(String(a.postedAt).slice(0, 10))}` : "waiting for the board";
  return `${from}, ${when}`;
}

export interface AlreadyOnAccount {
  cents: number;
  feesCents: number;
  waiting: boolean;
  lines: AdjustmentRecord[];
  words: string | null;
}

/**
 * What a home already has brought forward, waiting or posted, from any source:
 * owner adjustments on the unit with no credit part. `fundId` "any" adds every
 * fund (PB.7 nets a home's whole balance); otherwise only that fund, with
 * Operating's id read as null (4.11 may name it, PB.7 and 5.2 store null).
 */
export function alreadyBroughtForward(
  adjustments: readonly AdjustmentRecord[],
  at: { unitId: string; fundId: string | null | "any"; operatingFundId?: string | null },
): AlreadyOnAccount {
  const norm = (f: string | null) => (f && f === at.operatingFundId ? null : f);
  const want = at.fundId === "any" ? "any" : norm(at.fundId);
  const lines = adjustments.filter(
    (a) =>
      a.kind === "owner" &&
      a.unitId === at.unitId &&
      LIVE.has(a.status) &&
      a.amountCents >= 0 &&
      a.amountCents + a.feesCents > 0 &&
      (want === "any" || norm(a.fundId) === want),
  );
  const latest = [...lines].sort((x, y) => String(x.postedAt ?? x.dateCreated ?? "").localeCompare(String(y.postedAt ?? y.dateCreated ?? ""))).at(-1);
  return {
    cents: lines.reduce((s, a) => s + a.amountCents, 0),
    feesCents: lines.reduce((s, a) => s + a.feesCents, 0),
    waiting: lines.some((a) => a.status === "proposed"),
    lines,
    words: latest ? sourceWords(latest) : null,
  };
}

/** The paid-ahead credits already on a home, waiting or posted (PB.7's rule for credits). */
export function alreadyCredited(adjustments: readonly AdjustmentRecord[], unitId: string): AlreadyOnAccount {
  const lines = adjustments.filter((a) => a.kind === "owner" && a.unitId === unitId && LIVE.has(a.status) && a.amountCents < 0);
  const latest = [...lines].sort((x, y) => String(x.postedAt ?? x.dateCreated ?? "").localeCompare(String(y.postedAt ?? y.dateCreated ?? ""))).at(-1);
  return { cents: lines.reduce((s, a) => s - a.amountCents, 0), feesCents: 0, waiting: lines.some((a) => a.status === "proposed"), lines, words: latest ? sourceWords(latest) : null };
}

export type NetState = "ask" | "already" | "smaller" | "nothing";

export interface NetResult {
  /** Asked for now. */
  cents: number;
  feesCents: number;
  /**
   * ask: something to ask for; already: entered equals what is there;
   * smaller: the list says less than is there (never taken back here);
   * nothing: nothing entered.
   */
  state: NetState;
  /** A part (owed or fees) says less than is already there, though another part is asked. */
  smallerPart: "owed" | "fees" | null;
}

/**
 * The netting rule (§3.3): per part, max(0, entered − already). Owed and fees
 * are netted apart. Used by 5.2 per home per fund and by PB.7 per home.
 */
export function netBroughtForward(entered: { cents: number; feesCents?: number }, already: { cents: number; feesCents?: number }): NetResult {
  const e = { c: Math.max(0, entered.cents), f: Math.max(0, entered.feesCents ?? 0) };
  const a = { c: Math.max(0, already.cents), f: Math.max(0, already.feesCents ?? 0) };
  const cents = Math.max(0, e.c - a.c);
  const feesCents = Math.max(0, e.f - a.f);
  const smallerOwed = e.c < a.c;
  const smallerFees = e.f < a.f;
  if (cents || feesCents) return { cents, feesCents, state: "ask", smallerPart: smallerOwed ? "owed" : smallerFees ? "fees" : null };
  if (!e.c && !e.f && !a.c && !a.f) return { cents: 0, feesCents: 0, state: "nothing", smallerPart: null };
  return { cents: 0, feesCents: 0, state: smallerOwed || smallerFees ? "smaller" : "already", smallerPart: smallerOwed ? "owed" : smallerFees ? "fees" : null };
}

// ── Reading a pasted list ──────────────────────────────────────────────────

const money = (raw: string): number | null => {
  const s = String(raw ?? "").replace(/−/g, "-").trim();
  if (!s) return null;
  const c = parseMoney(s);
  return c == null || Number.isNaN(c) ? null : c;
};
const isMoney = (raw: string) => money(raw) != null;

/** A comma list splits "$1,066.66" in two: join a 1–3 digit run with the 3-digit group after it. */
function joinThousands(cells: string[]): string[] {
  const out: string[] = [];
  for (const raw of cells) {
    const c = raw.trim();
    const prev = out.at(-1);
    if (prev != null && /^\(?[-−]?\$?\d{1,3}(,\d{3})*$/.test(prev) && /^\d{3}(,\d{3})*(\.\d{1,2})?\)?$/.test(c)) {
      out[out.length - 1] = `${prev},${c}`;
      continue;
    }
    out.push(c);
  }
  return out;
}

const HEADER = /\b(home|unit|lot|fund|owed|balance|fees?|note|amount)\b/i;

/**
 * Pasted rows → entries: `home, fund, owed, fees, note`, by tabs (a
 * spreadsheet) or commas. The fund may be left out (`home, owed, fees, note`:
 * Operating). "$1,066.66", "(400.00)", "-400" and "−400" read; a negative is a
 * credit. A header row and blank rows are skipped. A fund named like one of
 * `funds` (case aside) is written as that fund's name.
 */
export function readBalanceGrid(text: string, funds: readonly BalanceFund[]): BalanceEntry[] {
  const byName = new Map(funds.map((f) => [String(f.name ?? "").trim().toLowerCase(), String(f.name ?? "").trim()]));
  const out: BalanceEntry[] = [];
  const raw = String(text ?? "").replace(/^\uFEFF/, "");
  const rows = raw.includes("\t") ? raw.split(/\r?\n/).map((l) => l.split("\t")) : parseCsv(raw).map(joinThousands);
  rows.forEach((cells, i) => {
    const c = cells.map((x) => String(x ?? "").trim());
    if (!c.some(Boolean)) return;
    const [home = "", second = "", ...rest] = c;
    // The fund column may be left out (the second cell is money) or left blank (Operating).
    const fundGiven = !isMoney(second);
    const [owedRaw = "", feesRaw = "", ...noteParts] = fundGiven ? rest : [second, ...rest];
    if (!out.length && !isMoney(owedRaw) && HEADER.test(c.join(" "))) return;
    const owed = money(owedRaw);
    const fees = feesRaw ? money(feesRaw) : 0;
    const fundTyped = fundGiven ? second : "";
    const fund = fundTyped ? (byName.get(fundTyped.toLowerCase()) ?? fundTyped) : null;
    const note = noteParts.join(", ").trim();
    let unreadable: string | null = null;
    if (!home) unreadable = "Name the home.";
    else if (owedRaw && owed == null) unreadable = `"${owedRaw}" is not an amount.`;
    else if (feesRaw && fees == null) unreadable = `Fees "${feesRaw}" is not an amount.`;
    else if (fees != null && fees < 0) unreadable = "Fees can't be less than $0.00.";
    else if (!owedRaw && !feesRaw) unreadable = "Enter what the home owes, like 533.33.";
    out.push({
      line: i + 1,
      home,
      fund: fund && fund.toLowerCase() !== "operating" ? fund : null,
      owedCents: owed ?? 0,
      feesCents: fees ?? 0,
      note: note ? note.slice(0, 200) : null,
      source: "grid",
      ...(unreadable ? { unreadable } : {}),
    });
  });
  return out;
}

/** An import's stored balance lines (`setup_imports.balances`, 5.1) as entries. */
export function entriesFromImport(lines: unknown): BalanceEntry[] {
  const list = Array.isArray(lines) ? (lines as Array<Record<string, unknown>>) : [];
  return list.map((b) => ({
    line: Number(b.line) || 0,
    home: String(b.unitNumber ?? ""),
    fund: b.fundId ? String(b.fundName ?? "") || null : null,
    fundId: b.fundId ? String(b.fundId) : null,
    owedCents: Math.round(Number(b.cents) || 0),
    feesCents: Math.round(Number(b.feesCents) || 0),
    note: null,
    source: "import" as const,
  }));
}

// ── The plan ───────────────────────────────────────────────────────────────

/** The reason the owner reads on the charge (≤ 200 characters of note). */
export function balanceReason(startDate: string, note: string | null): string {
  const base = `Balance on ${longDay(startDate)}, from the association's records before HOA Connect`;
  const n = String(note ?? "").trim().slice(0, 200);
  return n ? `${base}: ${n}` : base;
}

/** The credit's reason: a negative balance is money paid ahead. */
export function creditReason(startDate: string, note: string | null): string {
  const base = `Credit on ${longDay(startDate)}, from the association's records before HOA Connect`;
  const n = String(note ?? "").trim().slice(0, 200);
  return n ? `${base}: ${n}` : base;
}

const label = (unitNumber: string) => (unitNumber ? `Unit ${unitNumber}` : "A home");
const fundOf = (id: string | null, funds: readonly BalanceFund[], operating: string | null) =>
  id == null || id === operating ? "Operating" : String(funds.find((f) => String(f.id) === id)?.name ?? "Fund");

export function planBalances(
  entries: readonly BalanceEntry[],
  ctx: {
    /** The homes with their owner ON THE START DATE (`paidAheadHomes(…, startDate)`). */
    homes: readonly PaidAheadHome[];
    funds: readonly BalanceFund[];
    adjustments: readonly AdjustmentRecord[];
    startDate: string;
    /** Live charges for the first period, read only to warn (§3.7). */
    openCharges: ReadonlyArray<{ unitId: string; fundId: string | null; cents: number }>;
    /** Every unit of the community, to tell "no such home" from "no owner on the start date". */
    units?: ReadonlyArray<{ unitId: string; unitNumber: string }>;
    operatingFundId?: string | null;
  },
): BalancePlan {
  const operating = ctx.operatingFundId ?? ctx.funds.find((f) => f.kind === "operating" && (f.status ?? "active") === "active")?.id ?? null;
  const homeBy = new Map(ctx.homes.map((h) => [homeKey(h.unitNumber), h]));
  const unitBy = new Map((ctx.units ?? []).map((u) => [homeKey(u.unitNumber), u]));
  const fundBy = new Map(ctx.funds.map((f) => [String(f.name ?? "").trim().toLowerCase(), f]));
  const plan: BalancePlan = {
    broughtForward: [],
    credits: [],
    listed: [],
    problems: [],
    warnings: [],
    totals: { broughtForwardCents: 0, feesCents: 0, creditCents: 0, homes: 0, byFund: [] },
  };
  const seen = new Map<string, number>();
  const start = longDay(ctx.startDate);
  // Homes with a live Past Years line are netted on their total, after every line is read (below).
  type PoolItem = { e: BalanceEntry; h: PaidAheadHome; owner: string; fundId: string | null; fundName: string; owed: number };
  type Pool = { any: AlreadyOnAccount; items: PoolItem[] };
  const pools = new Map<string, Pool | null>();
  const poolOf = (unitId: string): Pool | null => {
    if (!pools.has(unitId)) {
      const any = alreadyBroughtForward(ctx.adjustments, { unitId, fundId: "any", operatingFundId: operating });
      pools.set(unitId, any.lines.some((a) => a.pastYearId) ? { any, items: [] } : null);
    }
    return pools.get(unitId)!;
  };
  const askLine = (it: PoolItem, net: NetResult, used: { cents: number; feesCents: number }, words: string[]) => {
    const { e, h } = it;
    plan.broughtForward.push({
      line: e.line,
      unitId: h.unitId,
      memberId: h.memberId,
      unitNumber: h.unitNumber,
      owner: it.owner,
      fundId: it.fundId,
      fundName: it.fundName,
      cents: net.cents,
      feesCents: net.feesCents,
      enteredCents: it.owed,
      enteredFeesCents: e.feesCents,
      already: used.cents,
      alreadyFees: used.feesCents,
      reason: balanceReason(ctx.startDate, e.note),
      note: e.note ?? null,
      words: words.length ? words.join(". ") : null,
    });
    const bill = ctx.openCharges.find((c) => c.unitId === h.unitId && (c.fundId === operating ? null : c.fundId) === it.fundId && c.cents > 0 && net.cents >= c.cents);
    if (bill) {
      const month = new Date(`${ctx.startDate.slice(0, 10)}T00:00:00Z`).toLocaleDateString("en-US", { month: "long", timeZone: "UTC" });
      plan.warnings.push({ line: e.line, words: `${h.label} already has its ${month} bill (${usd(bill.cents)}). Is the ${usd(bill.cents)} here ${month}'s? Then leave it out.` });
    }
  };

  for (const e of entries) {
    const problem = (words: string) => plan.problems.push({ line: e.line, words });
    if (e.unreadable) {
      problem(e.unreadable);
      continue;
    }
    const h = homeBy.get(homeKey(e.home));
    if (!h) {
      const u = unitBy.get(homeKey(e.home));
      problem(u ? `${label(u.unitNumber)} had no owner on ${start}.` : `No home ${e.home || "by that name"}.`);
      continue;
    }
    // The fund: an import names it by id; a list by name; blank is Operating.
    let fundId: string | null;
    if (e.fundId !== undefined && e.fundId !== null) {
      const f = ctx.funds.find((x) => String(x.id) === e.fundId);
      if (!f) {
        problem(`No fund called ${e.fund ?? "that"}.`);
        continue;
      }
      if ((f.status ?? "active") !== "active") {
        problem(`The ${f.name} fund is closed.`);
        continue;
      }
      fundId = String(f.id) === operating ? null : String(f.id);
    } else if (e.fund && e.fund.trim().toLowerCase() !== "operating") {
      const f = fundBy.get(e.fund.trim().toLowerCase());
      if (!f) {
        problem(`No fund called ${e.fund}.`);
        continue;
      }
      if ((f.status ?? "active") !== "active") {
        problem(`The ${f.name} fund is closed.`);
        continue;
      }
      fundId = String(f.id) === operating ? null : String(f.id);
    } else fundId = null;
    const fundName = fundOf(fundId, ctx.funds, operating);

    const key = `${h.unitId}|${fundId ?? ""}`;
    if (seen.has(key)) {
      problem(`${h.label} ${fundName} is already on line ${seen.get(key)}.`);
      continue;
    }
    seen.set(key, e.line);
    if (e.owedCents < 0 && fundId) {
      problem(`${h.label}: a credit is held in Operating. Put the ${usd(-e.owedCents)} on an Operating line.`);
      continue;
    }

    const owner = h.household ?? "The owner";
    // Credits: netted against paid-ahead credits already on the home.
    if (e.owedCents < 0) {
      const had = alreadyCredited(ctx.adjustments, h.unitId);
      const want = -e.owedCents;
      const net = netBroughtForward({ cents: want }, { cents: had.cents });
      if (net.state === "ask") {
        plan.credits.push({
          line: e.line,
          unitId: h.unitId,
          memberId: h.memberId,
          unitNumber: h.unitNumber,
          owner,
          cents: net.cents,
          enteredCents: want,
          already: had.cents,
          reason: creditReason(ctx.startDate, e.note),
          note: e.note ?? null,
          words: had.cents ? `${usd(want)} credit; ${usd(had.cents)} already credited; asking for ${usd(net.cents)}` : null,
        });
      } else if (net.state === "already") {
        plan.listed.push({ line: e.line, home: h.label, words: `Already credited: ${usd(had.cents)} (${had.words}).` });
      } else if (net.state === "smaller") {
        plan.listed.push({ line: e.line, home: h.label, words: `The list says a ${usd(want)} credit; ${usd(had.cents)} is already credited. A credit is never taken back here.` });
      }
    }

    // Owed (and fees): netted per home per fund against everything brought forward,
    // or, for a Past Years home, on the home's total once every line is read.
    const owed = Math.max(0, e.owedCents);
    if (!owed && !e.feesCents) continue;
    const pool = poolOf(h.unitId);
    if (pool) {
      pool.items.push({ e, h, owner, fundId, fundName, owed });
      continue;
    }
    const had = alreadyBroughtForward(ctx.adjustments, { unitId: h.unitId, fundId, operatingFundId: operating });
    const net = netBroughtForward({ cents: owed, feesCents: e.feesCents }, had);
    if (net.state === "ask") {
      const words: string[] = [];
      if (had.cents && owed) words.push(`${usd(owed)} owed; ${usd(had.cents)} already brought forward; asking for ${usd(net.cents)}`);
      if (had.feesCents && e.feesCents) words.push(`${usd(e.feesCents)} fees; ${usd(had.feesCents)} already brought forward; asking for ${usd(net.feesCents)}`);
      if (net.smallerPart) words.push(`The ${net.smallerPart === "owed" ? "amount owed" : "fees"} say less than is already on the account: answer it with a credit.`);
      askLine({ e, h, owner, fundId, fundName, owed }, net, had, words);
    } else if (net.state === "already") {
      const parts = [had.cents ? `${usd(had.cents)} ${fundName}` : null, had.feesCents ? `${usd(had.feesCents)} fees` : null].filter(Boolean).join(" and ");
      plan.listed.push({ line: e.line, home: h.label, words: `Already on the account: ${parts} (${had.words}).` });
    } else if (net.state === "smaller") {
      const said = net.smallerPart === "fees" ? `${usd(e.feesCents)} in fees` : usd(owed);
      const there = net.smallerPart === "fees" ? `${usd(had.feesCents)} in fees` : usd(had.cents);
      plan.listed.push({ line: e.line, home: h.label, words: `The list says ${said}; ${there} is already on the account. A balance is never taken back here: answer it with a credit.` });
    }
  }

  // Past Years homes (Decided, Peter 2026-12-14): Σ asked = max(0, Σ listed − Σ already, every fund).
  // Each line first uses what is already in its own fund, then what is left in another fund, which the
  // line says is held there and should be moved with a transfer.
  for (const pool of pools.values()) {
    if (!pool || !pool.items.length) continue;
    const fundKeyOf = (f: string | null) => (f && f !== operating ? f : "");
    const bucket = new Map<string, number>();
    for (const a of pool.any.lines) bucket.set(fundKeyOf(a.fundId), (bucket.get(fundKeyOf(a.fundId)) ?? 0) + a.amountCents);
    let feesLeft = pool.any.feesCents;
    const own = pool.items.map((it) => {
      const k = fundKeyOf(it.fundId);
      const take = Math.min(it.owed, bucket.get(k) ?? 0);
      bucket.set(k, (bucket.get(k) ?? 0) - take);
      return take;
    });
    const label = pool.items[0]!.h.label;
    const homeEntered = pool.items.reduce((s, it) => s + it.owed + it.e.feesCents, 0);
    pool.items.forEach((it, i) => {
      const moves: string[] = [];
      let used = own[i]!;
      // Operating's money first, then the other funds in the order they were brought forward.
      for (const k of ["", ...[...bucket.keys()].filter((x) => x !== "")]) {
        const left = bucket.get(k) ?? 0;
        const take = Math.min(it.owed - used, left);
        if (take <= 0) continue;
        bucket.set(k, left - take);
        used += take;
        moves.push(`The ${usd(take)} from Past Years is held in ${fundOf(k || null, ctx.funds, operating)}: move it to ${it.fundName} with a transfer.`);
      }
      const usedFees = Math.min(it.e.feesCents, feesLeft);
      feesLeft -= usedFees;
      const net: NetResult = { cents: it.owed - used, feesCents: it.e.feesCents - usedFees, state: "ask", smallerPart: null };
      if (net.cents || net.feesCents) {
        const words: string[] = [];
        if (used && it.owed) words.push(`${usd(it.owed)} owed; ${usd(used)} already brought forward from Past Years; asking for ${usd(net.cents)}`);
        if (usedFees && it.e.feesCents) words.push(`${usd(it.e.feesCents)} fees; ${usd(usedFees)} already brought forward from Past Years; asking for ${usd(net.feesCents)}`);
        askLine(it, net, { cents: used, feesCents: usedFees }, [...words, ...moves]);
        plan.broughtForward.at(-1)!.homeEnteredCents = homeEntered;
      } else {
        // Named for its fund only when all of it is already there; otherwise the move says where it is.
        const parts = [used ? `${usd(used)}${moves.length ? "" : ` ${it.fundName}`}` : null, usedFees ? `${usd(usedFees)} fees` : null].filter(Boolean).join(" and ");
        plan.listed.push({ line: it.e.line, home: it.h.label, words: [`Already on the account: ${parts} (${pool.any.words}).`, ...moves].join(" ") });
      }
    });
    const entered = pool.items.reduce((s, it) => s + it.owed, 0);
    const enteredFees = pool.items.reduce((s, it) => s + it.e.feesCents, 0);
    if (entered < pool.any.cents || enteredFees < pool.any.feesCents) {
      const fees = enteredFees || pool.any.feesCents;
      const said = [usd(entered), fees ? `${usd(enteredFees)} in fees` : null].filter(Boolean).join(" and ");
      const there = [usd(pool.any.cents), fees ? `${usd(pool.any.feesCents)} in fees` : null].filter(Boolean).join(" and ");
      plan.listed.push({ line: pool.items.at(-1)!.e.line, home: label, words: `The list adds up to ${said}; ${there} is already on the account. A balance is never taken back here: answer it with a credit.` });
    }
  }
  const byLine = (a: { line: number }, b: { line: number }) => a.line - b.line;
  plan.broughtForward.sort(byLine);
  plan.listed.sort(byLine);
  plan.warnings.sort(byLine);

  const t = plan.totals;
  t.broughtForwardCents = plan.broughtForward.reduce((s, l) => s + l.cents, 0);
  t.feesCents = plan.broughtForward.reduce((s, l) => s + l.feesCents, 0);
  t.creditCents = plan.credits.reduce((s, l) => s + l.cents, 0);
  t.homes = new Set([...plan.broughtForward, ...plan.credits].map((l) => l.unitId)).size;
  const byFund = new Map<string, { fundId: string | null; name: string; cents: number }>();
  for (const l of plan.broughtForward) {
    if (!l.cents) continue;
    const k = l.fundId ?? "";
    const had = byFund.get(k) ?? { fundId: l.fundId, name: l.fundName, cents: 0 };
    had.cents += l.cents;
    byFund.set(k, had);
  }
  t.byFund = [...byFund.values()].sort((a, b) => Number(b.fundId == null) - Number(a.fundId == null) || a.name.localeCompare(b.name));
  return plan;
}

// ── Preview equals write ───────────────────────────────────────────────────

/** Every 5.2 line's `client_key` starts with this; books rule 24 finds them by it (kept in opening.ts, which words those lines). */
export { BALANCE_KEY_PREFIX };

/** What the board is asked: the write refuses (409 plan_changed) when this differs from the preview's. */
export function balancePlanKey(plan: Pick<BalancePlan, "broughtForward" | "credits">): string {
  return JSON.stringify([
    plan.broughtForward.map((l) => [l.line, l.unitId, l.memberId, l.fundId, l.cents, l.feesCents, l.reason]),
    plan.credits.map((l) => [l.line, l.unitId, l.memberId, l.cents, l.reason]),
  ]);
}

/** The frozen figures on a 5.2 line (books rule 24 checks the line against them and its source). */
export function balanceSnapshot(
  source: { kind: "import" | "grid"; importId?: string | null },
  l: { line: number; fundId: string | null; enteredCents: number; enteredFeesCents?: number; already: number; alreadyFees?: number; cents: number; feesCents?: number; homeEnteredCents?: number },
  credit = false,
) {
  return {
    source: source.kind,
    ...(source.importId ? { importId: source.importId } : {}),
    line: l.line,
    fundId: l.fundId,
    credit,
    enteredCents: l.enteredCents,
    enteredFeesCents: l.enteredFeesCents ?? 0,
    alreadyCents: l.already,
    alreadyFeesCents: l.alreadyFees ?? 0,
    amountCents: credit ? -l.cents : l.cents,
    feesCents: l.feesCents ?? 0,
    ...(l.homeEnteredCents != null ? { homeEnteredCents: l.homeEnteredCents } : {}),
  };
}

/** "5 homes · $2,140.00 owed · $85.00 fees · 1 credit $400.00". */
export function planSummary(t: BalancePlan["totals"], credits: number): string {
  const parts = [`${t.homes} ${t.homes === 1 ? "home" : "homes"}`, `${usd(t.broughtForwardCents)} owed`];
  if (t.feesCents) parts.push(`${usd(t.feesCents)} fees`);
  if (credits) parts.push(`${credits} ${credits === 1 ? "credit" : "credits"} ${usd(t.creditCents)}`);
  return parts.join(" · ");
}

// ── The board's card ───────────────────────────────────────────────────────

/** The list's own note, out of a line's reason ("Balance on Jan 1, 2026, from … HOA Connect: missed Q4" → "missed Q4"). */
export function reasonNote(reason: string | null | undefined): string | null {
  const m = /^(?:Balance|Credit) on [^,]+, \d{4}, from the association's records before HOA Connect(?:: ([\s\S]*))?$/.exec(String(reason ?? "").trim());
  if (!m) return reason ? String(reason).trim() || null : null;
  return m[1]?.trim() || null;
}

/** One line of an opening list, as the board reads it before deciding. */
export interface OpeningBatchLine {
  home: string;
  owner: string | null;
  fund: string | null;
  /** What the home owes (or the credit), fees apart; always positive. */
  cents: number;
  feesCents: number;
  credit: boolean;
  note: string | null;
}

/** A list's stored lines (opening_adjustments of one approval) for its card, by home number. */
export function openingBatchLines(rows: ReadonlyArray<Record<string, any>>): OpeningBatchLine[] {
  const toCents = (v: unknown) => Math.round((Number(v) || 0) * 100);
  return rows
    .map((r) => {
      const amount = toCents(r.amount);
      const member = r.member && typeof r.member === "object" ? r.member : null;
      const owner = member ? [member.first_name, member.last_name].filter(Boolean).join(" ").trim() || null : null;
      return {
        home: String((r.unit && typeof r.unit === "object" ? r.unit.unit_number : null) ?? "").trim(),
        owner,
        fund: amount < 0 ? null : (r.fund && typeof r.fund === "object" ? r.fund.name : null) ?? "Operating",
        cents: Math.abs(amount),
        feesCents: toCents(r.fees_amount),
        credit: amount < 0,
        note: reasonNote(r.reason),
      };
    })
    .sort((a, b) => a.home.localeCompare(b.home, undefined, { numeric: true }));
}
