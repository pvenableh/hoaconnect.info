/**
 * A scripted test year close, through the app's own routes (docs/plan-fund-ledger.md §8, S16).
 *
 *   pnpm test:year-close --org books-test-small            # runs the whole close
 *   pnpm test:year-close --org books-test-small --dry      # prints the plan and the state it would start from; writes nothing
 *   pnpm test:year-close --org books-test-large --closer board   # a board member (not the president) closes it
 *
 * Options: --year YYYY (default: the year the books start), --base http://localhost:3000 (the running app, started
 * with FUND_LEDGER=1), --closer president|board, --ready-by accountant|treasurer, --stop-at-ready (leave the year marked ready, to look at the page).
 *
 * It signs in as separate people (the sign-ins in the gitignored `.env.test-books`) and calls the same routes the
 * screens call: month check, sign-off, year-end entries, unpaid bills, close. It then reads the stored ledger with
 * the app's token to check the closed year, downloads the pack and the QuickBooks file, and runs `pnpm check:books`.
 * TEST COMMUNITIES ONLY: it refuses any slug that is not one of the two books test communities. It sends no email.
 * Exit 0 when every assertion passes, 1 when one fails, 2 when it could not run.
 */
import { createDirectus, rest, staticToken } from "@directus/sdk";
import { postLedger } from "../core/server/utils/ledger-writer";
import { spawnSync } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { BOOKS_COMMUNITIES, booksEnvKey, type BooksRoleKey } from "../core/shared/test-community/books-seed";
import { lastDayOf } from "../core/shared/ledger/close/months";
import { lockNotice } from "../core/shared/ledger/close/lock-notice";
import { dayAfter } from "../core/shared/ledger/books/draft";
import {
  Assertions, carryDifferences, castFor, castProblems, closedYearProblems, coverVerdict, isPlainRefusal, missingPackFiles, nextMonthMove, openingCarryProblems, planSteps,
  qboProblems, reversalProblems, yearEndsInFuture, type MonthState, type RoleKey, type StoredLine,
} from "../core/shared/ledger/close/test-year-close";
import { periodsOfYear } from "../core/shared/ledger/close/year-close";

const { DIRECTUS_URL, DIRECTUS_STATIC_TOKEN } = process.env;
const args = process.argv.slice(2);
const val = (n: string) => (args.includes(n) ? args[args.indexOf(n) + 1] : undefined);
const DRY = args.includes("--dry");
const SLUG = val("--org");
const BASE = val("--base") ?? "http://localhost:3000";
const CLOSER = (val("--closer") ?? "president") as "president" | "board";
const READY_BY = (val("--ready-by") ?? "accountant") as "accountant" | "treasurer";
const STOP_AT_READY = args.includes("--stop-at-ready");
const ENV_FILE = ".env.test-books";

const say = (m = "") => console.log(m);
const fail = (m: string): never => {
  console.error(`\n❌ ${m}`);
  process.exit(2);
};

if (!DIRECTUS_URL || !DIRECTUS_STATIC_TOKEN) fail("DIRECTUS_URL and DIRECTUS_STATIC_TOKEN are required (run it as `pnpm test:year-close`).");
if (!SLUG) fail("--org <slug> is required (books-test-small or books-test-large).");
const community = BOOKS_COMMUNITIES.find((c) => c.slug === SLUG);
if (!community) fail(`${SLUG} is not a books test community: refusing. (Only ${BOOKS_COMMUNITIES.map((c) => c.slug).join(" and ")}.)`);
if (!["president", "board"].includes(CLOSER)) fail("--closer is president or board.");

// ── Directus (the app's own token, as check-books does): reads, and the one test source row ──
const dx = async (path: string, init: RequestInit = {}) => {
  const r = await fetch(`${DIRECTUS_URL}${path}`, { ...init, headers: { authorization: `Bearer ${DIRECTUS_STATIC_TOKEN}`, "content-type": "application/json", ...(init.headers ?? {}) } });
  const text = await r.text();
  if (!r.ok) throw new Error(`Directus ${r.status} ${path}: ${text.slice(0, 200)}`);
  return text ? JSON.parse(text).data : null;
};
const read = (collection: string, query: Record<string, string>) => dx(`/items/${collection}?${new URLSearchParams({ limit: "-1", ...query }).toString()}`) as Promise<any[]>;
const idOf = (v: unknown): string | null => (v && typeof v === "object" ? (((v as { id?: unknown }).id as string | undefined) ?? null) : v ? String(v) : null);

// ── Sign-ins from .env.test-books (never printed) ──
const secrets = new Map<string, string>();
if (existsSync(ENV_FILE)) for (const line of readFileSync(ENV_FILE, "utf8").split("\n")) {
  const m = /^([A-Z_]+)=(.*)$/.exec(line);
  if (m) secrets.set(m[1]!, m[2]!);
}

