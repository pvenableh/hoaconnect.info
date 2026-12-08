/**
 * 1033 Lenox migration, phase 1: foundation and drift
 * (docs/plan-1033-legacy-migration.md › Phases › 1).
 *
 * Brings units, members, vehicles and pets up to date with the legacy 1033
 * instance on create-or-fill terms (scripts/lib/migrate-1033.ts): a row that is
 * already in HOA Connect keeps every value it has and only gains fields that
 * are empty there. Copies the vehicle and pet photos into the org's
 * Images folder, keeping their legacy UUIDs, and sets `image` where it is empty.
 *
 *   units      matched on unit number.
 *   members    matched on email, else first + last name (spacing and case
 *              ignored). A new person lands `inactive` (the status the earlier
 *              roster has in HOA Connect) or `archived` when archived at
 *              source; status is never changed on a matched member.
 *              Vendor contacts and the test row are skipped.
 *   unit links READ-ONLY here. The August import read `units.people`, an M2M
 *              alias that returns `units_people` junction ids, as person ids,
 *              so 71 of its 79 links pointed at the wrong person. This phase
 *              reports the gap against the junction table and writes nothing;
 *              phase1-unit-links.ts (`pnpm migrate:1033:unit-links`) repairs it.
 *   vehicles   matched on licence plate (spacing and case ignored), else unit +
 *              make + model. New vehicles' parking spots go to
 *              SPOTS_FILE for `pnpm migrate:parking-spots`.
 *   pets       matched on unit + breed, else unit + name.
 *
 * Vehicle `color` (cleaned by COLORS; an unknown value stops the run) and unit
 * `mailbox` fill the same way. Until their fields exist (scripts/add-vehicle-color.ts,
 * add-unit-mailbox.ts) a dry run counts them as empty and a real run stops.
 *
 * Run with: pnpm migrate:1033:phase1 -- --dry   (reports, writes nothing)
 *           pnpm migrate:1033:phase1           (writes, appends logs/1033-migration-phase1.md)
 */
import { mkdirSync, writeFileSync } from "node:fs";
import { dirname } from "node:path";
import { csvField } from "../../core/shared/spaces/migration";
import {
  DRY,
  ORG_SLUG,
  SOURCE_URL,
  TARGET_URL,
  appendLog,
  clean,
  copyFile,
  createOrFill,
  getOrg,
  memberIndex,
  memberStatusCounts,
  orgFolder,
  parseAddress,
  printTallies,
  readSource,
  readTarget,
  tally,
  tallyLines,
  tgt,
  type TargetOrg,
} from "../lib/migrate-1033";

const SPOTS_FILE = "logs/1033-parking-spots-phase1.csv";

const norm = (v: unknown) => String(v ?? "").replace(/\s+/g, " ").trim().toLowerCase();
const plateKey = (v: unknown) => String(v ?? "").replace(/[\s-]+/g, "").toUpperCase();

/** Vehicles never brought back. #15 is PCCM56, deleted by Peter on 2026-12-05. */
const SKIP_VEHICLES = new Set([15]);

/** Legacy colour, trimmed (non-breaking spaces too) → the stored one. */
const COLORS = new Map<string, string>(
  Object.entries({
    Black: ["Black", "BLACK", "BLK"],
    White: ["White", "WHITE", "white", "WHIT"],
    Silver: ["Silver", "SILVER", "silver"],
    Blue: ["Blue", "BLUE", "blue"],
    Gray: ["Gray", "gray", "Grey"],
    "Dark Gray": ["DARK GRAY"],
    Beige: ["BEIGE"],
    Red: ["Red"],
    Dark: ["dark"],
    "Red/Black": ["Red/Black"],
    "Black/Red/White": ["Black/Red/White"],
    "Yellow and Black": ["Yellow and Black"],
  }).flatMap(([cleaned, raw]) => raw.map((r) => [r, cleaned] as [string, string]))
);

function cleanColor(raw: unknown): string | null {
  const value = String(raw ?? "").trim();
  if (!value) return null;
  const cleaned = COLORS.get(value);
  if (!cleaned) throw new Error(`Unknown vehicle colour ${JSON.stringify(raw)}; add it to COLORS.`);
  return cleaned;
}

/** Colour and mailbox lines for the log: what was written and what was not. */
const fills: string[] = [];

/** readTarget plus one field that may not exist yet: a dry run then reads it as empty. */
async function readWith(collection: string, org: TargetOrg, fields: string, extra: string): Promise<any[]> {
  const known: { field: string }[] = (await tgt(`/fields/${collection}`))?.data ?? [];
  const has = known.some((f) => f.field === extra);
  if (!has && !DRY) throw new Error(`${collection}.${extra} does not exist; apply its add-*.ts script first.`);
  const rows = await readTarget(collection, { organization: { _eq: org.id } }, has ? `${fields},${extra}` : fields);
  return has ? rows : rows.map((r) => ({ ...r, [extra]: null }));
}

