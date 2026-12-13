/**
 * Seed a past year on the payments test community (package PB.9,
 * docs/spec-past-books.md §16, the driving case): an account kept from
 * statements, eleven monthly statements uploaded for 2026 (the books start
 * Dec 1, 2026), about two hundred rows, lump Zelle payments with no memo that
 * mix operating dues and a special assessment, and the past rates for both.
 *
 *   npx dotenv -e <.env> -- tsx scripts/seed-past-year.ts            # dry run: reads, writes nothing
 *   npx dotenv -e <.env> -- tsx scripts/seed-past-year.ts --apply    # writes
 *
 * Payments test only (`/payments-test`, `payments_test_mode`, not a demo):
 * refuses any other community. Safe to run again: the account is found by its
 * `external_id`, each month's statement by its `client_key`, the rates by
 * title, and a row that has lines is left as it is.
 *
 * What it labels (confirmed by the Treasurer): Unit 201's four quarterly
 * lumps and Unit 202's January to June payments, each split into dues
 * (Operating) and the assessment (Reserve, the fund with no account of its
 * own), and January to March's expenses. Left for a person: Unit 202 from
 * July (short after the dues change, and September missed), and April to
 * November's expenses. Also gives the manager the `bookkeeper` grant so the
 * bookkeeper's way in can be walked. Sends nothing.
 */
const DIRECTUS_URL = process.env.DIRECTUS_URL?.replace(/\/$/, "");
const TOKEN = process.env.DIRECTUS_STATIC_TOKEN;
const APPLY = process.argv.includes("--apply");
const SLUG = "payments-test";
const YEAR = 2026;
const MONTHS = Array.from({ length: 11 }, (_, i) => `${YEAR}-${String(i + 1).padStart(2, "0")}`);
/** Fixed, so a second run finds the same account. */
const ACCOUNT_KEY = "manual:5eed0pb9-0000-4000-8000-000000000001";
const OPENING_CENTS = 1_200_000;

if (!DIRECTUS_URL || !TOKEN) {
  console.error("❌ Missing DIRECTUS_URL / DIRECTUS_STATIC_TOKEN");
  process.exit(1);
}

async function api(path: string, method = "GET", body?: unknown): Promise<any> {
  if (!APPLY && method !== "GET") throw new Error(`Dry run: refused ${method} ${path}`);
  const res = await fetch(`${DIRECTUS_URL}${path}`, {
    method,
    headers: { "Content-Type": "application/json", Authorization: `Bearer ${TOKEN}` },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  });
  if (!res.ok) throw new Error(`${method} ${path.split("?")[0]}: HTTP ${res.status} ${(await res.text()).slice(0, 400)}`);
  const text = await res.text();
  return text ? JSON.parse(text).data : null;
}
const q = (o: unknown) => encodeURIComponent(JSON.stringify(o));
const read = (collection: string, filter: unknown, fields: string, limit = -1) => api(`/items/${collection}?filter=${q(filter)}&fields=${fields}&limit=${limit}`);
const changes: string[] = [];
async function write(what: string, collection: string, body: unknown, method = "POST", id?: string): Promise<any> {
  changes.push(what);
  console.log(`  ${APPLY ? "✎" : "(dry)"} ${what}`);
  if (!APPLY) return Array.isArray(body) ? body.map((_, i) => ({ id: `DRY-${i}` })) : { id: "DRY" };
  return api(`/items/${collection}${id ? `/${id}` : ""}`, method, body);
}

// ── The year, made up the same every run ────────────────────────────────────

interface Row {
  date: string;
  cents: number;
  name: string;
  /** How the seed labels it; none leaves it for a person. */
  label?: Array<{ cents: number; kind: string; unit?: "201" | "202"; fund?: "op" | "res"; category?: string; months?: Array<{ month: string; cents: number }> }>;
}

let seed = 9;
const rand = () => ((seed = (seed * 16807) % 2147483647) / 2147483647);
const pick = <T>(xs: readonly T[]) => xs[Math.floor(rand() * xs.length)]!;
const day = (month: string, d: number) => `${month}-${String(d).padStart(2, "0")}`;
const dues = (month: string) => (month >= `${YEAR}-07` ? 25_000 : 20_000);
const ASSESSMENT = 10_000;

