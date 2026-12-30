/**
 * The demo community's Pages (docs/spec-pages.md, Build order 5): three pages
 * on Harborview Lofts that show the whole block.
 *
 *   about-the-building  public, published, on the landing's site menu (icon
 *                       building-2): an intro, a content block with a photo
 *                       and an FAQ. Its cover and the photo are one
 *                       `record-page` file, served to visitors by the public
 *                       page-file route.
 *   garage-renovation   members, published, pinned (icon hammer): content and
 *                       FAQ, then every live block: the open "Add a bike
 *                       room?" decision, an owners-only decision (absent for a
 *                       tenant), the ideas board filtered to "Building and
 *                       grounds", the Financials documents and the garage map
 *                       from ./spaces.ts.
 *   board-handbook      board, draft: what only editors see until it is
 *                       published.
 *
 * Two parts, as ./spaces.ts:
 *
 *   planDemoPages()  — pure. Every row, with fixed ids (UUIDv5 in the spaces
 *                      namespace, `demo-page:` names) and fixed block ids, so
 *                      a re-run finds what it wrote. The records the live
 *                      blocks name are looked up by the caller and passed in.
 *   seedDemoPages()  — makes the demo community's pages exactly the plan:
 *                      removes every page the plan does not name (visitors'
 *                      pages, the ones a walk made by hand) with the
 *                      record-page files only they named, puts back what was
 *                      changed, writes what is missing. The photo is the demo's
 *                      hero photo re-encoded by Directus, stored as the files
 *                      route stores one: Records › Pages, the `record-page`
 *                      mark, uploaded by the demo admin, counted in storage.
 *
 * Refuses a community that is not a demo. Nothing here notifies anyone.
 */
import { cropPhoto, type PhotoCrop } from "./photo-crop";
import { normalizePageBlocks, pageBlockFileIds } from "../pages/blocks";
import { RECORD_FILE_MARKS } from "../records/files";
import { categorySeedName } from "../ideas/records";
import { ideaCategorySeedId } from "../../server/utils/idea-ids";
import { spaceUuid } from "../../server/utils/space-ids";
import { demoSpaceMapId } from "./spaces";
import { DEMO_OWNERS_POLL_TITLE, DEMO_BIKE_ROOM_POLL_TITLE, type ScenarioCtx } from "./scenario";

const DAY = 86_400_000;

export type DemoPageKey = "about" | "garage" | "board";

/** Each page's address. Never rename one: the landing menu and the dock link to it. */
export const DEMO_PAGE_SLUGS: Readonly<Record<DemoPageKey, string>> = {
  about: "about-the-building",
  garage: "garage-renovation",
  board: "board-handbook",
};

export const demoPageId = (orgId: string, key: DemoPageKey) => spaceUuid(`demo-page:${orgId}:${key}`);

/** The records the garage page's live blocks name; null when the demo has none (the block then renders nothing). */
export interface DemoPageRefs {
  readonly bikeRoomPoll: string | null;
  readonly ownersPoll: string | null;
  readonly ideasCategory: string | null;
  readonly documentsCategory: string | null;
  readonly garageMap: string | null;
}

export interface DemoPagesPlan {
  readonly pages: Record<string, any>[];
}

