/**
 * 1033 Lenox: write the old-link map to domain_config.redirects
 * (docs/spec-1033-final-migration.md §5 M3d). Copies any emailed image that is
 * missing on the target, lists the ones that aren't public images as
 * `documents` (they open after sign-in), and moves the unmarked documents out of
 * Images into Email attachments.
 *
 * Run AFTER the domain is connected (connect writes domain_config), and again
 * after pages are published: a draft page's path goes to the community home.
 *
 * Run with: pnpm exec dotenv -- tsx scripts/migrate-1033/redirects.ts --dry
 *           pnpm exec dotenv -- tsx scripts/migrate-1033/redirects.ts
 */
import { parseRedirects } from "../../core/shared/domains/redirects";
import { EMAIL_ATTACHMENTS_FOLDER } from "../../core/shared/files/email-attachments";
import { isRecordFileMarker } from "../../core/shared/records/files";
import { isPublicFile } from "../lib/public-files";
import { build1033Paths, WRITTEN_PAGES } from "./redirect-map";
import {
  DRY,
  TARGET_URL,
  appendLog,
  clean,
  copyFile,
  getOrg,
  orgFolder,
  printTallies,
  readSource,
  readTarget,
  sameLegacyTime,
  tgt,
  type TargetOrg,
} from "../lib/migrate-1033";

const ASSET_HOST = "admin.1033lenox.com";
const ASSET_URL = /admin\.1033lenox\.com\/assets\/([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})/gi;
const notes: string[] = [];

async function buildPaths(org: TargetOrg, announcements: any[], emails: any[]) {
  const sent: Array<{ url: string; target: string }> = [];
  for (const a of announcements) {
    const url = clean(a.url);
    const subject = clean(a.title);
    if (!url || !subject || !a.date_sent) continue;
    const match = emails.find((e) => e.subject === subject && sameLegacyTime(e.sent_at, a.date_sent));
    if (match) sent.push({ url, target: match.web_slug || match.id });
    else notes.push(`announcement #${a.id} "${subject}" (${a.date_sent}) has no target email; no redirect`);
  }

  const legacy = await readSource("presentations", "id,title,url");
  const decks = await readTarget("hoa_presentations", { organization: { _eq: org.id } }, "id,title");
  const presentations: Array<{ url: string; id: string }> = [];
  for (const p of legacy) {
    const url = clean(p.url);
    const deck = decks.find((d) => clean(d.title) === clean(p.title));
    if (url && deck) presentations.push({ url, id: deck.id });
    else notes.push(`presentation #${p.id} "${clean(p.title)}": ${url ? "no target with that title" : "no url"}; no redirect`);
  }

  const pages = await readTarget("hoa_pages", { organization: { _eq: org.id } }, "slug,status");
  const publishedPages = new Set<string>(pages.filter((p) => p.status === "published").map((p) => p.slug));
  const unpublished = Object.values(WRITTEN_PAGES).filter((slug) => !publishedPages.has(slug));
  if (unpublished.length) notes.push(`not published, so sent to /${org.slug}: ${unpublished.join(", ")}`);

  const paths = build1033Paths({ slug: org.slug, announcements: sent, presentations, publishedPages });
  console.log(`\n   announcement links ${sent.length}, presentations ${presentations.length}, published pages ${publishedPages.size}`);
  return paths;
}

