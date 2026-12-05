/**
 * 1033 Lenox migration, phase 1b: repair the unit ↔ member links.
 *
 * The August import (scripts/migrate-1033.ts) read each legacy unit's `people`
 * field as person ids. It is an M2M alias, so it returns `units_people`
 * junction ids, and 71 of the 79 links it wrote joined a member to the wrong
 * unit. This rebuilds the links from the junction table itself.
 *
 * Approved as an exception to create-or-fill (2026-12-05), and kept narrow:
 *   delete  a target link that legacy does not have, ONLY when the August
 *           import wrote it (created 2026-08-22) and nobody has updated it
 *           since, and its member is one the legacy roster maps to. Any other
 *           link (a native member's, or one edited in the app) is kept and listed.
 *   create  a legacy link (both sides present) the target lacks.
 *           `is_primary_unit` is set on a person's first junction row.
 *   fill    a link both sides have gets only its empty fields (create-or-fill).
 * Nothing references hoa_member_units, so a delete orphans nothing.
 *
 * Run with: pnpm migrate:1033:unit-links -- --dry   (reports, writes nothing)
 *           pnpm migrate:1033:unit-links           (writes, appends logs/1033-migration-phase1.md)
 */
import {
  DRY,
  appendLog,
  createOrFill,
  getOrg,
  loadUnitMap,
  memberIndex,
  printTallies,
  readSource,
  readTarget,
  tallyLines,
  tgt,
} from "../lib/migrate-1033";

const AUGUST_IMPORT_DAY = "2026-08-22";

async function main() {
  console.log(`\n🏢 1033 Lenox unit links${DRY ? "  (DRY RUN — no writes)" : ""}`);
  const org = await getOrg();
  const unitMap = await loadUnitMap(org.id);
  const people = await readSource("people", "id,email,first_name,last_name");
  const members = await readTarget("hoa_members", { organization: { _eq: org.id } }, "id,email,first_name,last_name");
  const idx = memberIndex(members);
  const memberOf = new Map<number, string>();
  for (const p of people) {
    const m = idx.find(p);
    if (m) memberOf.set(p.id, m.id);
  }
  const legacyMembers = new Set(memberOf.values());

  const junction = (await readSource("units_people", "id,units_id,people_id,sort")).filter((j) => j.units_id && j.people_id);
  junction.sort((a, b) => (a.sort ?? a.id) - (b.sort ?? b.id) || a.id - b.id);
  const wanted = new Map<string, { member_id: string; unit_id: string; is_primary_unit: boolean }>();
  const seenPerson = new Set<string>();
  const unmapped: string[] = [];
  for (const j of junction) {
    const unit_id = unitMap.get(j.units_id);
    const member_id = memberOf.get(j.people_id);
    if (!unit_id || !member_id) {
      unmapped.push(`junction #${j.id} (unit ${j.units_id}, person ${j.people_id})`);
      continue;
    }
    const key = `${member_id}|${unit_id}`;
    if (wanted.has(key)) continue;
    wanted.set(key, { member_id, unit_id, is_primary_unit: !seenPerson.has(member_id) });
    seenPerson.add(member_id);
  }

  const links = await readTarget(
    "hoa_member_units",
    { unit_id: { organization: { _eq: org.id } } },
    "id,member_id,unit_id,is_primary_unit,date_created,date_updated"
  );
  const kept: string[] = [];
  const toDelete: string[] = [];
  const have = new Map<string, any>();
  for (const l of links) {
    const key = `${l.member_id}|${l.unit_id}`;
    if (wanted.has(key)) {
      have.set(key, l);
      continue;
    }
    const importWritten = String(l.date_created ?? "").startsWith(AUGUST_IMPORT_DAY) && !l.date_updated;
    if (importWritten && legacyMembers.has(l.member_id)) toDelete.push(l.id);
    else kept.push(`${l.id} (member ${l.member_id}, unit ${l.unit_id}, created ${String(l.date_created).slice(0, 10)}, updated ${l.date_updated ?? "never"})`);
  }

  // Creates and fills first, deletes last: a member is never left with no link mid-run.
  for (const [key, data] of wanted) await createOrFill("hoa_member_units", data, "unit links", { existing: have.get(key) ?? null });
  if (toDelete.length && !DRY) await tgt(`/items/hoa_member_units`, { method: "DELETE", body: JSON.stringify(toDelete) });
  const lines = [
    `legacy links ${wanted.size} (unmapped junction rows: ${unmapped.length})`,
    `target links before ${links.length}: ${have.size} right, ${toDelete.length} wrong and import-written → ${DRY ? "would be " : ""}deleted, ${kept.length} kept`,
    ...kept.map((k) => `kept: ${k}`),
    ...unmapped.map((u) => `unmapped: ${u}`),
  ];
  printTallies();
  for (const l of lines) console.log(`   ${l}`);

  if (!DRY) {
    const after = await readTarget("hoa_member_units", { unit_id: { organization: { _eq: org.id } } }, "id");
    lines.push(`target links after ${after.length}`);
    console.log(`   target links after ${after.length}`);
    const file = appendLog(
      "phase1",
      [`\n## Unit-link repair, ${new Date().toISOString()}`, "", "```", ...tallyLines(), "```", "", ...lines.map((l) => `- ${l}`), ""].join("\n")
    );
    console.log(`\n   log appended to ${file}`);
  }
  console.log(DRY ? "\n🔍 Dry run — nothing was written." : "\n✅ Unit links repaired.");
}

main().catch((e) => {
  console.error("\n❌ Error:", e?.message ?? e);
  process.exit(1);
});
