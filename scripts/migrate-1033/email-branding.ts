/**
 * P6, 1033 email-parity branding (docs/plan-1033-email-parity.md §8 rows 22, 24).
 *
 * Fills three `block_settings` fields on the 1033 org, only where empty (a
 * field with content is listed and left as it is):
 *
 *   homepage_url      the legacy site, https://1033lenox.com
 *   email_footer_text the phone line the legacy email footer printed
 *   footer_image      the legacy building photo, copied (legacy id kept) into
 *                     the org's Branding folder unless already in the target
 *
 * Not touched: legal_name (D6), include_board_footer (D5).
 * Before/after values go to logs/1033-email-parity/p6/{before,after}.json.
 *
 *   npx tsx --env-file=.env scripts/migrate-1033/email-branding.ts --dry-run
 *   npx tsx --env-file=.env scripts/migrate-1033/email-branding.ts
 */
import { mkdirSync, writeFileSync } from "node:fs";
import { DRY, copyFile, getOrg, isEmpty, orgFolder, printTallies, src, tgt } from "../lib/migrate-1033";

const LEGACY_PHOTO = "22f2b886-0804-4fa4-9661-27da9d2ce6a6";
const WANT = { homepage_url: "https://1033lenox.com", email_footer_text: "786.395.3049" };
const FIELDS = "settings.id,settings.homepage_url,settings.email_footer_text,settings.footer_image";
const OUT = "logs/1033-email-parity/p6";

async function readSettings(orgId: string) {
  const { settings } = (await tgt(`/items/hoa_organizations/${orgId}?fields=${FIELDS}`)).data;
  return settings;
}

async function main() {
  console.log(`1033 email branding${DRY ? " (dry run)" : ""}`);
  const org = await getOrg();
  const before = await readSettings(org.id);
  mkdirSync(OUT, { recursive: true });
  if (!DRY) writeFileSync(`${OUT}/before.json`, JSON.stringify(before, null, 2));

  const patch: Record<string, string> = {};
  for (const [k, v] of Object.entries(WANT)) {
    if (isEmpty(before[k])) patch[k] = v;
    else console.log(`   · ${k} already "${before[k]}"; left`);
  }

  if (isEmpty(before.footer_image)) {
    const meta = (await src(`/files/${LEGACY_PHOTO}?fields=id,title,filename_download`)).data;
    const same = (
      await tgt(`/files?filter=${encodeURIComponent(JSON.stringify({ filename_download: { _eq: meta.filename_download } }))}&fields=id,title,folder&limit=5`)
    ).data;
    console.log(`   legacy photo: "${meta.title}" ${meta.filename_download}; target files with that filename: ${same.length}`);
    const id = await copyFile(LEGACY_PHOTO, await orgFolder(org, "Branding"), "branding");
    if (id) patch.footer_image = id;
  } else console.log(`   · footer_image already ${before.footer_image}; left`);

  console.log(`\n   ${DRY ? "would set" : "setting"}: ${JSON.stringify(patch)}`);
  if (!DRY && Object.keys(patch).length) {
    await tgt(`/items/block_settings/${before.id}`, { method: "PATCH", body: JSON.stringify(patch) });
  }
  if (!DRY) writeFileSync(`${OUT}/after.json`, JSON.stringify(await readSettings(org.id), null, 2));
  printTallies();
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
