/**
 * 1033 Lenox's access control page: its ordinary blocks, with the one thing
 * they could not hold put back as a custom section (core/shared/pages/custom.ts,
 * "1033-lenox/access-control-costs"): the cost calculator and chart from the
 * old site, in place of the static "Cost Breakdown" table and the three
 * per-system cost sections that approximated it.
 *
 * The body is the one the page rework wrote (kept in
 * logs/1033-migration-access-control-custom.md when an earlier run of this
 * script replaced it), so every other section stays an admin's to edit.
 * Updates `blocks` and `intro` only; title, status, visibility and nav are
 * never sent. Running it again changes nothing.
 *
 * Run with: pnpm exec dotenv -- tsx scripts/migrate-1033/access-control-custom.ts --dry
 *           pnpm exec dotenv -- tsx scripts/migrate-1033/access-control-custom.ts
 */
import { readFileSync } from "node:fs";
import { DRY, appendLog, getOrg, readTarget, tgt } from "../lib/migrate-1033";
import { checkPageBody, pageBlockFileIds } from "../../core/shared/pages/blocks";

const SLUG = "access-control";
const KEY = "1033-lenox/access-control-costs";
const LOG = "logs/1033-migration-access-control-custom.md";
/** The static table the calculator replaces, and the three cost sections it covers. */
const REPLACED = "access-control-r4";
const COVERED = ["access-control-r5", "access-control-r6", "access-control-r7"];

/** The page as the rework left it: the first "Before" this script logged. */
function reworkedBody(): { intro: string | null; blocks: Array<Record<string, any>> } {
  const json = /```json\n(.*?)\n```/s.exec(readFileSync(LOG, "utf8"))?.[1];
  if (!json) throw new Error(`${LOG}: no body to restore`);
  return JSON.parse(json);
}

async function main() {
  console.log(`\n📄 1033 Lenox access control: blocks, with the cost calculator${DRY ? "  (DRY RUN — no writes)" : ""}`);
  const org = await getOrg();
  const [row] = await readTarget("hoa_pages", { organization: { _eq: org.id }, slug: { _eq: SLUG } }, "id,slug,status,visibility,intro,blocks");
  if (!row) throw new Error(`${SLUG}: no such page`);

  const before = reworkedBody();
  if (!before.blocks.some((b) => b.id === REPLACED)) throw new Error(`${SLUG}: the logged body has no ${REPLACED}`);
  const raw = before.blocks
    .filter((b) => !COVERED.includes(b.id))
    .map((b) => (b.id === REPLACED ? { id: `${SLUG}-costs`, type: "custom", enabled: true, key: KEY } : b));

  const body = checkPageBody(raw, row.visibility);
  if (!body.ok) throw new Error(`${SLUG}: ${body.reason}`);
  if (body.blocks.length !== raw.length) throw new Error(`${SLUG}: the normalizer dropped ${raw.length - body.blocks.length} block(s)`);

  // Every photo the reworked page named must still be named, or the files rule stops serving it.
  const has = new Set(pageBlockFileIds(body.blocks));
  const gone = pageBlockFileIds(before.blocks as any).filter((id) => !has.has(id));
  if (gone.length) throw new Error(`${SLUG}: images no longer named: ${gone.join(", ")}`);

  const patch: Record<string, unknown> = {};
  if (JSON.stringify(row.blocks) !== JSON.stringify(body.blocks)) patch.blocks = body.blocks;
  if ((row.intro ?? null) !== (before.intro ?? null)) patch.intro = before.intro ?? null;
  const changed = Object.keys(patch);
  console.log(`- ${SLUG} (${row.status}, ${row.visibility}): ${changed.length ? `${DRY ? "would update" : "updated"} ${changed.join(", ")}` : "unchanged"}`);
  console.log(`  ${body.blocks.map((b) => b.type).join(", ")}`);
  if (DRY || !changed.length) return;

  appendLog(LOG.replace(/^logs\/1033-migration-|\.md$/g, ""), `\n## ${new Date().toISOString()}\n- ${SLUG}: updated ${changed.join(", ")} (blocks restored, cost calculator in place of ${REPLACED} and ${COVERED.join(", ")})\n\n### Replaced\n\`\`\`json\n${JSON.stringify({ intro: row.intro, blocks: row.blocks })}\n\`\`\``);
  await tgt(`/items/hoa_pages/${row.id}`, { method: "PATCH", body: JSON.stringify(patch) });
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