/** The rows of the demo's pages. `photo` is the record-page file for the About page (cover and block photo), when there is one. */
export function planDemoPages(input: { orgId: string; adminUserId: string; now: Date; refs: DemoPageRefs; photo: string | null }): DemoPagesPlan {
  const { orgId, refs, photo } = input;
  const publishedAt = (days: number) => {
    const d = new Date(input.now.getTime() - days * DAY);
    d.setUTCHours(9, 0, 0, 0);
    return d.toISOString();
  };

  // The About page (redesigned 2026-12-18): the story with the building in
  // numbers under it, what living here is like, the shared rooms with their
  // hours, a past vote and the two floor plans. Every section carries a label.
  const about = [
    { id: "demo_about_banner", type: "banner", enabled: true, eyebrow: "Harbour district", tagline: "Home on the water" },
    {
      id: "demo_about_story",
      type: "content",
      enabled: true,
      layout: "text-image",
      number_label: "01",
      category: "The building",
      title: "Built in 1928, restored in 2019",
      body: "Harborview Lofts began as a sailmaker's warehouse on the harbour. The brick walls, timber beams and tall steel windows are the originals; the 2019 restoration added a lift, a roof garden and a bike room.\n\nToday it holds 48 lofts on six floors, run by the residents' own board.",
      images: photo ? [{ file: photo, caption_title: "The harbour front", fit: "cover" }] : [],
      show_in_menu: false,
    },
    {
      id: "demo_about_numbers",
      type: "content",
      enabled: true,
      layout: "stats",
      continues: true,
      stats: [
        { value: "1928", label: "Built as a sail loft" },
        { value: "48", label: "Lofts" },
        { value: "6", label: "Floors" },
        { value: "2019", label: "Restored" },
      ],
      show_in_menu: false,
    },
    {
      id: "demo_about_faq",
      type: "faq",
      enabled: true,
      number_label: "02",
      category: "Good to know",
      title: "About living here",
      items: [
        { question: "Are pets allowed?", answer: "Yes: cats and dogs, two per home. Dogs stay on a lead in the lobby and the lift." },
        { question: "Who runs the building?", answer: "An elected board of five residents, with a management company for day-to-day work. Board meetings are open to every resident." },
        { question: "Is there parking?", answer: "Every loft can rent a bay in the garage on P1. Ask the front desk about the waiting list." },
        { question: "Can I rent out my loft?", answer: "Yes, for a year at a time or longer. Short stays of under 30 days are not allowed." },
      ],
    },
  ];

  about.push(
    {
      id: "demo_about_rooms",
      type: "info_cards",
      enabled: true,
      number_label: "03",
      category: "Shared rooms",
      title: "Downstairs and up top",
      columns: 3,
      items: [
        { label: "Ground floor", title: "Bike room", value: "24 hours", text: "Open day and night with your building key." },
        { label: "Lobby", title: "Front desk", value: "7am–11pm", text: "Parcels, keys and visitors." },
        { label: "Roof", title: "Garden", value: "8am–10pm", text: "Bookable for small gatherings." },
      ],
    } as any,
    {
      id: "demo_about_colours",
      type: "option_cards",
      enabled: true,
      number_label: "04",
      category: "Past votes",
      title: "The front door colour",
      body: "Owners chose the colour of the new front doors in spring 2024: 31 of 48 homes voted.",
      options: [
        { eyebrow: "Option 1", title: "Harbour blue", chips: ["Matches the shutters", "23 votes"], selected: true },
        { eyebrow: "Option 2", title: "Oxblood", chips: ["Original 1928 colour", "8 votes"] },
      ],
      vote: { email: "board@example.com", subject: "Front door", closed: true },
    } as any,
    {
      id: "demo_about_homes",
      type: "compare",
      enabled: true,
      number_label: "05",
      category: "The lofts",
      title: "Two floor plans",
      columns: ["Studio loft", "Corner loft"],
      rows: [
        { label: "Size", cells: [{ text: "640 sq ft" }, { text: "1,100 sq ft" }] },
        { label: "Bedrooms", cells: [{ text: "Open plan" }, { text: "Two" }] },
        { label: "Ceilings", cells: [{ text: "12 ft" }, { text: "14 ft" }] },
        { label: "Harbour view", cells: [{ text: "Partial", tone: "warn" }, { text: "Full", tone: "good" }] },
      ],
    } as any,
  );

  const garage = [
    {
      id: "demo_garage_work",
      type: "content",
      enabled: true,
      layout: "text-image",
      title: "What the work involves",
      body: "New waterproofing on P1 and P2, new lighting and a repainted deck. Work runs level by level from March to June, so one level is always open.",
      show_in_menu: false,
    },
    {
      id: "demo_garage_faq",
      type: "faq",
      enabled: true,
      title: "Parking during the work",
      items: [
        { question: "Where do I park during the work?", answer: "P2 stays open while P1 is closed, then the other way round." },
        { question: "Will my bay number change?", answer: "No. You go back to the same bay when your level reopens." },
      ],
    },
    { id: "demo_garage_bikes", type: "decision", enabled: true, heading: "Should part of P1 become a bike room?", pollId: refs.bikeRoomPoll },
    { id: "demo_garage_reserve", type: "decision", enabled: true, heading: "For owners: paying for the waterproofing", pollId: refs.ownersPoll },
    { id: "demo_garage_ideas", type: "ideas", enabled: true, heading: "Ideas for the building", categoryId: refs.ideasCategory, limit: 6, sort: "supported" },
    { id: "demo_garage_documents", type: "documents", enabled: true, heading: "Budget and reserves", categoryId: refs.documentsCategory, folderId: null, limit: 6 },
    { id: "demo_garage_map", type: "space_map", enabled: true, heading: "Your bay on P1", mapId: refs.garageMap },
  ];

  const board = [
    {
      id: "demo_board_notes",
      type: "content",
      enabled: true,
      layout: "text-image",
      title: "How the board works",
      body: "Meetings are on the second Tuesday of the month. Spending over $2,500 needs two board votes; anything from the reserves goes to the owners.",
      show_in_menu: false,
    },
  ];

  const row = (key: DemoPageKey, sort: number, f: { title: string; intro: string | null; visibility: string; status: string; nav_slot: string; nav_icon: string | null; blocks: unknown[]; cover?: string | null; days?: number }) => ({
    id: demoPageId(orgId, key),
    organization: orgId,
    slug: DEMO_PAGE_SLUGS[key],
    title: f.title,
    intro: f.intro,
    cover: f.cover ?? null,
    visibility: f.visibility,
    status: f.status,
    nav_slot: f.nav_slot,
    nav_icon: f.nav_icon,
    blocks: normalizePageBlocks(f.blocks, { visibility: f.visibility }),
    sort,
    published_at: f.status === "published" ? publishedAt(f.days ?? 14) : null,
    user_created: input.adminUserId,
  });

  return {
    pages: [
      row("about", 1, { title: "About the building", intro: "A converted 1928 warehouse on the harbour, home to 48 lofts.", visibility: "public", status: "published", nav_slot: "public_menu", nav_icon: "building-2", blocks: about, cover: photo, days: 30 }),
      row("garage", 2, { title: "Garage renovation", intro: "What changes in the garage this spring, and what you can weigh in on.", visibility: "members", status: "published", nav_slot: "pinned", nav_icon: "hammer", blocks: garage, days: 7 }),
      row("board", 3, { title: "Board handbook", intro: "Notes for board members. A draft: residents don't see it.", visibility: "board", status: "draft", nav_slot: "pages", nav_icon: "book-open", blocks: board }),
    ],
  };
}