interface Res {
  status: number;
  body: any;
  /** The plain-words message of a refusal. */
  message: string;
}
class Person {
  cookie = "";
  userId = "";
  constructor(readonly key: RoleKey) {}
  async signIn(): Promise<void> {
    const email = secrets.get(booksEnvKey(SLUG!, this.key as BooksRoleKey, "EMAIL"));
    const password = secrets.get(booksEnvKey(SLUG!, this.key as BooksRoleKey, "PASSWORD"));
    if (!email || !password) throw new Error(`No sign-in for ${this.key} in ${ENV_FILE}. Run pnpm seed:books-test -- --apply.`);
    const r = await fetch(`${BASE}/api/auth/login`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ email, password }) });
    if (!r.ok) throw new Error(`${this.key} could not sign in (${r.status}).`);
    this.cookie = r.headers.getSetCookie().map((c) => c.split(";")[0]).join("; ");
    this.userId = String(((await r.json()) as any)?.user?.id ?? "");
  }
  async call(method: "GET" | "POST", path: string, body?: unknown): Promise<Res> {
    const r = await fetch(`${BASE}${path}`, { method, headers: { cookie: this.cookie, "content-type": "application/json" }, body: body ? JSON.stringify(body) : undefined });
    const text = await r.text();
    let parsed: any;
    try {
      parsed = text ? JSON.parse(text) : null;
    } catch {
      parsed = null;
    }
    return { status: r.status, body: parsed, message: String(parsed?.message ?? parsed?.statusMessage ?? text.slice(0, 200)) };
  }
  async bytes(path: string): Promise<{ status: number; data: Buffer }> {
    const r = await fetch(`${BASE}${path}`, { headers: { cookie: this.cookie } });
    return { status: r.status, data: Buffer.from(await r.arrayBuffer()) };
  }
}

const A = new Assertions();
const notes: string[] = [];