// ── Units ───────────────────────────────────────────────────────────────────
/** legacy unit id → target unit id */
async function migrateUnits(org: TargetOrg): Promise<Map<number, string>> {
  const rows = await readSource("units", "id,number,occupant,mailbox");
  const existing = await readWith("hoa_units", org, "id,unit_number,status,occupancy,organization", "mailbox");
  const byNumber = new Map(existing.map((u) => [String(u.unit_number).trim(), u]));
  const map = new Map<number, string>();
  for (const u of rows) {
    const number = clean(u.number);
    if (!number) {
      tally("units", "skipped");
      continue;
    }
    const occ = (u.occupant || "").toLowerCase();
    const mailbox = clean(u.mailbox) === null ? null : String(clean(u.mailbox));
    const res = await createOrFill(
      "hoa_units",
      {
        organization: org.id,
        unit_number: number,
        status: "active",
        occupancy: occ === "owner" ? "owner" : occ === "tenant" ? "tenant" : null,
        mailbox,
      },
      "units",
      { existing: byNumber.get(number) ?? null }
    );
    map.set(u.id, res.id);
    if (res.outcome === "filled") created.push(`unit filled: ${number} ← ${res.filledFields.join(", ")}`);
    if (mailbox) {
      const written = res.outcome === "created" || res.filledFields.includes("mailbox");
      fills.push(`unit ${number}: mailbox "${mailbox}" ${written ? "written" : "not written (target has a value)"}`);
    }
  }
  return map;
}

// ── People → members ────────────────────────────────────────────────────────
function memberTypeFor(category: string | null): "owner" | "tenant" | null {
  const c = (category || "").toLowerCase();
  if (c === "owner") return "owner";
  if (c === "tenant" || c === "renter") return "tenant";
  return null;
}

const created: string[] = [];

/** legacy person id → target member id */
async function migrateMembers(org: TargetOrg): Promise<Map<number, string>> {
  const rows = await readSource("people", "id,first_name,last_name,email,phone,mailing_address,category,status");
  const existing = await readTarget(
    "hoa_members",
    { organization: { _eq: org.id } },
    "id,organization,first_name,last_name,email,phone,mailing_address,member_type,status"
  );
  const idx = memberIndex(existing);
  const map = new Map<number, string>();
  for (const p of rows) {
    const cat = (p.category || "").toLowerCase();
    if (cat === "vendor" || cat === "test user") {
      tally("members", "skipped");
      continue;
    }
    const email = clean(p.email)?.toLowerCase() ?? null;
    const first = clean(p.first_name);
    const last = clean(p.last_name);
    if (!first && !last && !email) {
      tally("members", "skipped");
      continue;
    }
    const data: Record<string, any> = {
      organization: org.id,
      first_name: first?.replace(/\s+/g, " ") ?? null,
      last_name: last?.replace(/\s+/g, " ") ?? null,
      email,
      phone: clean(p.phone),
      mailing_address: parseAddress(p.mailing_address),
      member_type: memberTypeFor(p.category),
      status: p.status === "archived" ? "archived" : "inactive",
    };
    const match = idx.find(p);
    // An address another member already holds is not copied onto a second one.
    if (match && !match.email && email && existing.some((m) => m.id !== match.id && norm(m.email) === email)) data.email = null;
    const res = await createOrFill("hoa_members", data, "members", { existing: match, createOnly: ["status"] });
    if (res.outcome === "created") created.push(`member: ${first ?? ""} ${last ?? ""} <${email ?? "no email"}> (${data.status}, legacy #${p.id})`);
    if (res.outcome === "filled") created.push(`member filled: ${first ?? ""} ${last ?? ""} ← ${res.filledFields.join(", ")}`);
    map.set(p.id, res.id);
  }
  return map;
}

// ── Unit links (report only) ────────────────────────────────────────────────
async function reportUnitLinks(org: TargetOrg, unitMap: Map<number, string>, memberMap: Map<number, string>): Promise<string[]> {
  const junction = await readSource("units_people", "id,units_id,people_id");
  const links = await readTarget("hoa_member_units", { unit_id: { organization: { _eq: org.id } } }, "id,member_id,unit_id");
  const have = new Set(links.map((l) => `${l.member_id}|${l.unit_id}`));
  const want = new Set<string>();
  let unmapped = 0;
  for (const j of junction) {
    if (!j.units_id || !j.people_id) continue;
    const u = unitMap.get(j.units_id);
    const m = memberMap.get(j.people_id);
    if (!u || !m) {
      unmapped++;
      continue;
    }
    want.add(`${m}|${u}`);
  }
  const right = [...want].filter((k) => have.has(k)).length;
  const lines = [
    `legacy junction rows ${junction.length} (${junction.filter((j) => !j.units_id || !j.people_id).length} with a null side), usable ${want.size}, unmapped ${unmapped}`,
    `target links ${links.length}: ${right} match legacy, ${links.length - right} do not`,
    `missing from target ${want.size - right}; not written here; see pnpm migrate:1033:unit-links`,
  ];
  tally("unit links", "skipped", want.size);
  return lines;
}