// ── Writing ──────────────────────────────────────────────────────────────────

export interface DemoPagesCtx extends ScenarioCtx {
  /** Bytes of a Directus endpoint (the hero photo, re-encoded), as the Ideas seed reads them. */
  bytes: (endpoint: string) => Promise<Uint8Array>;
}

type Dx = (endpoint: string, options?: RequestInit) => Promise<any>;

const qs = (o: Record<string, any>) =>
  "?" + Object.entries(o).map(([k, v]) => `${k}=${encodeURIComponent(typeof v === "string" ? v : JSON.stringify(v))}`).join("&");

const refOf = (v: unknown): string | null => (v && typeof v === "object" ? ((v as any).id ?? null) : ((v as string | null) ?? null));

/** JSON with sorted keys: a jsonb column hands keys back in its own order. */
export function canonicalJson(v: unknown): string {
  if (Array.isArray(v)) return `[${v.map(canonicalJson).join(",")}]`;
  if (v && typeof v === "object")
    return `{${Object.keys(v as object)
      .filter((k) => (v as any)[k] !== undefined)
      .sort()
      .map((k) => `${JSON.stringify(k)}:${canonicalJson((v as any)[k])}`)
      .join(",")}}`;
  return JSON.stringify(v ?? null);
}

const PAGE_KEYS = ["title", "slug", "intro", "cover", "visibility", "status", "nav_slot", "nav_icon", "blocks", "sort", "user_created"];

function samePageValue(key: string, a: unknown, b: unknown): boolean {
  if (key === "blocks") return canonicalJson(a ?? []) === canonicalJson(b ?? []);
  return (refOf(a) ?? null) === (refOf(b) ?? null);
}

/** The photo: the hero photo cropped to a page cover, as a JPEG (cropPhoto). */
const PHOTO_CROP: PhotoCrop = { width: 1600, height: 900 };

