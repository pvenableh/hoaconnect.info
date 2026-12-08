/**
 * The written pages of the 1033 Lenox final migration
 * (docs/spec-1033-final-migration.md §5, "M3b, M3c"). `pages-a.ts` and
 * `pages-b.ts` describe their pages with the builders here and call `runPages`.
 *
 *   content(), faq(), vote()   block builders; `img()` and `feature()` their parts.
 *   runPages()                 create-or-skip each page by org + slug, as a draft.
 *
 * An existing page is never updated. A new page's images are copied with their
 * legacy ids into Records › Pages, marked `record-page` and counted toward the
 * org's storage. A file already on the target outside that folder, or with
 * another description, is left as it is and reported.
 *
 * Content bodies and FAQ answers are plain text. `--dry` prints each page's
 * blocks and images and writes nothing.
 */
import { DRY, appendLog, copyFile, findOne, getOrg, orgFolder, readTarget, tgt, type TargetOrg } from "./migrate-1033";
import { normalizePageBlocksWithReport, pageBlockFileIds, checkPageBody, type PageBlock } from "../../core/shared/pages/blocks";
import { PAGE_LIMIT, checkPageIntro, checkPageSlug, checkPageTitle, type PageVisibility } from "../../core/shared/pages/records";
import { RECORD_FILE_MARKS } from "../../core/shared/records/files";
import type { ContentLayout, LandingBlock, LandingFeature, LandingImage } from "../../core/shared/utils/landing";

/** The member whose login the new pages are authored as (the org's admin running the migration). */
const AUTHOR_MEMBER = "76f79a37-048e-44cb-ad8d-1b7074b5dfb3";

export const BOARD_EMAIL = "lenoxplazaboard@gmail.com";

// ── Block builders ──────────────────────────────────────────────────────────
export const img = (file: string, extra: Omit<LandingImage, "file"> = {}): LandingImage => ({ file, ...extra });

export const feature = (title: string, text = "", icon?: string): LandingFeature => ({
  title,
  text,
  ...(icon ? { icon } : {}),
});

type ContentFields = Omit<LandingBlock, "id" | "type" | "enabled" | "layout" | "callout"> & {
  layout?: ContentLayout;
  callout?: { eyebrow?: string; body: string };
};

/** A written content block. Ids are given per page by runPages. */
export const content = (fields: ContentFields) => ({ type: "content" as const, enabled: true, layout: "text-image" as const, ...fields });

export const faq = (title: string, items: Array<[question: string, answer: string]>) => ({
  type: "faq" as const,
  enabled: true,
  title,
  items: items.map(([question, answer]) => ({ question, answer })),
});

/** The closing block that stands in for a legacy mailto vote panel. */
export const vote = (title: string, subject: string, extra = "") =>
  content({
    title,
    callout: { eyebrow: "How to vote", body: `To vote, email ${BOARD_EMAIL} with the subject "${subject}".${extra ? `\n\n${extra}` : ""}` },
  });

export interface PageSpec {
  slug: string;
  title: string;
  intro?: string;
  visibility: PageVisibility;
  blocks: Array<ReturnType<typeof content> | ReturnType<typeof faq>>;
}

// ── Run ─────────────────────────────────────────────────────────────────────
function prepare(page: PageSpec): PageBlock[] {
  const title = checkPageTitle(page.title);
  const intro = checkPageIntro(page.intro);
  const slug = checkPageSlug(page.slug, []);
  if (!title.ok || !intro.ok || !slug.ok) throw new Error(`${page.slug}: bad title, intro or slug`);
  const raw = page.blocks.map((b, i) => ({ ...b, id: `${page.slug}-${i + 1}` }));
  const { blocks, dropped } = normalizePageBlocksWithReport(raw, { visibility: page.visibility });
  const body = checkPageBody(raw, page.visibility);
  if (!body.ok) throw new Error(`${page.slug}: ${body.reason}`);
  if (Object.values(dropped).some((n) => n > 0)) throw new Error(`${page.slug}: normalizer dropped ${JSON.stringify(dropped)}`);
  // Nothing inside a block may be lost either.
  raw.forEach((b: any, i) => {
    for (const key of ["images", "features", "stats", "items"]) {
      if ((b[key]?.length ?? 0) !== ((blocks[i] as any)[key]?.length ?? 0)) throw new Error(`${page.slug}: block ${i + 1} lost ${key}`);
    }
  });
  return blocks;
}