/** One owner payment split by fund, months by the rule (oldest first). */
function ownerLines(unit: "201" | "202", months: string[]) {
  return [
    { cents: months.reduce((s, m) => s + dues(m), 0), kind: "owner_payment", unit, fund: "op" as const, category: "dues", months: months.map((m) => ({ month: m, cents: dues(m) })) },
    { cents: months.length * ASSESSMENT, kind: "owner_payment", unit, fund: "res" as const, category: "assessment", months: months.map((m) => ({ month: m, cents: ASSESSMENT })) },
  ];
}

function yearRows(): Row[] {
  const rows: Row[] = [];
  const total = (ms: string[]) => ms.reduce((s, m) => s + dues(m) + ASSESSMENT, 0);
  // Unit 201: a lump each quarter, no memo.
  for (const [d, ms] of [["2026-01-03", MONTHS.slice(0, 3)], ["2026-04-02", MONTHS.slice(3, 6)], ["2026-07-06", MONTHS.slice(6, 9)], ["2026-10-05", MONTHS.slice(9, 11)]] as const) {
    rows.push({ date: d, cents: total([...ms]), name: "ZELLE FROM OLIVE OWNER", label: ownerLines("201", [...ms]) });
  }
  // Unit 202: $300 a month by a nickname; kept paying $300 after July's dues change, and missed September.
  for (const m of MONTHS) {
    if (m === "2026-09") continue;
    const labelled = m < "2026-07";
    rows.push({ date: day(m, 10), cents: 30_000, name: m.endsWith("1") ? "ZELLE FROM COOWNER HOLDINGS LLC" : "ZELLE FROM C COOWNER", label: labelled ? ownerLines("202", [m]) : undefined });
  }
  const vendors = ["HOME DEPOT #4410", "ACE HARDWARE 0921", "AMAZON MKTPLACE", "STAPLES 0112", "LOWES #2231", "SHERWIN WILLIAMS", "USPS PO 3381", "CINTAS CORP"];
  for (const m of MONTHS) {
    const labelled = m <= "2026-03";
    const exp = (cents: number, category: string) => (labelled ? [{ cents, kind: "expense", fund: "op" as const, category }] : undefined);
    if (m === "2026-01") rows.push({ date: day(m, 8), cents: -240_000, name: "STATE FARM PREMIUM", label: exp(-240_000, "insurance") });
    if (m >= "2026-04" && m <= "2026-10") rows.push({ date: day(m, 15), cents: -45_000, name: "GREENLEAF LAWN CARE" });
    const electric = -(9_000 + Math.round(rand() * 6_000));
    rows.push({ date: day(m, 18), cents: electric, name: "CON ED OF NY AUTOPAY", label: exp(electric, "utilities") });
    const water = -(6_000 + Math.round(rand() * 3_000));
    rows.push({ date: day(m, 21), cents: water, name: "NYC WATER BOARD", label: exp(water, "utilities") });
    rows.push({ date: day(m, 28), cents: -1_200, name: "MONTHLY SERVICE FEE", label: labelled ? [{ cents: -1_200, kind: "bank_fee", fund: "op", category: "bank_fees" }] : undefined });
    const interest = 90 + Math.round(rand() * 60);
    rows.push({ date: day(m, 28), cents: interest, name: "INTEREST PAYMENT", label: labelled ? [{ cents: interest, kind: "bank_interest", fund: "op", category: "bank_interest" }] : undefined });
    // Small purchases to bring the year near two hundred rows.
    for (let i = 0; i < 12; i++) {
      const cents = -(1_500 + Math.round(rand() * 4_500));
      rows.push({ date: day(m, 1 + Math.floor(rand() * 27)), cents, name: pick(vendors), label: exp(cents, "maintenance") });
    }
  }
  return rows.sort((a, b) => a.date.localeCompare(b.date) || b.cents - a.cents);
}

// ── Run ─────────────────────────────────────────────────────────────────────