async function main() {
  const [org] = await read("hoa_organizations", { filter: JSON.stringify({ slug: { _eq: SLUG } }), fields: "id,slug,name,payments_test_mode,is_demo,books_start_date,fiscal_year_start_month,timezone" });
  if (!org) fail(`No community "${SLUG}". Run pnpm seed:books-test -- --apply.`);
  if (org.is_demo || org.payments_test_mode !== true) fail(`${SLUG} is not in test mode: refusing.`);
  const orgId: string = org.id;
  const startMonth = Number(org.fiscal_year_start_month) || 1;
  const year = Number(val("--year") ?? String(org.books_start_date ?? "").slice(0, 4));
  if (!year) fail("Could not tell which year to close; pass --year YYYY.");
  const starts = `${year}-${String(startMonth).padStart(2, "0")}-01`;
  const periods = periodsOfYear({ starts_on: starts });
  const yearEnd = lastDayOf(periods[11]!);
  const nextFirst = dayAfter(yearEnd);
  const today = new Date().toLocaleDateString("en-CA", { timeZone: org.timezone || "America/New_York" });
  const cast = castFor(CLOSER, READY_BY);
  const problemsInCast = castProblems(cast);
  if (problemsInCast.length) fail(problemsInCast.join(" "));

  say(`\nTest year close: ${org.name} (${SLUG}), fiscal year ${year} (${starts} to ${yearEnd}), today ${today}${DRY ? "  [DRY: nothing is written]" : ""}\n`);
  for (const s of planSteps({ slug: SLUG!, year, startMonth, cast })) say(`  ${s}`);

  // ── What is there now (read only) ──
  const rows = async () => ({
    periods: await read("ledger_periods", { filter: JSON.stringify({ organization: { _eq: orgId } }), fields: "period,state,checked_by,signed_by", sort: "period" }),
    years: await read("ledger_years", { filter: JSON.stringify({ organization: { _eq: orgId } }), fields: "id,fiscal_year,state,unpaid_bills,tier_rule,closed_by,closed_at" }),
    approvals: await read("money_approvals", { filter: JSON.stringify({ organization: { _eq: orgId }, kind: { _eq: "adjust" } }), fields: "id,state,reason,requested_by,lines" }),
    entries: await read("ledger_entries", { filter: JSON.stringify({ organization: { _eq: orgId } }), fields: "id,kind,source_key,entry_date,period,reverses" }),
  });
  const before = await rows();
  const count = (k: string) => before.entries.filter((e) => e.kind === k).length;
  say(`\nBefore: ${before.entries.length} ledger entries (${count("closing")} closing, ${count("adjusting")} adjusting); months signed off ${before.periods.filter((p) => p.state === "signed_off").length}, checked ${before.periods.filter((p) => p.state === "checked").length}; year row ${before.years.map((y) => `${y.fiscal_year}:${y.state}`).join(", ") || "none"}; year-end entries waiting ${before.approvals.filter((a) => a.state === "pending").length}, approved ${before.approvals.filter((a) => a.state === "approved").length}.`);
  if (DRY) {
    say(`\n${yearEndsInFuture(yearEnd, today) ? `Note: ${year} has not ended (today is ${today}); the last month cannot be checked until ${nextFirst}, so a real run would stop there.` : `${year} is over: a real run can close it.`}\nDry run done.`);
    return;
  }

  // ── Sign in ──
  const roles = [...new Set<RoleKey>([...Object.values(cast), "adviser", "owner", "board", "manager"])];
  const who = {} as Record<RoleKey, Person>;
  try {
    for (const k of roles) await (who[k] = new Person(k)).signIn();
  } catch (e) {
    fail((e as Error).message + ` Is the app running at ${BASE} with FUND_LEDGER=1?`);
  }
  const P = (part: keyof typeof cast) => who[cast[part]];
  const q = `orgId=${orgId}`;
  const yearView = (p: Person) => p.call("GET", `/api/org/ledger/year?${q}&date=${yearEnd}`);
  const first = await yearView(P("checker"));
  if (!A.check("A01", "The app answers with the ledger on", first.status === 200, `status ${first.status} ${first.status === 200 ? "" : first.message}`)) return;
  A.check("A02", "Separate people play checker, signer, author, approver", castProblems(cast).length === 0, `${cast.checker}/${cast.signer}, ${cast.author}/${cast.approver}`);
  if (first.body.year.state === "closed") {
    A.check("A03", "The year is open to begin with", false, `${year} is already closed. A closed year is never reopened: re-seed with pnpm seed:books-test -- --apply (a year that is over, e.g. --year ${year}).`);
    return;
  }

  // ── 1. Close is refused while something is open ──
  // (Only when the year says it is not ready: a ready year would really close.)
  if (!first.body.ready.ok) {
    const r1 = await P("closer").call("POST", "/api/org/ledger/year/close", { orgId, date: yearEnd });
    const openMonths = before.periods.filter((p) => p.state === "signed_off").length < 12;
    A.check("A10", "Closing while something is open is refused, in plain words, with the reasons", r1.status === 409 && isPlainRefusal(r1.message) && (!openMonths || /not signed off/.test(r1.message)), `${r1.status}: ${r1.message}`);
  } else notes.push("The year was already ready to close, so the first refusal could not be tried.");

  // ── 2. Every month checked, then signed off, by two people ──
  const monthLog: string[] = [];
  let blockedAt: string | null = null;
  let sameHand = 0;
  for (const period of periods) {
    const sess = P("checker");
    let view = (await sess.call("GET", `/api/org/ledger/month/check?${q}&period=${period}`)).body;
    if (!view) fail(`Could not read the month check for ${period}.`);
    let move = nextMonthMove({ state: view.state as MonthState, lastDay: lastDayOf(period), today });
    if (move === "wait_for_calendar") {
      const tried = await sess.call("POST", "/api/org/ledger/month/check", { orgId, period });
      A.check("A22", `${period} cannot be checked before it is over, and says so`, tried.status >= 400 && /over/.test(tried.message), `${tried.status}: ${tried.message}`);
      blockedAt = period;
      break;
    }
    if (move === "type_and_check") {
      for (const acct of view.accounts.filter((a: any) => a.needsBalance || (a.bankSource === "typed" && a.bankCents !== a.ledgerCents))) {
        // These test communities have no bank feed: the checker types the statement balance, which here equals the books'.
        const t = await sess.call("POST", "/api/org/ledger/month/type-balance", { orgId, period, bankAccount: acct.account, balance: acct.ledgerCents / 100 });
        if (t.status !== 200) fail(`${period}: typing the balance for ${acct.name} was refused: ${t.message}`);
      }
      view = (await sess.call("GET", `/api/org/ledger/month/check?${q}&period=${period}`)).body;
      if (!view.agrees) {
        A.check("A20", `${period} agrees with the bank once the balance is typed`, false, view.accounts.flatMap((a: any) => a.toLookAt.map((i: any) => i.text)).slice(0, 4).join(" | "));
        blockedAt = period;
        break;
      }
      const c = await sess.call("POST", "/api/org/ledger/month/check", { orgId, period });
      if (c.status !== 200) {
        A.check("A20", `${period} can be marked checked`, false, `${c.status}: ${c.message}`);
        blockedAt = period;
        break;
      }
      view.state = "checked";
      view.checkedBy = sess.userId;
      move = "sign_off";
    }
    if (move === "sign_off") {
      // Never the person who checked it: the signer, or a board member when the signer checked.
      const signer = view.checkedBy === P("signer").userId ? who.board : P("signer");
      if (signer.userId === view.checkedBy) sameHand++;
      let s = await signer.call("POST", "/api/org/ledger/month/signoff", { orgId, period });
      if (s.status === 409 && s.body?.data?.warning) s = await signer.call("POST", "/api/org/ledger/month/signoff", { orgId, period, confirmed: true });
      if (s.status !== 200) {
        A.check("A21", `${period} can be signed off`, false, `${s.status}: ${s.message}`);
        blockedAt = period;
        break;
      }
      monthLog.push(`${period} by ${signer.key}`);
    }
  }
  const after1 = (await rows()).periods;
  const signedCount = periods.filter((p) => after1.find((x) => x.period === p)?.state === "signed_off").length;
  A.check("A23", "Every month of the year is checked and signed off", signedCount === 12, `${signedCount} of 12${blockedAt ? `; stopped at ${blockedAt}` : ""}`);
  A.check("A24", "No month was checked and signed off by the same person", sameHand === 0 && periods.every((p) => { const r = after1.find((x) => x.period === p); return !r || !r.signed_by || idOf(r.signed_by) !== idOf(r.checked_by); }), "checked_by differs from signed_by on every row");
  if (blockedAt) {
    // The year cannot close yet. Show what the close says now, then stop honestly.
    const r = await P("closer").call("POST", "/api/org/ledger/year/close", { orgId, date: yearEnd });
    A.check("A25", "The close is still refused, with the reason", r.status === 409 && isPlainRefusal(r.message), `${r.status}: ${r.message}`);
    notes.push(yearEndsInFuture(yearEnd, today) ? `${year} is not over (today ${today}); run again on or after ${nextFirst}, or re-seed a year that is over: pnpm seed:books-test -- --apply --year ${year - 1}.` : `Stopped at ${blockedAt}.`);
    return;
  }

  // ── 3. Year-end entries and the board's unpaid bills ──
  const NOTE = "Year-close test (script)";
  const funds = (await P("author").call("GET", `/api/org/ledger/year?${q}&date=${yearEnd}`)).body.funds as Array<{ id: string; name: string; operating: boolean }>;
  const operating = funds.find((f) => f.operating)!.id;
  const have = (await rows()).approvals;
  if (!have.some((a) => a.reason === `${NOTE}: accrued landscaping`)) {
    const e = await P("author").call("POST", "/api/org/ledger/year/adjustments", {
      orgId,
      adjustment: { date: yearEnd, memo: `${NOTE}: accrued landscaping`, reverse_next_year: true, lines: [{ fund: operating, account: "5010", debit: 150 }, { fund: operating, account: "2010", credit: 150 }] },
    });
    A.check("A30", "The accountant can enter a year-end accrual that reverses next year", e.status === 200, `${e.status} ${e.status === 200 ? "" : e.message}`);
  }
  const unpaid = (await yearView(P("bills_author"))).body.unpaidBills as string;
  if (unpaid === "not_answered" || unpaid === "none") {
    const b = await P("bills_author").call("POST", "/api/org/ledger/year/unpaid-bills", { orgId, date: yearEnd, bills: [{ category: "utilities", fund: null, dollars: 120, vendor: "Test Utilities (script)", bill_date: yearEnd, memo: `${NOTE}: December bill, unpaid` }] });
    A.check("A31", "The treasurer can enter the board's unpaid bills", b.status === 200, `${b.status} ${b.status === 200 ? "" : b.message}`);
  }

  // The author cannot approve their own entry.
  const view2 = (await yearView(P("author"))).body;
  const mineWaiting = view2.pending.find((p: any) => p.mine);
  if (mineWaiting) {
    const self = await P("author").call("POST", "/api/org/ledger/year/adjustments-decide", { orgId, approval: mineWaiting.id, decision: "approve" });
    A.check("A32", "A person cannot approve the entry they entered", self.status >= 400 && isPlainRefusal(self.message), `${self.status}: ${self.message}`);
  }
  // The close names the waiting entries.
  const waiting = (await yearView(P("closer"))).body.pending.length;
  if (waiting) {
    const r2 = await P("closer").call("POST", "/api/org/ledger/year/close", { orgId, date: yearEnd });
    A.check("A33", "Closing while a year-end entry waits is refused, naming it", r2.status === 409 && /waiting for approval/.test(r2.message), `${r2.status}: ${r2.message}`);
  }

  // Settle every waiting entry: someone who did not enter it, and who may.
  let approved = 0;
  let guard = 0;
  while (guard++ < 20) {
    const pend = (await yearView(P("approver"))).body.pending as Array<{ id: string; author: string }>;
    if (!pend.length) break;
    const item = pend[0]!;
    const order = [P("approver"), P("bills_approver"), P("author"), who.board];
    let done = false;
    for (const p of order) {
      if (p.userId === item.author) continue;
      const d = await p.call("POST", "/api/org/ledger/year/adjustments-decide", { orgId, approval: item.id, decision: "approve" });
      if (d.status === 200) {
        approved++;
        done = true;
        break;
      }
    }
    if (!done) {
      A.check("A34", "Every waiting year-end entry can be approved by someone else", false, `Nobody could approve ${item.id}`);
      return;
    }
  }
  A.check("A34", "Every waiting year-end entry is approved by someone else", guard < 20, `${approved} approved`);
  const ready = (await yearView(P("closer"))).body;
  A.check("A35", "The year says it is ready to close", ready.ready.ok, ready.ready.problems.join(" "));

  // ── Take the numbers before the close ──
  const readLines = async (): Promise<{ lines: StoredLine[]; entries: any[] }> => {
    const entries = await read("ledger_entries", { filter: JSON.stringify({ organization: { _eq: orgId } }), fields: "id,kind,source_key,entry_date,period,reverses" });
    const kind = new Map(entries.map((e) => [e.id, e.kind as string]));
    const raw = await read("ledger_lines", { filter: JSON.stringify({ organization: { _eq: orgId } }), fields: "entry,fund,account,amount_cents,entry_date" });
    return { entries, lines: raw.map((l) => ({ entry: idOf(l.entry)!, fund: idOf(l.fund)!, account: String(l.account), amount_cents: Number(l.amount_cents), date: String(l.entry_date).slice(0, 10), kind: kind.get(idOf(l.entry)!) ?? "event" })) };
  };
  const pre = await readLines();

  // ── 4. Close, as the closer ──
  const closer = P("closer");
  const mayClose = (who: Person) => yearView(who).then((r) => r.body?.can?.close);
  notes.push(`Who the app lets close ${year}: ${(await Promise.all((["treasurer", "president", "board", "accountant", "manager", "adviser", "owner"] as RoleKey[]).map(async (k) => `${k} ${(await mayClose(who[k]).catch(() => undefined)) ? "yes" : "no"}`))).join(", ")}.`);
  // Two people: nobody has marked it ready yet, so the closer is refused; the preparer marks it ready, cannot close it too, and then a board member closes it.
  const noAsk = await closer.call("POST", "/api/org/ledger/year/close", { orgId, date: yearEnd });
  A.check("A36", "Closing before anyone marked the year ready is refused, in plain words", noAsk.status === 409 && /ready for review first/.test(noAsk.message), `${noAsk.status}: ${noAsk.message}`);
  const prep = P("ready");
  const asked = await prep.call("POST", "/api/org/ledger/year/close", { orgId, date: yearEnd, step: "ready" });
  A.check("A37", `${cast.ready} marks the year ready for review (nothing is written to the books)`, asked.status === 200, `${asked.status} ${asked.status === 200 ? "" : asked.message}`);
  const again2 = await prep.call("POST", "/api/org/ledger/year/close", { orgId, date: yearEnd, step: "ready" });
  A.check("A38", "Marking it ready twice is refused", again2.status === 409 && /already/.test(again2.message), `${again2.status}: ${again2.message}`);
  const alone = await prep.call("POST", "/api/org/ledger/year/close", { orgId, date: yearEnd });
  A.check("A39", `${cast.ready} cannot close the year they marked ready (a second person has to)`, alone.status === 409 && /second person/.test(alone.message), `${alone.status}: ${alone.message}`);
  const mid = await rows();
  A.check("A39b", "Nothing was closed by those refusals", !mid.entries.some((e) => e.kind === "closing") && mid.years.find((y) => Number(y.fiscal_year) === year)?.state !== "closed", `${mid.entries.filter((e) => e.kind === "closing").length} closing entries`);
  if (STOP_AT_READY) {
    notes.push(`Left marked ready by ${cast.ready}; ${cast.closer} closes it on the Year End page.`);
    return;
  }
  // Taking the mark back, and a mark that lapses when something changes after it.
  const back = await prep.call("POST", "/api/org/ledger/year/close", { orgId, date: yearEnd, step: "withdraw" });
  const afterBack = (await yearView(prep)).body;
  A.check("A39c", "The preparer can take the ready mark back", back.status === 200 && afterBack.closeRequest === null, `${back.status}: ${back.message}`);
  const closeNoMark = await closer.call("POST", "/api/org/ledger/year/close", { orgId, date: yearEnd });
  A.check("A39d", "With the mark taken back, closing is refused again", closeNoMark.status === 409 && /ready for review first/.test(closeNoMark.message), `${closeNoMark.status}: ${closeNoMark.message}`);
  await prep.call("POST", "/api/org/ledger/year/close", { orgId, date: yearEnd, step: "ready" });
  const tweak = await P("author").call("POST", "/api/org/ledger/year/adjustments", { orgId, adjustment: { date: yearEnd, memo: `${NOTE}: change after the review`, lines: [{ fund: operating, account: "5010", debit: 2 }, { fund: operating, account: "2010", credit: 2 }] } });
  const tweakId = (await yearView(P("approver"))).body.pending.find((p: any) => p.memo?.includes("change after the review"))?.id;
  const tweakOk = tweak.status === 200 && tweakId && (await P("approver").call("POST", "/api/org/ledger/year/adjustments-decide", { orgId, approval: tweakId, decision: "approve" })).status === 200;
  const stale = await closer.call("POST", "/api/org/ledger/year/close", { orgId, date: yearEnd });
  A.check("A39e", "An entry added after the ready mark makes it lapse; the closer is told to mark it ready again", !!tweakOk && stale.status === 409 && /Mark it ready again/.test(stale.message), `${stale.status}: ${stale.message}`);
  const again3 = await prep.call("POST", "/api/org/ledger/year/close", { orgId, date: yearEnd, step: "ready" });
  A.check("A39f", "Marking it ready again replaces the lapsed mark", again3.status === 200, `${again3.status}: ${again3.message}`);
  const closed = await closer.call("POST", "/api/org/ledger/year/close", { orgId, date: yearEnd });
  if (!A.check("A40", `${cast.closer} closes the year`, closed.status === 200, `${closed.status} ${JSON.stringify(closed.body)?.slice(0, 120)} ${closed.status === 200 ? "" : closed.message}`)) return;
  A.check("A41", "The close wrote the closing entry and the reversals", closed.body.closing === true && closed.body.reversals >= 1, JSON.stringify(closed.body));

  // ── 5. What the close left ──
  const post = await rows();
  const yr = post.years.find((y) => Number(y.fiscal_year) === year);
  A.check("A50", "The year is stored closed, by someone, with a time", yr?.state === "closed" && !!yr.closed_by && !!yr.closed_at, JSON.stringify({ state: yr?.state, closed_by: !!yr?.closed_by }));
  // The shipped reporting rules start on a date (data/jurisdiction-rules.json); a year that ended before it has no rule to record, and must not invent one.
  const firstTierRule = (JSON.parse(readFileSync(new URL("../data/jurisdiction-rules.json", import.meta.url), "utf8")) as Array<{ rule: string; effective_from: string }>)
    .filter((r) => r.rule === "report_tiers").map((r) => r.effective_from).sort()[0] ?? "9999-12-31";
  const ruleExpected = yearEnd >= firstTierRule;
  A.check("A51", ruleExpected ? "The tier rule is recorded on the year" : `No tier rule is recorded on a year that ended before the rules began (${firstTierRule})`, ruleExpected ? !!yr?.tier_rule : !yr?.tier_rule && !yr?.tier, `tier_rule ${yr?.tier_rule ?? "empty"}, tier ${yr?.tier ?? "empty"}`);
  const after = await readLines();
  const closing = after.entries.filter((e) => e.kind === "closing" && String(e.entry_date).slice(0, 10) === yearEnd);
  A.check("A52", "One closing entry, dated the year's last day", closing.length === 1, `${closing.length}`);
  const problems = closedYearProblems(after.lines, yearEnd);
  A.check("A53", "After closing, only balance-sheet accounts carry a balance and every fund sums to zero", problems.length === 0, problems.join(" "));
  const accruals = after.entries.filter((e) => e.kind === "adjusting" && /^L3[37]:/.test(e.source_key) && String(e.entry_date).slice(0, 4) === String(year));
  const reversible = post.approvals.filter((a) => a.state === "approved" && a.lines?.reverse_next_year && String(a.lines.date) >= starts && String(a.lines.date) <= yearEnd).map((a) => `${a.lines.type === "unpaid_bills" ? "L37" : "L33"}:money_approvals:${a.id}`);
  const entryLines = (id: string) => after.lines.filter((l) => l.entry === id).map((l) => ({ fund: l.fund, account: l.account, amount_cents: l.amount_cents }));
  const accrualSeen = accruals.filter((e) => reversible.includes(e.source_key)).map((e) => ({ source_key: e.source_key, id: e.id, entry_date: String(e.entry_date).slice(0, 10), lines: entryLines(e.id) }));
  const reversalSeen = after.entries.filter((e) => e.reverses).map((e) => ({ reverses: idOf(e.reverses), entry_date: String(e.entry_date).slice(0, 10), lines: entryLines(e.id) }));
  const rp = reversalProblems(accrualSeen, reversalSeen, yearEnd);
  A.check("A54", `Every accrual marked to reverse is reversed on ${nextFirst} (L33, L37)`, accrualSeen.length >= 1 && accrualSeen.length === reversible.length && rp.length === 0, `${accrualSeen.length} accruals (${accrualSeen.map((a) => a.source_key.slice(0, 3)).join(", ")}) ${rp.join(" ")}`);
  const carry = carryDifferences(after.lines, yearEnd);
  A.check("A55", "Opening balances: the closing trial balance carries to the next year (from the lines)", carry.length === 0, carry.slice(0, 3).map((c) => `${c.account} ${c.closing}/${c.opening}`).join(", "));

  // The lock: months, and a write dated in the year.
  const lockedNow = (await P("checker").call("GET", `/api/org/ledger/month/locked?${q}`)).body?.locked as string[] | undefined;
  A.check("A56", "All twelve months of the year are locked", periods.every((p) => lockedNow?.includes(p)), `${lockedNow?.filter((p) => periods.includes(p)).length ?? 0} of 12`);
  const notice = lockNotice(`${year}-12-15`, new Set(lockedNow ?? []));
  A.check("A57", "A date in the year gets the lock notice (booked next year as a correction)", !!notice && notice.includes("signed off"), notice ?? "no notice");
  const late = await P("author").call("POST", "/api/org/ledger/year/adjustments", { orgId, adjustment: { date: yearEnd, memo: `${NOTE}: late`, lines: [{ fund: operating, account: "5010", debit: 1 }, { fund: operating, account: "2010", credit: 1 }] } });
  A.check("A58", "A year-end entry dated in the closed year is refused, in plain words", late.status >= 400 && /closed/i.test(late.message), `${late.status}: ${late.message}`);

  // The pack, and the QuickBooks file.
  const reader = P("author");
  const dir = mkdtempSync(join(tmpdir(), "year-close-"));
  try {
    const packOf = async (y: number) => {
      const z = await reader.bytes(`/api/org/ledger/pack?${q}&year=${y}`);
      if (z.status !== 200) return { status: z.status, names: [] as string[], text: (_prefix: string) => "" };
      const file = join(dir, `pack-${y}.zip`);
      writeFileSync(file, z.data);
      const names = spawnSync("unzip", ["-Z1", file], { encoding: "utf8" }).stdout.split("\n").filter(Boolean);
      return { status: 200, names, text: (prefix: string) => { const n = names.find((x) => x.includes(`${prefix}-`)); return n ? spawnSync("unzip", ["-p", file, n], { encoding: "utf8", maxBuffer: 1 << 28 }).stdout : ""; } };
    };
    const pack = await packOf(year);
    A.check("A60", "The pack downloads, with every promised file", pack.status === 200 && missingPackFiles(pack.names.map((n) => n.split("/").pop()!)).length === 0, `${pack.status}; ${pack.names.length} files; missing ${missingPackFiles(pack.names.map((n) => n.split("/").pop()!)).join(", ") || "none"}`);
    const verdict = coverVerdict(pack.text("00"));
    A.check("A61", "The pack's cover is not a draft and every tie passed", !verdict.draft && verdict.failed.length === 0 && verdict.passed >= 1 && verdict.checkedBooks, `draft ${verdict.draft}, passed ${verdict.passed}, ${verdict.failed.join(" | ") || "none failed"}, books check ${verdict.checkedBooks ? "passed" : "not shown as passed"}`);
    const nextPack = await packOf(year + 1);
    const carryPack = openingCarryProblems(pack.text("02"), nextPack.text("02"));
    A.check("A62", "Opening balances: the next year's pack opens with what this year's pack closed with", nextPack.status === 200 && carryPack.length === 0, `${nextPack.status}; ${carryPack.slice(0, 3).join(" | ") || "every account carries"}`);
    const qbo = await reader.bytes(`/api/org/ledger/journal?${q}&year=${year}`);
    const qp = qboProblems(qbo.data.toString("utf8"));
    A.check("A63", "The QuickBooks journal file generates and every journal number balances", qbo.status === 200 && qp.header && qp.entries > 0 && qp.off.length === 0, `${qbo.status}; ${qp.entries} journals, ${qp.lines} lines, ${qp.off.length} off`);
    const full = await reader.bytes(`/api/org/ledger/journal?${q}&year=${year}&full=1`);
    A.check("A64", "The full journal file carries the closing entry the QuickBooks file leaves out", full.status === 200 && /\bL34\b/.test(full.data.toString("utf8")) && !/\bL34\b/.test(qbo.data.toString("utf8")), `${full.status}`);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }

  // The books check, and a rebuild that changes nothing.
  const books = spawnSync("pnpm", ["-s", "check:books", "--org", SLUG!], { env: { ...process.env, FUND_LEDGER: "1" }, encoding: "utf8" });
  const ledgerRules = books.stdout.split("\n").filter((l) => /R-L\d+\./.test(l));
  const redRules = ledgerRules.filter((l) => /✗/.test(l));
  const wanted = Array.from({ length: 10 }, (_, i) => `R-L${i + 1}.`);
  A.check("A65", "pnpm check:books stays green, R-L1 to R-L10", wanted.every((w) => ledgerRules.some((l) => l.includes(w) && l.includes("✓"))) && redRules.length === 0, `${ledgerRules.filter((l) => l.includes("✓")).length} green${redRules.length ? `, red: ${redRules.map((l) => l.trim().slice(0, 90)).join(" | ")}` : ""}; other rules: ${(books.stdout.match(/✗ [^\n]+/g) ?? []).length} red`);
  const rb2 = spawnSync("pnpm", ["-s", "dotenv", "--", "tsx", "scripts/ledger-rebuild.ts", "--org", SLUG!, "--dry-run"], { env: { ...process.env, FUND_LEDGER: "1" }, encoding: "utf8" });
  A.check("A66", "A rebuild after the close changes nothing", /0 to remove, 0 to write/.test(rb2.stdout), rb2.stdout.split("\n").find((l) => /derived/.test(l)) ?? rb2.stderr.slice(0, 160));

  // A paid bill dated in the closed year arrives (a source row). The app's own writer (the one every route calls after a write)
  // books it: it may not land in the closed year, so it lands in the open one as a correction, and the closed year does not change.
  const frozen = JSON.stringify(after.lines.filter((l) => l.date <= yearEnd).map((l) => [l.entry, l.fund, l.account, l.amount_cents]).sort());
  const late2 = await dx("/items/payment_expenses", { method: "POST", body: JSON.stringify({ organization: orgId, status: "paid", category: "other", title: `${NOTE}: bill that came after the close`, amount: 1, expense_date: `${year}-12-15`, paid_date: `${year}-12-15`, paid_without_approval: true, paid_reference: "YC-TEST", notes: "Written by pnpm test:year-close to try the lock." }) });
  const writer = createDirectus(DIRECTUS_URL!).with(staticToken(DIRECTUS_STATIC_TOKEN!)).with(rest());
  const posted = await postLedger(writer as never, orgId, { flag: "1" });
  const lateEntry = await read("ledger_entries", { filter: JSON.stringify({ organization: { _eq: orgId }, source_key: { _contains: String(late2.id) } }), fields: "id,source_key,entry_date,period,corrects_period" });
  const again = await readLines();
  const frozenAfter = JSON.stringify(again.lines.filter((l) => l.date <= yearEnd).map((l) => [l.entry, l.fund, l.account, l.amount_cents]).sort());
  A.check("A67", "A bill dated in the closed year is booked in the open year as a correction, and the closed year does not change", !!posted?.kept && lateEntry.length >= 1 && lateEntry.every((e) => String(e.entry_date).slice(0, 10) >= nextFirst) && frozen === frozenAfter, `${lateEntry.map((e) => `${String(e.entry_date).slice(0, 10)} corrects ${e.corrects_period ?? "?"}`).join("; ") || "no entry"}; ${posted?.written ?? 0} written`);
  const books2 = spawnSync("pnpm", ["-s", "check:books", "--org", SLUG!], { env: { ...process.env, FUND_LEDGER: "1" }, encoding: "utf8" });
  const red2 = books2.stdout.split("\n").filter((l) => /R-L\d+\./.test(l) && /✗/.test(l));
  A.check("A68", "pnpm check:books stays green after that correction", red2.length === 0 && /R-L10\./.test(books2.stdout), red2.map((l) => l.trim().slice(0, 100)).join(" | ") || "R-L1 to R-L10 green");
  const rb3 = spawnSync("pnpm", ["-s", "dotenv", "--", "tsx", "scripts/ledger-rebuild.ts", "--org", SLUG!, "--dry-run"], { env: { ...process.env, FUND_LEDGER: "1" }, encoding: "utf8" });
  notes.push(`Rebuild (dry) after the late bill: ${rb3.stdout.split("\n").filter((l) => /derived|refused/.test(l)).join(" / ").slice(0, 300)}`);

  // ── 6. Closed twice, and who may not ──
  const twice = await closer.call("POST", "/api/org/ledger/year/close", { orgId, date: yearEnd });
  A.check("A70", "A second close is refused, in plain words", twice.status === 409 && /already closed/.test(twice.message), `${twice.status}: ${twice.message}`);
  const adv = await who.adviser.call("POST", "/api/org/ledger/year/close", { orgId, date: yearEnd });
  A.check("A71", "A read-only adviser cannot close", adv.status === 403 || adv.status === 409, `${adv.status}: ${adv.message}`);
  const own = await who.owner.call("POST", "/api/org/ledger/year/close", { orgId, date: yearEnd });
  A.check("A72", "An owner cannot close", own.status >= 400 && own.status !== 500, `${own.status}: ${own.message}`);
  void pre;
}

main()
  .then(() => {
    say("\nAssertions");
    for (const l of A.lines()) say(`  ${l}`);
    for (const n of notes) say(`\nNote: ${n}`);
    say(`\n${A.list.length ? `${A.list.length - A.failed.length} of ${A.list.length} passed.` : "No assertions ran."}`);
    process.exit(DRY ? 0 : A.ok && A.list.length ? 0 : 1);
  })
  .catch((e) => {
    console.error("\n❌", e?.message ?? e);
    for (const l of A.lines()) console.error(`  ${l}`);
    process.exit(2);
  });
