/**
 * 1033 Lenox finance, phase F2: funds and opening balances
 * (docs/plan-1033-finance-migration.md).
 *
 * - Adds the third fund, "40-Year Special Assessment" (kind special_assessment,
 *   purpose 40-year recertification, owner_visible like Reserve).
 * - Sets each fund's opening_balance + opening_balance_date from the latest bank
 *   statement (decision 1), only when given on the command line:
 *       --operating=12345.67 --reserve=... --special=... --date=2026-11-30
 *     (or a per-fund --operating-date= / --reserve-date= / --special-date=).
 *   Without an amount the fund's balance is left alone.
 *
 * Opening fields are written only while the fund still holds the seed's empty
 * state (balance 0 and no date); a set balance or date is never overwritten.
 * The org-level opening_balance fields are not touched: the app reads the fund
 * rows (reports, per-fund report, owner balances); the org fields only seeded
 * Operating once (docs/spec-funds.md, Q10).
 *
 * Run with: pnpm exec dotenv -- tsx scripts/migrate-1033/finance2-funds.ts --dry
 *           pnpm exec dotenv -- tsx scripts/migrate-1033/finance2-funds.ts [--operating=.. --reserve=.. --special=.. --date=..]
 */
import { DRY, ORG_ID, TARGET_URL, appendLog, createOrFill, getOrg, printTallies, readTarget, tally, tallyLines, tgt } from "../lib/migrate-1033";

const arg = (name: string) => process.argv.find((a) => a.startsWith(`--${name}=`))?.slice(name.length + 3) ?? "";
const SPECIAL = { name: "40-Year Special Assessment", kind: "special_assessment", purpose: "40-year recertification" };
const FIELDS = "id,organization,name,kind,status,owner_visible,purpose,sort,opening_balance,opening_balance_date";

const parse = (key: string): { amount: number; date: string } | null => {
  const raw = arg(key);
  if (!raw) return null;
  const amount = Number(raw.replace(/[$,]/g, ""));
  const date = arg(`${key}-date`) || arg("date");
  if (!Number.isFinite(amount) || !/^\d{4}-\d{2}-\d{2}$/.test(date)) throw new Error(`--${key} needs a number and a --date=YYYY-MM-DD (or --${key}-date).`);
  return { amount, date };
};

const lines: string[] = [];
const say = (s: string) => { console.log(`   ${s}`); lines.push(`- ${s}`); };

async function main() {
  console.log(`🚀 1033 finance F2: funds${DRY ? " (dry run)" : ""}  →  ${TARGET_URL}`);
  const org = await getOrg();
  const funds = await readTarget("finance_funds", { organization: { _eq: org.id } }, FIELDS);
  const byKind = (k: string) => funds.find((f) => f.kind === k);
  const operating = byKind("operating");
  const reserve = byKind("reserve");
  if (!operating || !reserve) throw new Error("Operating or Reserve fund is missing; run the funds seed first.");

  // Third fund: match on org + kind special_assessment, fill empty fields only.
  const special = byKind("special_assessment");
  const res = await createOrFill(
    "finance_funds",
    { organization: org.id, ...SPECIAL, status: "active", owner_visible: reserve.owner_visible ?? true, sort: 2, opening_balance: 0 },
    "funds",
    { existing: special ?? null, createOnly: [] },
  );
  say(`${SPECIAL.name}: ${res.outcome}${res.filledFields.length ? ` (${res.filledFields.join(", ")})` : ""} id ${res.id}`);

  // Opening balances.
  const targets: [string, any, { amount: number; date: string } | null][] = [
    ["Operating", operating, parse("operating")],
    ["Reserve", reserve, parse("reserve")],
    [SPECIAL.name, special ?? { id: res.id, opening_balance: "0.00", opening_balance_date: null }, parse("special")],
  ];
  for (const [name, row, want] of targets) {
    if (!want) { say(`${name}: no balance given, left empty (waiting on the November statement)`); continue; }
    const has = Number(row.opening_balance ?? 0) !== 0 || row.opening_balance_date;
    if (has) {
      const same = Number(row.opening_balance) === want.amount && String(row.opening_balance_date ?? "").slice(0, 10) === want.date;
      say(`${name}: already ${row.opening_balance} as of ${row.opening_balance_date ?? "no date"}${same ? "" : " (differs from the value given; not overwritten)"}`);
      tally("opening", "skipped");
      continue;
    }
    if (!DRY) await tgt(`/items/finance_funds/${row.id}`, { method: "PATCH", body: JSON.stringify({ opening_balance: want.amount, opening_balance_date: want.date }) });
    tally("opening", "filled");
    say(`${name}: opening_balance ${want.amount.toFixed(2)} as of ${want.date}${DRY ? " (would write)" : ""}`);
  }

  printTallies();
  const file = appendLog(
    "finance2",
    `\n## F2 funds ${new Date().toISOString()}${DRY ? " (dry run)" : ""}\n\nOrg ${ORG_ID}\n\n${lines.join("\n")}\n\n\`\`\`\n${tallyLines().join("\n")}\n\`\`\`\n`,
  );
  console.log(`   log: ${file}`);
}

main().catch((e) => { console.error(e); process.exit(1); });