/** Make the demo community's pages exactly the plan. Throws on anything it cannot do; the caller logs and goes on. */
export async function seedDemoPages(c: DemoPagesCtx, t: { orgId: string; adminUserId: string; heroImageId: string | null }): Promise<void> {
  const { dx, findOne, dry, log } = c;
  const say = (m: string) => log(`  ${dry ? "(dry) " : ""}${m}`);
  const mut = async (label: string, method: "POST" | "PATCH" | "DELETE", endpoint: string, body?: unknown) => {
    say(label);
    if (dry) return null;
    return dx(endpoint, { method, ...(body === undefined ? {} : { body: JSON.stringify(body) }) });
  };
  const list = async (collection: string, filter: Record<string, any>, fields: string): Promise<any[]> =>
    (await dx(`/items/${collection}${qs({ filter, fields, limit: -1 })}`))?.data ?? [];

  log("  Pages:");
  try {
    await dx(`/fields/hoa_pages/blocks`);
  } catch {
    log("  Pages skipped: hoa_pages does not exist here (pnpm create:pages).");
    return;
  }
  const orgRow = (await dx(`/items/hoa_organizations/${t.orgId}${qs({ fields: "id,is_demo,folder" })}`))?.data;
  if (!orgRow || orgRow.is_demo !== true) throw new Error(`Refusing to seed pages on ${t.orgId}: not a demo org`);
  const org = { organization: { _eq: t.orgId } };

  // ── The records the live blocks name ──
  const poll = async (title: string) => (await findOne("hoa_polls", { ...org, title: { _eq: title } }, "id"))?.id ?? null;
  const ideasCategory = ideaCategorySeedId(categorySeedName(t.orgId, "building"));
  const garageMap = demoSpaceMapId(t.orgId, "garage");
  const refs: DemoPageRefs = {
    bikeRoomPoll: await poll(DEMO_BIKE_ROOM_POLL_TITLE),
    ownersPoll: await poll(DEMO_OWNERS_POLL_TITLE),
    ideasCategory: (await list("hoa_idea_categories", { id: { _eq: ideasCategory } }, "id")).length ? ideasCategory : null,
    documentsCategory: (await findOne("hoa_document_categories", { ...org, slug: { _eq: "financials" } }, "id"))?.id ?? null,
    garageMap: (await list("hoa_space_maps", { id: { _eq: garageMap } }, "id")).length ? garageMap : null,
  };
  for (const [k, v] of Object.entries(refs)) if (!v) log(`  – no ${k} here: its block renders nothing`);

  // ── What is there ──
  const have = await list("hoa_pages", org, `id,published_at,${PAGE_KEYS.join(",")}`);
  const aboutId = demoPageId(t.orgId, "about");
  const haveAbout = have.find((p) => String(p.id) === aboutId);

  // The photo: kept when the About page already names a record-page file of this community's, else stored.
  let photo: string | null = null;
  const coverId = refOf(haveAbout?.cover);
  if (coverId) {
    const file = (await dx(`/files/${coverId}${qs({ fields: "id,description" })}`).catch(() => null))?.data;
    if (file?.description === RECORD_FILE_MARKS.page) photo = coverId;
  }
  if (!photo && t.heroImageId) {
    if (dry) say("files: store the About page's photo (record-page)");
    else photo = await storePhoto(c, orgRow, t, t.heroImageId);
  }

  const plan = planDemoPages({ orgId: t.orgId, adminUserId: t.adminUserId, now: c.now, refs, photo });
  const want = new Map(plan.pages.map((p) => [String(p.id), p]));

  // ── Remove what the plan does not name, with the files only they named ──
  const extra = have.filter((p) => !want.has(String(p.id)));
  if (extra.length) {
    await mut(`hoa_pages: remove ${extra.length} not in the demo (${extra.map((p) => p.slug).join(", ")})`, "DELETE", "/items/hoa_pages", extra.map((p) => String(p.id)));
    const kept = new Set(plan.pages.flatMap((p) => [refOf(p.cover), ...pageBlockFileIds(p.blocks)]).filter(Boolean) as string[]);
    const named = (p: any) => [refOf(p.cover), ...pageBlockFileIds(normalizePageBlocks(p.blocks))].filter((f): f is string => !!f);
    const orphans = [...new Set(extra.flatMap(named))].filter((f) => !kept.has(f));
    if (orphans.length && !dry) await removePageFiles(dx, t.orgId, orphans);
  }
  // The About page's old photo, when a new one replaced it.
  if (coverId && photo && coverId !== photo && !dry) await removePageFiles(dx, t.orgId, [coverId]);

  // ── Write the plan ──
  const byId = new Map(have.map((p) => [String(p.id), p]));
  for (const p of plan.pages) {
    const h = byId.get(String(p.id));
    if (!h) {
      const { user_created, ...fields } = p;
      await mut(`hoa_pages: ${p.title} (${p.visibility}, ${p.status}, ${p.nav_slot})`, "POST", "/items/hoa_pages", fields);
      // App-token creates are authored as the token's user: the author goes in a second write.
      if (!dry) await dx(`/items/hoa_pages/${p.id}`, { method: "PATCH", body: JSON.stringify({ user_created }) });
      continue;
    }
    const patch: Record<string, any> = Object.fromEntries(PAGE_KEYS.filter((k) => !samePageValue(k, h[k], p[k])).map((k) => [k, p[k]]));
    // First publish: kept once set, as the PATCH route keeps it.
    if (p.published_at && !h.published_at) patch.published_at = p.published_at;
    if (Object.keys(patch).length) await mut(`hoa_pages: put back ${p.title} (${Object.keys(patch).join(", ")})`, "PATCH", `/items/hoa_pages/${p.id}`, patch);
  }
  log(`  pages: ${plan.pages.map((p) => `${p.slug} (${p.visibility}, ${p.status})`).join(", ")}`);
}