// ── Vehicles ────────────────────────────────────────────────────────────────
async function migrateVehicles(org: TargetOrg, unitMap: Map<number, string>, imagesFolder: string) {
  const rows = await readSource("vehicles", "id,make,model,year,color,license_plate,parking_spot,unit_id,status,image");
  const existing = await readWith("hoa_vehicles", org, "id,organization,make,model,year,license_plate,unit_id,status,image", "color");
  // Each target row is claimed by one legacy row at most: legacy has two cars
  // under one plate (89AKBV, a Tesla and a Jeep in unit 205), and the second
  // must not fold into the first. Same plate and make wins over same plate.
  const claimed = new Set<string>();
  const pick = (test: (e: any) => boolean) => existing.find((e) => !claimed.has(e.id) && test(e)) ?? null;
  const spots: [string, string][] = [];
  for (const v of [...rows].sort((a, b) => a.id - b.id)) {
    const color = cleanColor(v.color);
    const unfilled = (why: string) => color && fills.push(`vehicle legacy #${v.id}: color ${JSON.stringify(v.color)} → ${color} not written (${why})`);
    if (SKIP_VEHICLES.has(v.id)) {
      tally("vehicles", "skipped");
      unfilled("on SKIP_VEHICLES");
      continue;
    }
    const plate = clean(v.license_plate);
    const unitId = v.unit_id ? (unitMap.get(v.unit_id) ?? null) : null;
    if (!plate && !unitId) {
      // Ten legacy drafts carry nothing at all: no plate, unit, make or model.
      tally("vehicles", "skipped");
      unfilled("empty draft");
      continue;
    }
    const pk = plate ? plateKey(plate) : null;
    const match =
      (pk ? pick((e) => plateKey(e.license_plate) === pk && norm(e.make) === norm(v.make)) : null) ??
      (pk ? pick((e) => plateKey(e.license_plate) === pk && !rows.some((o) => o.id !== v.id && plateKey(o.license_plate) === pk && norm(o.make) === norm(e.make))) : null) ??
      pick((e) => !e.license_plate && e.unit_id === unitId && norm(e.make) === norm(v.make) && norm(e.model) === norm(v.model));
    if (match) claimed.add(match.id);
    // Copy the photo only when the target row has none to keep.
    let image: string | null = null;
    if (v.image && !match?.image) image = await copyFile(v.image, imagesFolder, "vehicle photos");
    const res = await createOrFill(
      "hoa_vehicles",
      {
        organization: org.id,
        make: clean(v.make),
        model: clean(v.model),
        year: clean(v.year),
        color,
        license_plate: plate,
        unit_id: unitId,
        image,
        status: v.status === "archived" ? "archived" : v.status === "draft" ? "draft" : "published",
      },
      "vehicles",
      { existing: match, createOnly: ["status"] }
    );
    if (res.outcome === "created") {
      created.push(`vehicle: ${clean(v.make) ?? ""} ${clean(v.model) ?? ""} ${plate ?? "(no plate)"} (legacy #${v.id}, ${v.status})`);
      const spot = clean(v.parking_spot);
      if (spot && v.status !== "archived") spots.push([res.id, spot]);
    }
    if (color) {
      if (res.outcome === "created" || res.filledFields.includes("color")) fills.push(`vehicle legacy #${v.id}: color → ${color}`);
      else unfilled("target has a value");
    }
    if (res.outcome === "filled") created.push(`vehicle filled: ${plate ?? v.id} ← ${res.filledFields.join(", ")}`);
  }
  if (!spots.length) return [];
  if (DRY) return [`${spots.length} new vehicle(s) with a parking spot: a real run writes them to ${SPOTS_FILE}`];
  mkdirSync(dirname(SPOTS_FILE), { recursive: true });
  writeFileSync(SPOTS_FILE, ["vehicle,spot", ...spots.map(([id, spot]) => `${id},${csvField(spot)}`)].join("\n") + "\n");
  return [`${spots.length} new vehicle spot(s) written to ${SPOTS_FILE}. Next: pnpm migrate:parking-spots --org=${ORG_SLUG} --from=${SPOTS_FILE} --dry-run`];
}