/** Every file an old email shows from the legacy CMS, copied if it isn't here. */
async function buildAssets(org: TargetOrg, bodies: any[]) {
  const ids = new Set<string>();
  for (const row of bodies) {
    for (const value of Object.values(row)) {
      if (typeof value !== "string") continue;
      for (const m of value.matchAll(ASSET_URL)) ids.add(m[1]!.toLowerCase());
    }
  }

  const folder = await orgFolder(org, "Images");
  const assets: string[] = [];
  const toCopy: string[] = [];
  const refused: string[] = [];
  const documents: string[] = [];
  const toMove: string[] = [];
  const missing: string[] = [];
  for (const id of [...ids].sort()) {
    const here = await fileById(id);
    const found = here.length ? id : await copyFile(id, folder, "email images");
    if (!found) {
      missing.push(id);
      continue;
    }
    assets.push(id);
    // On --dry an uncopied file isn't here to ask about.
    if (DRY && !here.length) {
      toCopy.push(id);
      continue;
    }
    const file = here[0] ?? (await fileById(id))[0];
    if (!isPublicFile(file)) {
      documents.push(id);
      if (file.folder === folder && !isRecordFileMarker(file.description)) toMove.push(id);
    }
    const res = await fetch(`${TARGET_URL}/assets/${id}`, { method: "HEAD" });
    if (!res.ok) refused.push(`${id} (${res.status})`);
  }

  console.log(`   asset ids found ${ids.size}: listed ${assets.length}, to copy ${toCopy.length}, missing at legacy ${missing.length}, not public ${refused.length}`);
  for (const [label, list] of [["to copy", toCopy], ["missing at legacy", missing], ["not public", refused]] as const) {
    for (const id of list) notes.push(`asset ${label}: ${id}`);
  }
  await moveAttachments(org, folder, toMove);
  console.log(`   documents (open after sign-in) ${documents.length}`);
  return { assets, documents };
}

async function moveAttachments(org: TargetOrg, from: string, ids: string[]) {
  console.log(`   documents to move out of Images into ${EMAIL_ATTACHMENTS_FOLDER}: ${ids.length}`);
  if (DRY || !ids.length) return;
  const to = await orgFolder(org, EMAIL_ATTACHMENTS_FOLDER);
  await tgt(`/files`, { method: "PATCH", body: JSON.stringify({ keys: ids, data: { folder: to } }) });
  notes.push(`moved ${ids.length} documents to ${to}; old folder ${from}: ${ids.join(", ")}`);
}

/** The files endpoint: directus_files has no /items route. */
async function fileById(id: string): Promise<any[]> {
  return (await tgt(`/files?filter[id][_eq]=${id}&fields=id,type,description,folder`))?.data ?? [];
}

async function main() {
  console.log(`1033 old-link redirects${DRY ? " (dry run)" : ""}`);
  const org = await getOrg();
  const row = (await tgt(`/items/hoa_organizations/${org.id}?fields=custom_domain,domain_config`))?.data;
  if (!DRY && !row?.custom_domain) {
    throw new Error("The org has no custom domain yet. Connect it first, or connecting would overwrite the map.");
  }

  const announcements = await readSource("announcements", "id,title,url,date_sent,content,greeting,closing");
  const emails = await readTarget("hoa_emails", { organization: { _eq: org.id } }, "id,subject,sent_at,web_slug,content,greeting,salutation");

  const paths = await buildPaths(org, announcements, emails);
  const { assets, documents } = await buildAssets(org, [...emails, ...announcements]);
  const redirects = { paths, asset_hosts: [ASSET_HOST], assets, documents };

  const parsed = parseRedirects(redirects);
  if (Object.keys(parsed?.paths ?? {}).length !== Object.keys(paths).length) throw new Error("A path or target was rejected by the redirect rules.");

  console.log(`\n   ${Object.keys(paths).length} paths:`);
  for (const [from, to] of Object.entries(paths)) console.log(`   ${from} → ${to}`);
  console.log(`\n   asset hosts: ${redirects.asset_hosts.join(", ")}`);
  for (const note of notes) console.log(`   · ${note}`);

  const stored = row?.domain_config?.redirects;
  console.log(`   stored map ${JSON.stringify(parseRedirects(stored)) === JSON.stringify(parsed) ? "unchanged" : "differs"}`);

  if (!DRY) {
    await tgt(`/items/hoa_organizations/${org.id}`, {
      method: "PATCH",
      body: JSON.stringify({ domain_config: { ...(row.domain_config ?? {}), redirects } }),
    });
    const log = appendLog("redirects", `## ${new Date().toISOString()}\n\n${Object.keys(paths).length} paths, ${assets.length} assets, ${documents.length} documents.\n\n${notes.map((n) => `- ${n}`).join("\n")}\n`);
    console.log(`\n   written; log ${log}`);
  }
  printTallies();
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
