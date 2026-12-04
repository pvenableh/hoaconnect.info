/**
 * Drop the free-text `parking_spot` field from hoa_vehicles
 * (docs/spec-spaces.md, Build order step 6).
 *
 * Spots are spaces now: `hoa_vehicles.space` names one of the unit's spaces,
 * and nothing in the app reads or writes `parking_spot` any more (the unit
 * records routes refuse it, a change request drops it, `{{parking_spot}}`
 * reads the space's label). `pnpm migrate:parking-spots` moved the spots
 * that could move on 2026-12-04.
 *
 * Refuses while any vehicle has a spot set but is on no space, since that
 * text would be lost, and prints those vehicles; pass --force to drop anyway.
 * Deleting a field drops the column and its data: there is no undo.
 *
 * Run with: pnpm drop:vehicle-parking-spot --dry-run   (report only)
 *           pnpm drop:vehicle-parking-spot             (the operator, once approved)
 *           add --force to drop despite the vehicles listed.
 * Then: pnpm generate:types.
 * Requires: DIRECTUS_URL, DIRECTUS_STATIC_TOKEN (admin token).
 * Idempotent: when the field is already gone it says so and does nothing.
 */
import { planSpotFieldDrop, type SpotDropVehicle } from "./lib/vehicle-parking-spot";

const DIRECTUS_URL = process.env.DIRECTUS_URL;
const DIRECTUS_STATIC_TOKEN = process.env.DIRECTUS_STATIC_TOKEN;
const DRY_RUN = process.argv.includes("--dry-run");
const FORCE = process.argv.includes("--force");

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
  if (!response.ok) throw new Error(`HTTP ${response.status}: ${await response.text()}`);
  if (response.status === 204) return null;
  const text = await response.text();
  return text ? JSON.parse(text) : null;
}

const show = (v: unknown) => (v == null || v === "" ? "—" : String(v));

async function main(): Promise<void> {
  console.log(`🧹 hoa_vehicles.parking_spot (free text) ${DRY_RUN ? "— dry run, nothing is changed" : ""}${FORCE ? " (--force)" : ""}\n`);
  const field = await directusFetch("/fields/hoa_vehicles/parking_spot").catch(() => null);
  if (!field?.data) {
    console.log("⏭️  hoa_vehicles.parking_spot is already gone. Nothing to do.");
    return;
  }
  const f = field.data;
  console.log(`   Field: type ${f.type}, nullable ${f.schema?.is_nullable}, required ${f.meta?.required === true}`);
  if (!(await directusFetch("/fields/hoa_vehicles/space").catch(() => null))?.data) {
    throw new Error("hoa_vehicles.space does not exist: the spots have nowhere to have gone. Run pnpm create:spaces and pnpm migrate:parking-spots first.");
  }

  const q = new URLSearchParams({
    fields: "id,parking_spot,space,organization.slug,unit_id.unit_number,license_plate,make,model,status",
    filter: JSON.stringify({ parking_spot: { _nnull: true } }),
    limit: "-1",
  });
  const vehicles = ((await directusFetch(`/items/hoa_vehicles?${q}`))?.data ?? []) as SpotDropVehicle[];
  const plan = planSpotFieldDrop(vehicles);
  console.log(`   Vehicles with a spot: ${plan.withSpot}; on a space: ${plan.onSpace}; on no space: ${plan.blocked.length}`);

  if (plan.blocked.length) {
    console.log(`\n${FORCE ? "⚠️ " : "❌"} ${plan.blocked.length} vehicle(s) have a spot but no space; the drop loses their spot:`);
    for (const v of plan.blocked) {
      const org = (v.organization as { slug?: string } | null)?.slug;
      const unit = (v.unit_id as { unit_number?: string } | null)?.unit_number;
      const car = [v.make, v.model].filter(Boolean).join(" ") || "—";
      console.log(`   - ${v.id}  ${show(org)} · unit ${show(unit)} · ${car} · plate ${show(v.license_plate)} · ${show(v.status)} · spot ${JSON.stringify(v.parking_spot)}`);
    }
    if (!FORCE) {
      console.log("\n   Put them on a space (the unit page's vehicle form), or clear the spot, or run again with --force.");
      process.exit(1);
    }
  }

  if (DRY_RUN) {
    console.log("\n📋 Would delete field hoa_vehicles.parking_spot (the column and its data).");
    console.log(`\n💡 To apply: pnpm drop:vehicle-parking-spot${plan.blocked.length ? " --force" : ""}, then pnpm generate:types.`);
    return;
  }
  await directusFetch("/fields/hoa_vehicles/parking_spot", { method: "DELETE" });
  console.log("\n🗑️  Deleted field hoa_vehicles.parking_spot.");
  console.log("\n📌 Next: pnpm generate:types.");
}

main().catch((e) => {
  console.error("\n❌", e?.message ?? e);
  process.exit(1);
});
