/**
 * M3a, landing parity (docs/spec-1033-final-migration.md §5).
 *
 * Fills what the legacy 1033lenox.com home shows and the org landing has no
 * value for. A field with content is listed and left as it is.
 *
 *   gallery   the `features` marquee images, copied (legacy ids kept) into the
 *             org's public Images folder, as `landing.gallery`.
 *   listings  the three listing-site links of the legacy "Available Units".
 *   hero      `block_hero` fields, only where empty.
 *
 * `renderings` are not on the legacy home, so none are copied.
 *
 *   npx tsx --env-file=.env scripts/migrate-1033/landing.ts --dry
 *   npx tsx --env-file=.env scripts/migrate-1033/landing.ts
 */
import {
  DRY,
  appendLog,
  copyFile,
  getOrg,
  isEmpty,
  orgFolder,
  printTallies,
  src,
  tally,
  tallyLines,
  tgt,
} from "../lib/migrate-1033";

const HERO_BACKGROUND = "42b3290e-063e-4412-bf1c-a083498d1887";

const LISTINGS = [
  { type: "sale", title: "Zillow", url: "https://www.zillow.com/b/lenox-plaza-condominium-miami-beach-fl-5XmvqP/" },
  { type: "sale", title: "Redfin", url: "https://www.redfin.com/FL/Miami-Beach/1033-Lenox-Ave-Miami-Beach-FL-33139/building/50543" },
  { type: "sale", title: "Trulia", url: "https://www.trulia.com/home/1033-lenox-ave-miami-beach-fl-33139-2099072457" },
];

async function main() {
  console.log(`1033 landing parity${DRY ? " (dry run)" : ""}`);
  const org = await getOrg();
  const row = (
    await tgt(
      `/items/hoa_organizations/${org.id}?fields=settings.id,settings.landing,hero.id,hero.title,hero.subtitle,hero.background_image,hero.foreground_image`
    )
  ).data;
  const { settings, hero } = row;
  if (!settings?.landing || !hero) throw new Error("The org has no landing or hero; run scripts/seed-1033-landing.ts first.");
  const landing = { ...settings.landing };
  const notes: string[] = [];
  const patch: string[] = [];

  // Gallery: the legacy marquee, in its order.
  const features = (await src(`/items/features?fields=featured_images.directus_files_id,featured_images.sort_new`)).data;
  const ids: string[] = [...(features?.featured_images ?? [])]
    .sort((a, b) => (a.sort_new ?? 999) - (b.sort_new ?? 999))
    .map((i) => i.directus_files_id)
    .filter(Boolean);
  if (isEmpty(landing.gallery) || isEmpty(landing.gallery?.images)) {
    const folder = await orgFolder(org, "Images");
    const copied: string[] = [];
    for (const id of ids) {
      const done = await copyFile(id, folder, "images");
      if (done) copied.push(done);
    }
    landing.gallery = { source: "manual", folder: null, images: copied };
    patch.push(`gallery (${copied.length} images)`);
  } else {
    notes.push(`gallery already has content (${landing.gallery.images.length} images; legacy marquee has ${ids.length})`);
  }

  if (isEmpty(landing.listings)) {
    landing.listings = LISTINGS;
    patch.push("listings (Zillow, Redfin, Trulia)");
  } else notes.push(`listings already has ${landing.listings.length} entries; legacy links 3 sites`);

  if (patch.length) {
    if (!DRY) await tgt(`/items/block_settings/${settings.id}`, { method: "PATCH", body: JSON.stringify({ landing }) });
    tally("landing", "filled");
  } else tally("landing", "skipped");

  // Hero: fill empty fields; report the rest where they differ.
  const want: Record<string, string> = { title: "1033 Lenox", subtitle: "The Smart Life in South Beach" };
  if (isEmpty(hero.background_image)) {
    const id = await copyFile(HERO_BACKGROUND, await orgFolder(org, "Images"), "images");
    if (id) want.background_image = id;
  }
  const heroPatch: Record<string, string> = {};
  for (const [k, v] of Object.entries(want)) {
    if (isEmpty(hero[k])) heroPatch[k] = v;
    else if (hero[k] !== v) notes.push(`hero.${k} is "${hero[k]}", legacy says "${v}"`);
  }
  if (Object.keys(heroPatch).length) {
    if (!DRY) await tgt(`/items/block_hero/${hero.id}`, { method: "PATCH", body: JSON.stringify(heroPatch) });
    tally("hero", "filled");
  } else tally("hero", "skipped");

  if (!(landing.blocks ?? []).some((b: any) => b.type === "gallery")) {
    notes.push("no Gallery section in `blocks`, so the gallery images do not show until one is added in the builder");
  }

  const filled = [...patch, ...Object.keys(heroPatch).map((k) => `hero.${k}`)];
  console.log(`\n   ${DRY ? "would fill" : "filled"}: ${filled.join(", ") || "nothing"}`);
  for (const n of notes) console.log(`   · ${n}`);
  printTallies();
  if (!DRY) {
    appendLog(
      "landing",
      `\n## ${new Date().toISOString()}\n\nFilled: ${filled.join(", ") || "nothing"}\n\n${notes.map((n) => `- ${n}`).join("\n")}\n\n\`\`\`\n${tallyLines().join("\n")}\n\`\`\`\n`
    );
  }
}

main().catch((e) => {
  console.error(e.message);
  process.exit(1);
});
