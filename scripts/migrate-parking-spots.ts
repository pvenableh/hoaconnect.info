/**
 * Parking spots → spaces (docs/spec-spaces.md, "Vehicles move to spaces" ›
 * Migration), for a community whose vehicles come with free-text spots from
 * somewhere else (a 1033-style import). It first ran on 1033 Lenox
 * (2026-12-04) reading hoa_vehicles' old free-text field; that field is now
 * dropped, so the spots come from an import file instead:
 *
 *   --from=<file>   CSV with a `vehicle` and a `spot` column (other columns
 *                   ignored), or JSON, an array of {vehicle, spot}. `vehicle`
 *                   is the hoa_vehicles id, or its licence plate when one
 *                   vehicle of the community has it.
 *                   `pnpm migrate:1033` writes such a file
 *                   (logs/1033-parking-spots.csv).
 *   --org=<id|slug> the one community the file is for.
 *
 * Each distinct spot (trimmed, spacing and case ignored) becomes a Parking
 * space with that label unless one exists:
 *
 *   one unit   every vehicle naming it is one unit's: the space is assigned
 *              to that unit (history row from the earliest vehicle's
 *              start_date, else its date_created, note "From the vehicle
 *              records"), `status` assigned, `current_unit` set, and the
 *              vehicles get `space`.
 *   conflict   vehicles of two or more units name it: the space is created
 *              unassigned and listed for the board.
 *   existing   a space with the label exists: only its current unit's
 *              vehicles with no `space` yet are linked.
 *   skipped    vehicles with no unit (or a unit of another community) and
 *              spots longer than a label may be are listed and left alone.
 *
 * The plan is core/shared/spaces/migration.ts `planParkingSpots`; ids are
 * deterministic (`migratedSpaceId`, `spaceAssignmentId`), so a rerun writes
 * nothing twice. Archived vehicles are left out: a moved-out car's old spot
 * is not an arrangement anyone has now. The community's types are seeded
 * first (the three defaults, as the types route does on its first read);
 * new spaces take the Parking type.
 *
 * Reads are few and whole (organizations, units, vehicles, spaces, types:
 * one request each), since Directus serves requests one after another. The
 * writes per community: types (when unseeded), spaces, assignment rows, one
 * batch of vehicle links.
 *
 * Rows that match no vehicle of the community are listed and left alone.
 *
 * Run with: pnpm migrate:parking-spots --org=<slug> --from=<file> --dry-run   (report only)
 *           pnpm migrate:parking-spots --org=<slug> --from=<file>             (write)
 * Requires: DIRECTUS_URL, DIRECTUS_STATIC_TOKEN (admin token).
 */
import { readFileSync } from "node:fs";
import { matchSpotImport, parseSpotImport, planParkingSpots, type MigrationSpace, type MigrationVehicle } from "../core/shared/spaces/migration";
import { MIGRATION_ASSIGNMENT_NOTE, refId, typeSeedName } from "../core/shared/spaces/records";
import { DEFAULT_SPACE_TYPES, PARKING_TYPE_KEY, planSpaceTypeSeed } from "../core/shared/spaces/types";
import { localIsoDate, orgTimeZone } from "../core/shared/org-timezone";
import { migratedSpaceId, spaceAssignmentId, spaceTypeSeedId } from "../core/server/utils/space-ids";

const DIRECTUS_URL = process.env.DIRECTUS_URL;
const DIRECTUS_STATIC_TOKEN = process.env.DIRECTUS_STATIC_TOKEN;
const DRY_RUN = process.argv.includes("--dry-run");
const ONLY = process.argv.find((a) => a.startsWith("--org="))?.slice("--org=".length) || null;
const FROM = process.argv.find((a) => a.startsWith("--from="))?.slice("--from=".length) || null;

if (!FROM || !ONLY) {
  console.error("❌ Name the import file and its community: --from=<file.csv|file.json> --org=<id or slug>");
  console.error("   (hoa_vehicles no longer has a free-text spot to read.)");
  process.exit(1);
}

if (!DIRECTUS_URL || !DIRECTUS_STATIC_TOKEN) {
  console.error("❌ Missing required environment variables:");
  console.error("   - DIRECTUS_URL");
  console.error("   - DIRECTUS_STATIC_TOKEN");
  process.exit(1);
}

async function directusFetch(endpoint: string, options: RequestInit = {}): Promise<any> {
  const response = await fetch(`${DIRECTUS_URL}${endpoint}`, {
    ...options,
    headers: { "Content-Type": "application/json", Authorization: `Bearer ${DIRECTUS_STATIC_TOKEN}`, ...options.headers },
  });
  if (!response.ok) throw new Error(`HTTP ${response.status} ${endpoint.split("?")[0]}: ${await response.text()}`);
  if (response.status === 204) return null;
  const text = await response.text();
  return text ? JSON.parse(text) : null;
}

async function exists(endpoint: string): Promise<boolean> {
  try {
    await directusFetch(endpoint);
    return true;
  } catch {
    return false;
  }
}