/** Store the photo as POST /api/org/pages/:id/files does: Records › Pages, the record-page mark, the demo admin's upload, counted in storage. */
async function storePhoto(c: DemoPagesCtx, orgRow: any, t: { orgId: string; adminUserId: string }, heroImageId: string): Promise<string> {
  const bytes = await cropPhoto(await c.bytes(`/assets/${heroImageId}`), PHOTO_CROP);
  const folder = await pagesFolder(c.dx, orgRow);
  const form = new FormData();
  form.append("title", "page-image");
  form.append("description", RECORD_FILE_MARKS.page);
  if (folder) form.append("folder", folder);
  form.append("file", new Blob([new Uint8Array(bytes)], { type: "image/jpeg" }), "page-image.jpg");
  const fileId = (await c.dx("/files", { method: "POST", body: form }))?.data?.id;
  if (!fileId) throw new Error("page photo upload returned no id");
  await c.dx(`/files/${fileId}`, { method: "PATCH", body: JSON.stringify({ uploaded_by: t.adminUserId }) });
  await addStorage(c.dx, t.orgId, bytes.byteLength);
  c.log(`  files: About page photo stored (${Math.round(bytes.byteLength / 1024)} KB)`);
  return String(fileId);
}

async function addStorage(dx: Dx, orgId: string, delta: number): Promise<void> {
  if (!delta) return;
  const fresh = (await dx(`/items/hoa_organizations/${orgId}${qs({ fields: "storage_used_bytes" })}`))?.data;
  await dx(`/items/hoa_organizations/${orgId}`, { method: "PATCH", body: JSON.stringify({ storage_used_bytes: Math.max(0, (Number(fresh?.storage_used_bytes) || 0) + delta) }) });
}

/** Delete record-page files (only those: a page could name another mark by hand) and give their bytes back. Best-effort. */
async function removePageFiles(dx: Dx, orgId: string, ids: string[]): Promise<void> {
  try {
    const rows: any[] = (await dx(`/files${qs({ filter: { id: { _in: ids }, description: { _eq: RECORD_FILE_MARKS.page } }, fields: "id,filesize", limit: -1 })}`))?.data ?? [];
    if (!rows.length) return;
    await dx("/files", { method: "DELETE", body: JSON.stringify(rows.map((r) => String(r.id))) });
    await addStorage(dx, orgId, -rows.reduce((n, f) => n + (Number(f.filesize) || 0), 0));
  } catch {
    /* a file no page names is served to no one */
  }
}

/** The community's Records › Pages folder (STORAGE_TREE), made if missing. Null: the community has no root folder. */
async function pagesFolder(dx: Dx, orgRow: any): Promise<string | null> {
  const root = typeof orgRow.folder === "string" ? orgRow.folder : (orgRow.folder?.id ?? null);
  if (!root) return null;
  const child = async (parent: string, name: string): Promise<string> => {
    const found = ((await dx(`/folders${qs({ filter: { parent: { _eq: parent } }, fields: "id,name", limit: -1 })}`))?.data ?? []).find(
      (f: any) => String(f.name).toLowerCase() === name.toLowerCase()
    );
    if (found) return found.id;
    return (await dx("/folders", { method: "POST", body: JSON.stringify({ name, parent }) }))?.data?.id;
  };
  return child(await child(root, "Records"), "Pages");
}