// ── Pets ────────────────────────────────────────────────────────────────────
const PET_TYPES = ["dog", "cat", "bird", "reptile", "other"];

async function migratePets(org: TargetOrg, unitMap: Map<number, string>, imagesFolder: string) {
  const rows = await readSource("pets", "id,name,breed,weight,category,unit_id,status,image");
  const existing = await readTarget(
    "hoa_pets",
    { organization: { _eq: org.id } },
    "id,organization,name,breed,weight,type,unit_id,status,image"
  );
  // Each target pet is claimed once: legacy unit 207 has two unnamed Bulldogs.
  const claimed = new Set<string>();
  for (const p of [...rows].sort((a, b) => a.id - b.id)) {
    const unitId = p.unit_id ? (unitMap.get(p.unit_id) ?? null) : null;
    const breed = clean(p.breed);
    const name = clean(p.name);
    const match =
      existing.find((e) => !claimed.has(e.id) && e.unit_id === unitId && breed && norm(e.breed) === norm(breed)) ??
      existing.find((e) => !claimed.has(e.id) && e.unit_id === unitId && name && norm(e.name) === norm(name)) ??
      null;
    if (match) claimed.add(match.id);
    let image: string | null = null;
    if (p.image && !match?.image) image = await copyFile(p.image, imagesFolder, "pet photos");
    const cat = (p.category || "").toLowerCase();
    const res = await createOrFill(
      "hoa_pets",
      {
        organization: org.id,
        name,
        breed,
        weight: clean(p.weight),
        type: PET_TYPES.includes(cat) ? cat : "other",
        unit_id: unitId,
        image,
        status: p.status === "archived" ? "archived" : "published",
      },
      "pets",
      { existing: match, createOnly: ["status", "type"] }
    );
    if (res.outcome === "created") created.push(`pet: ${name ?? "(unnamed)"} ${breed ?? ""} (legacy #${p.id})`);
    if (res.outcome === "filled") created.push(`pet filled: ${name ?? breed ?? p.id} ← ${res.filledFields.join(", ")}`);
  }
}

// ── Main ────────────────────────────────────────────────────────────────────
async function main() {
  console.log(`\n🏢 1033 Lenox phase 1 (drift)${DRY ? "  (DRY RUN — no writes)" : ""}`);
  console.log(`   source: ${SOURCE_URL}\n   target: ${TARGET_URL}`);
  const org = await getOrg();
  console.log(`   org:    ${org.slug} (${org.id})`);

  const before = await memberStatusCounts(org.id);
  console.log(`   member status before: ${JSON.stringify(before)}\n`);

  // Checked before any write: an unknown colour stops the run.
  for (const v of await readSource("vehicles", "id,color")) cleanColor(v.color);

  const imagesFolder = await orgFolder(org, "Images");
  const unitMap = await migrateUnits(org);
  const memberMap = await migrateMembers(org);
  const linkLines = await reportUnitLinks(org, unitMap, memberMap);
  const spotLines = await migrateVehicles(org, unitMap, imagesFolder);
  await migratePets(org, unitMap, imagesFolder);

  const after = DRY ? before : await memberStatusCounts(org.id);

  printTallies();
  console.log("\n   unit links");
  for (const l of linkLines) console.log(`   ${l}`);
  for (const l of spotLines) console.log(`\n   ${l}`);
  if (created.length) {
    console.log("\n   rows created or filled");
    for (const c of created) console.log(`   - ${c}`);
  }
  console.log("\n   color and mailbox");
  for (const f of fills) console.log(`   - ${f}`);
  console.log(`\n   member status after: ${JSON.stringify(after)}`);

  if (!DRY) {
    const file = appendLog(
      "phase1",
      [
        `\n## Phase 1 run, ${new Date().toISOString()}`,
        "",
        `Member status before: \`${JSON.stringify(before)}\`  `,
        `Member status after: \`${JSON.stringify(after)}\``,
        "",
        "```",
        ...tallyLines(),
        "```",
        "",
        "Unit links (report only):",
        ...linkLines.map((l) => `- ${l}`),
        ...spotLines.map((l) => `- ${l}`),
        "",
        "Rows created or filled:",
        ...(created.length ? created.map((c) => `- ${c}`) : ["- none"]),
        "",
        "Color and mailbox:",
        ...fills.map((f) => `- ${f}`),
        "",
      ].join("\n")
    );
    console.log(`\n   log appended to ${file}`);
  }
  console.log(DRY ? "\n🔍 Dry run — nothing was written." : "\n✅ Phase 1 written.");
}

main().catch((e) => {
  console.error("\n❌ Error:", e?.message ?? e);
  process.exit(1);
});