function printPage(page: PageSpec, blocks: PageBlock[]): void {
  console.log(`\n── ${page.slug} (${page.visibility}) "${page.title}"${page.intro ? `\n   intro: ${page.intro}` : ""}`);
  blocks.forEach((b, i) => {
    if (b.type === "faq") {
      console.log(`   ${i + 1}. faq "${b.title}"`);
      for (const f of b.items) console.log(`        Q ${f.question}\n        A ${f.answer.replace(/\n/g, " / ")}`);
    } else if (b.type === "content") {
      console.log(`   ${i + 1}. content ${b.layout} "${b.title ?? ""}"`);
      if (b.body) console.log(`        ${b.body.replace(/\n/g, " / ")}`);
      for (const f of b.features ?? []) console.log(`        • ${f.title ?? ""}${f.text ? `: ${f.text.replace(/\n/g, " / ")}` : ""}`);
      if (b.callout) console.log(`        callout: ${b.callout.body?.replace(/\n/g, " / ")}`);
    }
  });
  const files = pageBlockFileIds(blocks);
  console.log(`   images (${files.length}): ${files.join(", ") || "none"}`);
}

/** Copy and mark one page's images; returns the bytes newly added to the library. */
async function placeImages(ids: string[], folder: string, notes: string[]): Promise<number> {
  let bytes = 0;
  for (const id of ids) {
    const before = (await tgt(`/files?fields=id,folder,description&filter=${encodeURIComponent(JSON.stringify({ id: { _eq: id } }))}`))?.data?.[0];
    if (before) {
      if (before.folder === folder && !before.description) {
        if (!DRY) await tgt(`/files/${id}`, { method: "PATCH", body: JSON.stringify({ description: RECORD_FILE_MARKS.page }) });
      } else if (before.description !== RECORD_FILE_MARKS.page) {
        notes.push(`image ${id} already on the target (${before.description ?? "unmarked, outside Records › Pages"}); not re-marked`);
      }
      continue;
    }
    if (!(await copyFile(id, folder, "page images"))) throw new Error(`Legacy image ${id} not found`);
    if (DRY) continue;
    await tgt(`/files/${id}`, { method: "PATCH", body: JSON.stringify({ description: RECORD_FILE_MARKS.page }) });
    bytes += Number((await tgt(`/files/${id}?fields=filesize`))?.data?.filesize) || 0;
  }
  return bytes;
}

async function addStorage(org: TargetOrg, bytes: number): Promise<void> {
  if (DRY || !bytes) return;
  const used = Number((await tgt(`/items/hoa_organizations/${org.id}?fields=storage_used_bytes`))?.data?.storage_used_bytes) || 0;
  await tgt(`/items/hoa_organizations/${org.id}`, { method: "PATCH", body: JSON.stringify({ storage_used_bytes: used + bytes }) });
}

/** Create each page that is not there yet, as a draft with no nav slot. */
export async function runPages(label: string, pages: PageSpec[]): Promise<void> {
  console.log(`\n📄 1033 Lenox pages ${label}${DRY ? "  (DRY RUN — no writes)" : ""}`);
  const prepared = pages.map((p) => ({ page: p, blocks: prepare(p) })); // all valid before any write
  const org = await getOrg();
  const author = (await findOne("hoa_members", { id: { _eq: AUTHOR_MEMBER }, organization: { _eq: org.id } }, "user"))?.user;
  if (!author) throw new Error("The author's member row has no login.");
  const folder = await orgFolder(org, "Records", "Pages");
  const existing = await readTarget("hoa_pages", { organization: { _eq: org.id } }, "id,slug,sort");
  let count = existing.length;
  let sort = Math.max(0, ...existing.map((p) => Number(p.sort) || 0));
  const notes: string[] = [];
  const lines: string[] = [];

  for (const { page, blocks } of prepared) {
    printPage(page, blocks);
    if (existing.some((p) => p.slug === page.slug)) {
      console.log("   exists: skipped");
      lines.push(`- ${page.slug}: exists, skipped`);
      continue;
    }
    if (count >= PAGE_LIMIT) throw new Error(`${page.slug}: the community already has ${count} pages (limit ${PAGE_LIMIT})`);
    const images = pageBlockFileIds(blocks);
    await addStorage(org, await placeImages(images, folder, notes));
    if (!DRY) {
      const id = (
        await tgt(`/items/hoa_pages`, {
          method: "POST",
          body: JSON.stringify({
            organization: org.id,
            title: page.title,
            slug: page.slug,
            intro: page.intro ?? null,
            visibility: page.visibility,
            status: "draft",
            nav_slot: "none",
            blocks,
            sort: sort + 1,
          }),
        })
      )?.data?.id;
      await tgt(`/items/hoa_pages/${id}`, { method: "PATCH", body: JSON.stringify({ user_created: author }) });
    }
    count++;
    sort++;
    lines.push(`- ${page.slug}: ${DRY ? "would create" : "created"} (draft, ${page.visibility}, ${blocks.length} blocks, ${images.length} images)`);
  }

  console.log(`\n${lines.join("\n")}`);
  for (const n of notes) console.log(`⚠ ${n}`);
  if (!DRY) appendLog(`pages-${label}`, `\n## ${new Date().toISOString()}\n${[...lines, ...notes.map((n) => `- note: ${n}`)].join("\n")}`);
}
