/**
 * Rebuild one community's fund ledger from its money rows (docs/spec-fund-ledger.md §8, package L.2).
 *
 *   pnpm ledger:rebuild --org <slug> [--dry-run] [--from YYYY-MM] [--catch-up]
 *
 * Derives every entry with the current rules and makes the open months equal
 * it; a correction already booked on its edit day is kept there. Refuses (changes nothing) when a signed-off month would change, and
 * refuses 605 Lincoln and any community that keeps no ledger. Running it
 * twice gives the same ledger. Needs FUND_LEDGER=1, DIRECTUS_URL and
 * DIRECTUS_STATIC_TOKEN. `--from` and `--catch-up` are not built yet and are refused.
 */
import { createDirectus, rest, staticToken, createItem, deleteItems, readItems } from "@directus/sdk";
import { assertDraftsMaySave, derivedFrom, lockedPeriodsOf, readLedgerSources, readStored, saveDrafts, saveLandedBanks } from "../core/server/utils/ledger-writer";
import { planRebuild } from "../core/shared/ledger/books/derive";
import { ledgerScope } from "../core/shared/ledger/books/scope";
import { RULES_VERSION } from "../core/shared/ledger/rules";

const { DIRECTUS_URL, DIRECTUS_STATIC_TOKEN } = process.env;
const args = process.argv.slice(2);
const flag = (n: string) => args.includes(n);
const val = (n: string) => (args.includes(n) ? args[args.indexOf(n) + 1] : undefined);

async function main() {
  if (!DIRECTUS_URL || !DIRECTUS_STATIC_TOKEN) throw new Error("DIRECTUS_URL and DIRECTUS_STATIC_TOKEN are required.");
  if (process.env.FUND_LEDGER !== "1") throw new Error("FUND_LEDGER=1 is required.");
  if (flag("--catch-up") || val("--from")) throw new Error("--from and --catch-up are not built yet.");
  const slug = val("--org");
  if (!slug) throw new Error("--org <slug> is required.");
  const dry = flag("--dry-run");
  const client = createDirectus(DIRECTUS_URL).with(staticToken(DIRECTUS_STATIC_TOKEN)).with(rest());

  const found = (await client.request(readItems("hoa_organizations" as never, { fields: ["id", "slug"], filter: { slug: { _eq: slug } }, limit: 1 } as never))) as Array<{ id: string; slug: string }>;
  if (!found[0]) throw new Error(`No community "${slug}".`);
  const orgId = found[0].id;
  const src = await readLedgerSources(client, orgId);
  const scope = ledgerScope(src.org, "1");
  if (!scope.on) throw new Error(`${slug} keeps no fund ledger (${scope.why}).`);

  const startedAt = new Date().toISOString();
  const derived = derivedFrom(src, new Date(), process.env.NODE_ENV === "production");
  const stored = await readStored(client, orgId);
  const locked = lockedPeriodsOf(src.periods, src.years);
  const plan = planRebuild(derived.entries, stored, locked);

  console.log(`${slug}: ${derived.entries.length} derived, ${stored.length} stored, ${plan.remove.length} to remove, ${plan.write.length} to write.`);
  for (const g of derived.gaps) console.log(`  gap ${g.rule} ${g.source}: ${g.message}`);
  for (const [why, n] of Object.entries(derived.skipped)) console.log(`  not derived yet: ${why} × ${n}`);
  for (const r of plan.refused) console.log(`  refused: ${r.period} would change (${r.source_key})`);

  const log = (result: string, removed: number, written: number) =>
    dry
      ? Promise.resolve()
      : client.request(
          createItem("ledger_rebuilds" as never, {
            organization: orgId,
            started_at: startedAt,
            finished_at: new Date().toISOString(),
            rules_version: RULES_VERSION,
            dry_run: false,
            entries_removed: removed,
            entries_written: written,
            refused: plan.refused,
            result,
          } as never),
        );

  if (plan.refused.length) {
    await log("refused: a signed-off month would change", 0, 0);
    process.exitCode = 1;
    return;
  }
  // Refuse before removing anything: a write that would land in a signed-off month or a closed
  // year must not leave the open months emptied (spec-month-close §3.2, "refuses to touch a closed month").
  try {
    assertDraftsMaySave(plan.write, locked, src.years);
  } catch (e) {
    console.log(`  refused: ${(e as Error).message}`);
    await log("refused: an entry would be dated in a signed-off month", 0, 0);
    process.exitCode = 1;
    return;
  }
  if (!dry && plan.remove.length) {
    // Lines first, then entries.
    await client.request(deleteItems("ledger_lines" as never, { filter: { entry: { _in: plan.remove } } } as never));
    await client.request(deleteItems("ledger_entries" as never, plan.remove as never));
  }
  // A reversal it writes may undo an entry it kept (one in a signed-off month): link it by that entry's id.
  const removed = new Set(plan.remove);
  const storedIds = new Map(stored.filter((s) => !removed.has(s.id)).map((s) => [s.source_key, s.id]));
  if (!dry) await saveDrafts(client, orgId, plan.write, { made_by: "rebuild", locked, years: src.years, storedIds });
  if (!dry) await saveLandedBanks(client, derived.landedStore);
  await log(dry ? "dry run" : "rebuilt", plan.remove.length, plan.write.length);
  console.log(dry ? "Dry run: nothing written." : "Done.");
}

main().catch((e) => {
  console.error(e?.errors?.[0]?.message ?? e);
  process.exit(2);
});