/** Every row of a collection, with these fields (and an optional filter). */
async function readAll(collection: string, fields: string[], filter?: Record<string, unknown>): Promise<any[]> {
  const q = new URLSearchParams({ fields: fields.join(","), limit: "-1" });
  if (filter) q.set("filter", JSON.stringify(filter));
  return ((await directusFetch(`/items/${collection}?${q}`))?.data ?? []) as any[];
}

const write = (collection: string, method: "POST" | "PATCH", body: unknown) =>
  directusFetch(`/items/${collection}`, { method, body: JSON.stringify(body) });

interface Totals {
  communities: number;
  vehiclesWithSpot: number;
  create: number;
  assigned: number;
  conflicts: number;
  linked: number;
  skippedNoUnit: number;
  skippedTooLong: number;
}

async function main(): Promise<void> {
  console.log(`🚀 Parking spots → spaces${DRY_RUN ? " (dry run)" : ""} (${ONLY}, from ${FROM})`);
  const rows = parseSpotImport(readFileSync(FROM!, "utf8"));
  console.log(`   ${rows.length} row(s) in the import`);
  for (const c of ["hoa_spaces", "hoa_space_types", "hoa_space_assignments"]) {
    if (!(await exists(`/collections/${c}`))) throw new Error(`${c} does not exist. Run pnpm create:spaces first.`);
  }
  if (!(await exists(`/fields/hoa_vehicles/space`))) throw new Error("hoa_vehicles.space does not exist. Run pnpm create:spaces first (it adds the field).");

  const orgs = (await readAll("hoa_organizations", ["id", "name", "slug", "timezone"])).filter((o) => o.id === ONLY || o.slug === ONLY);
  if (!orgs.length) throw new Error(`No community ${ONLY}.`);
  const units = await readAll("hoa_units", ["id", "unit_number", "organization"]);
  const vehicles = await readAll(
    "hoa_vehicles",
    ["id", "organization", "unit_id", "license_plate", "start_date", "date_created", "status", "space"],
    { organization: { _eq: orgs[0]!.id }, status: { _neq: "archived" } }
  );
  const { spotByVehicle, unmatched } = matchSpotImport(rows, vehicles.map((v) => ({ id: String(v.id), license_plate: v.license_plate })));
  if (unmatched.length) console.log(`   ⏭️  ${unmatched.length} row(s) match no live vehicle here: ${unmatched.map((r) => `${r.vehicle} (${r.spot})`).join(", ")}`);
  const spaces = await readAll("hoa_spaces", ["id", "organization", "label", "current_unit", "sort"]);
  const types = await readAll("hoa_space_types", ["id", "organization", "label", "archived"]);

  const unitById = new Map(units.map((u) => [String(u.id), u]));
  const totals: Totals = { communities: 0, vehiclesWithSpot: 0, create: 0, assigned: 0, conflicts: 0, linked: 0, skippedNoUnit: 0, skippedTooLong: 0 };
  const now = new Date();

  for (const org of orgs) {
    const orgId = String(org.id);
    const own = vehicles.filter((v) => refId(v.organization) === orgId && spotByVehicle.has(String(v.id)));
    if (!own.length) continue;
    totals.communities++;
    totals.vehiclesWithSpot += own.length;

    // A unit of another community counts as no unit: the vehicle is listed, not moved.
    const planned: MigrationVehicle[] = own.map((v) => {
      const unit = unitById.get(String(refId(v.unit_id) ?? ""));
      return {
        id: String(v.id),
        unit: unit && refId(unit.organization) === orgId ? String(unit.id) : null,
        spot: spotByVehicle.get(String(v.id)) ?? null,
        start_date: v.start_date ?? null,
        date_created: v.date_created ?? null,
        space: v.space ?? null,
      };
    });
    const orgSpaces = spaces.filter((s) => refId(s.organization) === orgId);
    const plan = planParkingSpots(planned, orgSpaces as MigrationSpace[]);

    console.log(`\n🏘️  ${org.name ?? org.slug ?? orgId} (${org.slug ?? orgId})`);
    console.log(`   ${own.length} vehicle(s) with a spot · ${plan.create.length} space(s) to create (${plan.create.filter((p) => p.unitId).length} assigned) · ${plan.conflicts.length} conflict(s) · ${plan.link.reduce((n, l) => n + l.vehicleIds.length, 0)} vehicle(s) to link to existing spaces`);
    for (const p of plan.create) {
      const unit = p.unitId ? unitById.get(p.unitId)?.unit_number ?? p.unitId : null;
      console.log(`   ${DRY_RUN ? "🔎 would create" : "➕"} ${p.label}${unit ? ` → unit ${unit} from ${p.startsOn ?? "today"}, ${p.vehicleIds.length} vehicle(s)` : " (unassigned)"}`);
    }
    for (const c of plan.conflicts) {
      const names = c.unitIds.map((u) => unitById.get(u)?.unit_number ?? u).join(", ");
      console.log(`   ⚠️  conflict: ${c.label} is named by units ${names} (${c.vehicleIds.length} vehicles). Created unassigned; the board decides.`);
    }
    for (const l of plan.link) {
      const label = orgSpaces.find((s) => s.id === l.spaceId)?.label ?? l.spaceId;
      console.log(`   ${DRY_RUN ? "🔎 would link" : "🔗"} ${l.vehicleIds.length} vehicle(s) to the existing ${label}`);
    }
    if (plan.skipped.noUnit.length) console.log(`   ⏭️  skipped, no unit here: vehicle(s) ${plan.skipped.noUnit.join(", ")}`);
    if (plan.skipped.tooLong.length) console.log(`   ⏭️  skipped, over 40 characters: ${plan.skipped.tooLong.map((l) => `"${l}"`).join(", ")}`);

    totals.create += plan.create.length;
    totals.assigned += plan.create.filter((p) => p.unitId).length;
    totals.conflicts += plan.conflicts.length;
    totals.linked += plan.link.reduce((n, l) => n + l.vehicleIds.length, 0);
    totals.skippedNoUnit += plan.skipped.noUnit.length;
    totals.skippedTooLong += plan.skipped.tooLong.length;

    // ── Types: seeded as the types route would, then the Parking type ──────
    const orgTypes = types.filter((t) => refId(t.organization) === orgId);
    const seed = planSpaceTypeSeed(orgId, orgTypes).map(({ seedName, key: _key, ...row }) => ({ id: spaceTypeSeedId(seedName), ...row }));
    if (seed.length) console.log(`   ${DRY_RUN ? "🔎 would seed" : "🏷️  seeding"} the default types (${DEFAULT_SPACE_TYPES.map((t) => t.label).join(", ")})`);
    const parkingSeedId = spaceTypeSeedId(typeSeedName(orgId, PARKING_TYPE_KEY));
    const allTypes = [...orgTypes, ...seed];
    const parkingLabel = DEFAULT_SPACE_TYPES.find((t) => t.key === PARKING_TYPE_KEY)!.label.toLowerCase();
    const parking =
      allTypes.find((t) => t.id === parkingSeedId && !t.archived) ??
      allTypes.find((t) => !t.archived && String(t.label ?? "").trim().toLowerCase() === parkingLabel) ??
      null;
    if (plan.create.length && !parking) console.log("   ⚠️  no active Parking type: the new spaces get no type.");

    if (DRY_RUN || (!plan.create.length && !plan.link.length)) continue;

    // ── Writes ─────────────────────────────────────────────────────────────
    if (seed.length) await write("hoa_space_types", "POST", seed);

    const taken = new Set(orgSpaces.map((s) => String(s.id)));
    let sort = orgSpaces.reduce((n, s) => Math.max(n, Number(s.sort) || 0), 0);
    const today = localIsoDate(orgTimeZone(org), now);
    const newSpaces: any[] = [];
    const history: any[] = [];
    const links: { id: string; space: string }[] = [];
    for (const p of plan.create) {
      const id = migratedSpaceId(orgId, p.label);
      if (taken.has(id)) continue;
      newSpaces.push({
        id,
        organization: orgId,
        label: p.label,
        type: parking?.id ?? null,
        status: p.unitId ? "assigned" : "available",
        current_unit: p.unitId,
        sort: ++sort,
      });
      if (p.unitId) {
        const startsOn = p.startsOn && p.startsOn <= today ? p.startsOn : today;
        history.push({
          id: spaceAssignmentId(id, startsOn, 0),
          space: id,
          organization: orgId,
          unit: p.unitId,
          unit_number: String(unitById.get(p.unitId)?.unit_number ?? ""),
          starts_on: startsOn,
          ends_on: null,
          note: p.note ?? MIGRATION_ASSIGNMENT_NOTE,
        });
        for (const v of p.vehicleIds) links.push({ id: v, space: id });
      }
    }
    for (const l of plan.link) for (const v of l.vehicleIds) links.push({ id: v, space: l.spaceId });

    if (newSpaces.length) await write("hoa_spaces", "POST", newSpaces);
    if (history.length) await write("hoa_space_assignments", "POST", history);
    if (links.length) await write("hoa_vehicles", "PATCH", links);
    console.log(`   ✅ wrote ${newSpaces.length} space(s), ${history.length} assignment(s), ${links.length} vehicle link(s)`);
  }

  console.log("\n📊 Summary");
  console.log(`   communities with spots: ${totals.communities}`);
  console.log(`   vehicles with a spot:   ${totals.vehiclesWithSpot}`);
  console.log(`   spaces to create:       ${totals.create} (${totals.assigned} assigned, ${totals.create - totals.assigned} unassigned)`);
  console.log(`   conflicts:              ${totals.conflicts}`);
  console.log(`   vehicles to link:       ${totals.linked} to existing spaces (plus those on new spaces)`);
  console.log(`   skipped:                ${totals.skippedNoUnit} vehicle(s) with no unit, ${totals.skippedTooLong} spot(s) too long`);
  console.log(DRY_RUN ? "\n✅ Dry run complete. Nothing was written." : "\n✅ Done.");
}

main().catch((e) => {
  console.error("❌", e?.message || e);
  process.exit(1);
});
