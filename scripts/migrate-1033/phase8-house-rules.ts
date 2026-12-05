/**
 * 1033 Lenox migration, phase 8: house rules
 * (logs/1033-house-rules-proposal.md).
 *
 * The 11 legacy `rules` → `hoa_governance`, shown on the Rules page. A rule is
 * matched on org + title, so a re-run creates nothing; a matched row is never
 * overwritten (scripts/lib/migrate-1033.ts). Drafts stay `draft`, published
 * stay `published`. Category `rule`, except Rentals (an application process):
 * `policy`.
 *
 * Content keeps its wording (the laundry door code in rule 8 included). Only
 * the legacy editor's classes, the spans left bare by dropping them, and empty
 * paragraphs are stripped.
 *
 * Rule 3 shows the parking map from the legacy server: the file is copied into
 * the org's Images folder under its legacy id and both links point at the app's
 * signed-in asset route, as page images do. Any other legacy-server link stops
 * the run.
 *
 * Rows written here are not embedded for the AI assistant (the app does that on
 * its own writes); `backfill:embeddings` covers them.
 *
 * Run with: pnpm exec dotenv -- tsx scripts/migrate-1033/phase8-house-rules.ts --dry
 *           pnpm exec dotenv -- tsx scripts/migrate-1033/phase8-house-rules.ts
 */
import {
  DRY,
  SOURCE_URL,
  TARGET_URL,
  appendLog,
  copyFile,
  createOrFill,
  getOrg,
  orgFolder,
  printTallies,
  readSource,
  readTarget,
  tallyLines,
} from "../lib/migrate-1033";

const PARKING_MAP = "81a4cf9a-88cc-4215-9d21-5a82e91ab276";
const PARKING_MAP_URL = `/api/directus/assets/${PARKING_MAP}`;

const TITLES: Record<string, string> = { "UNIT CAMERA SYSTEM": "Unit Camera System" };
const POLICIES = new Set(["rentals"]);

const norm = (v: unknown) => String(v ?? "").replace(/\s+/g, " ").trim().toLowerCase();

function cleanHtml(html: string): string {
  let out = html
    // Both forms of the map link: ?key=xlarge and .png?key=large-png.
    .replace(new RegExp(`https://admin\\.1033lenox\\.com/assets/${PARKING_MAP}[^"'\\s<]*`, "g"), PARKING_MAP_URL)
    .replace(/\s+class="(?:p|s|li|ul|ol)\d+"/g, "");
  // Unwrap spans that have no attribute left, innermost first.
  for (let before = ""; before !== out; ) {
    before = out;
    out = out.replace(/<span>((?:(?!<\/?span[\s>]).)*?)<\/span>/gs, "$1");
  }
  return out.replace(/<p[^>]*>(?:\s|&nbsp;|<br\s*\/?>)*<\/p>\n?/g, "").trim();
}

async function main() {
  console.log(`\n🏢 1033 Lenox phase 8 (house rules)${DRY ? "  (DRY RUN — no writes)" : ""}`);
  console.log(`   source: ${SOURCE_URL}\n   target: ${TARGET_URL}`);
  const org = await getOrg();
  console.log(`   org:    ${org.slug} (${org.id})`);

  const rules = (await readSource("rules", "id,title,description,status")).sort((a, b) => a.id - b.id);
  const existing = await readTarget("hoa_governance", { organization: { _eq: org.id } }, "id,organization,title,content,category,status,sort");
  const byTitle = new Map(existing.map((e) => [norm(e.title), e]));

  const rows = rules.map((r, i) => {
    const title = TITLES[String(r.title).trim()] ?? String(r.title).trim();
    if (r.status !== "published" && r.status !== "draft") throw new Error(`rule #${r.id}: unexpected status "${r.status}"`);
    const content = cleanHtml(r.description ?? "");
    if (content.includes("admin.1033lenox.com")) throw new Error(`rule #${r.id} "${title}" still links to the legacy server`);
    return { legacy: r.id as number, title, content, status: r.status as string, category: POLICIES.has(norm(title)) ? "policy" : "rule", sort: i + 1 };
  });

  // Before the rows, so no rule is ever shown with a missing image.
  if (rows.some((r) => r.content.includes(PARKING_MAP_URL))) {
    const file = await copyFile(PARKING_MAP, await orgFolder(org, "Images"), "parking map");
    if (!file) throw new Error("The parking map is missing on the legacy server.");
  }

  const notes: string[] = [];
  for (const { legacy, ...data } of rows) {
    const res = await createOrFill("hoa_governance", { organization: org.id, ...data }, "rules", {
      existing: byTitle.get(norm(data.title)) ?? null,
      createOnly: ["status", "category", "sort"],
    });
    notes.push(
      `rule #${legacy} "${data.title}" ${res.outcome}: ${data.category}, ${data.status}, ${data.content.length} chars` +
        (res.filledFields.length ? `, filled ${res.filledFields.join(", ")}` : "")
    );
  }
  if (process.argv.includes("--show")) for (const r of rows) console.log(`\n── ${r.title}\n${r.content}`);

  printTallies();
  console.log("");
  for (const n of notes) console.log(`   - ${n}`);

  if (!DRY) {
    const file = appendLog(
      "phase8",
      [`\n## Phase 8 run, ${new Date().toISOString()}`, "", "```", ...tallyLines(), "```", "", `Parking map: \`${PARKING_MAP_URL}\``, "", ...notes.map((n) => `- ${n}`), ""].join("\n")
    );
    console.log(`\n   log appended to ${file}`);
  }
  console.log(DRY ? "\n🔍 Dry run — nothing was written." : "\n✅ Phase 8 written.");
}

main().catch((e) => {
  console.error("\n❌ Error:", e?.message ?? e);
  process.exit(1);
});
