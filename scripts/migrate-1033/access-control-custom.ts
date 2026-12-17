/**
 * 1033 Lenox: put the access control comparison back as it was on the old
 * site. The page's written blocks (an approximation, with tables in place of
 * the cost calculator and chart) are replaced by the one custom section that
 * is the old page itself (core/shared/pages/custom.ts,
 * "1033-lenox/access-control-comparison").
 *
 * Updates `blocks` and `intro` of the existing page; title, status, visibility
 * and nav are never sent. The intro is cleared: the section has its own
 * heading. The body before the change is written to the migration log. The six
 * photos stay named by the page (the section lists them), and the four
 * proposal PDFs stay where they are, as documents the section links.
 *
 * Run with: pnpm exec dotenv -- tsx scripts/migrate-1033/access-control-custom.ts --dry
 *           pnpm exec dotenv -- tsx scripts/migrate-1033/access-control-custom.ts
 */
import { DRY, appendLog, getOrg, readTarget, tgt } from "../lib/migrate-1033";
import { checkPageBody, pageBlockFileIds } from "../../core/shared/pages/blocks";

const SLUG = "access-control";
const KEY = "1033-lenox/access-control-comparison";

async function main() {
  console.log(`\n📄 1033 Lenox access control, as it was${DRY ? "  (DRY RUN — no writes)" : ""}`);
  const org = await getOrg();
  const [row] = await readTarget("hoa_pages", { organization: { _eq: org.id }, slug: { _eq: SLUG } }, "id,slug,status,visibility,intro,blocks");
  if (!row) throw new Error(`${SLUG}: no such page`);

  const body = checkPageBody([{ id: `${SLUG}-custom`, type: "custom", enabled: true, key: KEY }], row.visibility);
  if (!body.ok) throw new Error(`${SLUG}: ${body.reason}`);
  if (body.blocks.length !== 1) throw new Error(`${SLUG}: the custom section was dropped`);

  // Every photo the page named before must still be named, or the files rule stops serving it.
  const has = new Set(pageBlockFileIds(body.blocks));
  const gone = pageBlockFileIds(row.blocks ?? []).filter((id) => !has.has(id));
  if (gone.length) throw new Error(`${SLUG}: images no longer named: ${gone.join(", ")}`);

  const patch: Record<string, unknown> = {};
  if (JSON.stringify(row.blocks) !== JSON.stringify(body.blocks)) patch.blocks = body.blocks;
  if (row.intro) patch.intro = null;
  const changed = Object.keys(patch);
  console.log(`- ${SLUG} (${row.status}, ${row.visibility}): ${changed.length ? `${DRY ? "would update" : "updated"} ${changed.join(", ")}` : "unchanged"}`);
  if (DRY || !changed.length) return;

  appendLog(
    "access-control-custom",
    `\n## ${new Date().toISOString()}\n- ${SLUG}: updated ${changed.join(", ")}\n\n### Before\n\`\`\`json\n${JSON.stringify({ intro: row.intro, blocks: row.blocks })}\n\`\`\``,
  );
  await tgt(`/items/hoa_pages/${row.id}`, { method: "PATCH", body: JSON.stringify(patch) });
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