async function main() {
  console.log(`🚀 seed-past-year${APPLY ? "" : " (dry run: nothing is written; --apply to write)"}`);
  console.log(`📡 ${DIRECTUS_URL}`);
  const org = (await read("hoa_organizations", { slug: { _eq: SLUG } }, "id,name,slug,is_demo,payments_test_mode,books_start_date,fiscal_year_start_month", 1))[0];
  if (!org) throw new Error(`No community /${SLUG}.`);
  if (org.is_demo || org.payments_test_mode !== true) throw new Error(`/${SLUG} is not the payments test community: refusing.`);
  if (org.books_start_date !== `${YEAR}-12-01` || Number(org.fiscal_year_start_month ?? 1) !== 1) {
    throw new Error(`Expected books to start ${YEAR}-12-01 with a January fiscal year; found ${org.books_start_date}, month ${org.fiscal_year_start_month}.`);
  }
  const orgId = String(org.id);
  const byOrg = { organization: { _eq: orgId } };
  console.log(`  ${org.name} (${orgId}), books start ${org.books_start_date}`);

  const funds = await read("finance_funds", byOrg, "id,name,kind,status");
  const op = funds.find((f: any) => f.kind === "operating");
  const res = funds.find((f: any) => f.kind === "reserve");
  if (!op || !res) throw new Error("Expected an Operating and a Reserve fund.");
  const fundOf = { op: String(op.id), res: String(res.id) };
  const units = await read("hoa_units", byOrg, "id,unit_number");
  const unitOf = (n: string) => {
    const u = units.find((x: any) => x.unit_number === n);
    if (!u) throw new Error(`No unit ${n}.`);
    return String(u.id);
  };
  const members = await read("hoa_members", byOrg, "id,email,user,manager_permissions");
  const treasurer = members.find((m: any) => m.email === "test-treasurer@payments-test.example.com");
  const manager = members.find((m: any) => m.email === "test-manager@payments-test.example.com");
  if (!treasurer?.user) throw new Error("No treasurer sign-in: run scripts/seed-test-community.ts first.");
  const confirmer = String(treasurer.user);

  // 1. The account kept from statements.
  let account = (await read("bank_accounts", { ...byOrg, external_id: { _eq: ACCOUNT_KEY } }, "id,name,mask,status", 1))[0];
  if (account) console.log(`  account ${account.name} ••${account.mask} exists`);
  else {
    account = await write("account Old checking ••4321 (statements only, Operating)", "bank_accounts", {
      organization: orgId, connection: null, external_id: ACCOUNT_KEY, name: "Old checking", mask: "4321", fund: fundOf.op,
      owner_visible: false, receives_payments: false, status: "statements",
    });
  }
  const accountId = String(account.id);

  // 2. The worksheet year.
  let year = (await read("past_years", { ...byOrg, year: { _eq: YEAR } }, "id,year,state,source,opening_funds", 1))[0];
  if (year) console.log(`  past year ${YEAR} exists (${year.source}, ${year.state})`);
  else {
    year = await write(`past year ${YEAR} (statements), first-day funds typed: Operating $9,000.00, Reserve $3,000.00`, "past_years", {
      organization: orgId, year: YEAR, scope_key: `${orgId}:${YEAR}`, source: "statements", state: "working",
      opening_funds: { [fundOf.op]: 900_000, [fundOf.res]: 300_000 },
    });
  }
  const yearId = String(year.id);

  // 3. The past rates: dues $200 (Operating), $250 from July; the assessment $100 (Reserve).
  const rates = await read("past_rates", byOrg, "id,title,stream,from_month");
  const RATES = [
    { title: "Dues", stream: "dues", from_month: `${YEAR}-01`, amount: 200, fund_lines: [{ fundId: fundOf.op, cents: 20_000 }] },
    { title: "Dues (raised in July)", stream: "dues", from_month: `${YEAR}-07`, amount: 250, fund_lines: [{ fundId: fundOf.op, cents: 25_000 }] },
    { title: "40-year special assessment", stream: "assessment", from_month: `${YEAR}-01`, amount: 100, fund_lines: [{ fundId: fundOf.res, cents: ASSESSMENT }] },
  ];
  for (const r of RATES) {
    if (rates.some((x: any) => x.title === r.title && x.stream === r.stream)) console.log(`  rate ${r.title} exists`);
    else await write(`rate ${r.title}: $${r.amount}.00 a month from ${r.from_month}`, "past_rates", { organization: orgId, scope: "all", units: [], method: "equal", frequency: "monthly", basis: "record", ...r });
  }

  // 4. Eleven statements and their rows; lines on the rows the seed labels.
  const all = yearRows();
  const imports = accountId === "DRY" ? [] : await read("bank_statement_imports", { ...byOrg, account: { _eq: accountId } }, "id,client_key,state,period_start");
  let balance = OPENING_CENTS;
  let rowCount = 0;
  let lineCount = 0;
  for (const m of MONTHS) {
    const rows = all.filter((r) => r.date.startsWith(m));
    const opening = balance;
    const withBalance = rows.map((r) => ({ ...r, balance: (balance += r.cents) }));
    const clientKey = `${orgId}:seed-pb9-${m}`;
    const last = new Date(Date.UTC(YEAR, Number(m.slice(5)), 0)).toISOString().slice(0, 10);
    let imp = imports.find((i: any) => i.client_key === clientKey);
    if (imp) {
      console.log(`  statement ${m} exists (${imp.state})`);
    } else {
      imp = await write(`statement ${m}: ${rows.length} rows, $${(opening / 100).toFixed(2)} → $${(balance / 100).toFixed(2)}`, "bank_statement_imports", {
        organization: orgId, account: accountId, state: "imported", client_key: clientKey, format: "csv", period_start: `${m}-01`, period_end: last,
        opening_balance: opening / 100, closing_balance: balance / 100, already_here: 0, adds_up: true, gap: 0, row_count: rows.length,
        column_map: { date: "Date", description: "Description", amount: "Amount", balance: "Balance" },
      });
    }
    const importId = String(imp.id);
    const stored = !importId.startsWith("DRY") ? await read("bank_transactions", { ...byOrg, statement_import: { _eq: importId } }, "id,external_id") : [];
    const missing = withBalance.map((r, n) => ({ r, externalId: `upload:${importId}:${n + 1}` })).filter((x) => !stored.some((s: any) => s.external_id === x.externalId));
    if (missing.length) {
      await write(`${missing.length} rows for ${m}`, "bank_transactions", missing.map(({ r, externalId }) => ({
        organization: orgId, account: accountId, source: "upload", statement_import: importId, external_id: externalId, date: r.date,
        amount: r.cents / 100, name: r.name, merchant: null, category_hint: null, running_balance: r.balance / 100, pending: false, match_kind: "none",
      })));
    }
    rowCount += rows.length;
    // A bulk create does not answer in the order sent: read the rows back by their external id.
    const now = APPLY && !importId.startsWith("DRY") && missing.length ? await read("bank_transactions", { ...byOrg, statement_import: { _eq: importId } }, "id,external_id") : stored;
    const ids = new Map<string, string>(now.map((s: any) => [String(s.external_id), String(s.id)] as const));
    const rowIds = [...ids.values()].filter((id) => !id.startsWith("DRY"));
    const haveLines = rowIds.length ? new Set((await read("bank_row_lines", { ...byOrg, row: { _in: rowIds } }, "row")).map((l: any) => String(l.row))) : new Set<string>();
    const lines: any[] = [];
    withBalance.forEach((r, n) => {
      const id = ids.get(`upload:${importId}:${n + 1}`);
      if (!r.label || !id || haveLines.has(id)) return;
      r.label.forEach((l, position) =>
        lines.push({
          organization: orgId, row: id, past_year: yearId, position, amount: l.cents / 100, kind: l.kind,
          unit: l.unit ? unitOf(l.unit) : null, fund: l.fund ? fundOf[l.fund] : null, category: l.category ?? null,
          for_months: l.months ?? null, months_by: l.months ? "rule" : null, confirmed_by: confirmer, confirmed_at: new Date().toISOString(),
        }));
    });
    if (lines.length) {
      lineCount += lines.length;
      await write(`${lines.length} confirmed lines for ${m}`, "bank_row_lines", lines);
    }
  }
  console.log(`  ${rowCount} rows in the year; ${lineCount} new lines`);

  // 5. The bookkeeper grant, for the bookkeeper's walk.
  if (manager && manager.manager_permissions?.bookkeeper !== true) {
    await write("manager: the bookkeeper grant", "hoa_members", { manager_permissions: { ...(manager.manager_permissions ?? {}), bookkeeper: true } }, "PATCH", String(manager.id));
  }

  console.log(`\n✅ Done: ${changes.length} change(s)${APPLY ? " made" : " would be made"}.`);
}

main().catch((e) => {
  console.error("❌", e instanceof Error ? e.message : e);
  process.exit(1);
});
