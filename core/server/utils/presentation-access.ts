/**
 * Presentations (docs/spec-meeting-presentations.md): the server half of
 * `core/shared/presentations/access.ts`, and what the routes under
 * /api/org/presentations share.
 *
 *   work = whoever works the `meetings` area (requireAreaWork): admin, a
 *          manager with the grant, a helper or committee holding it
 *   view = an active member, for a published deck on a published meeting that
 *          reaches them (its audience, docs/spec-meeting-audience.md) and has
 *          started, or with the deck's `show_before_meeting` on
 *
 * The DECISION is the shared file's, pure and tested across the matrix; this
 * file fetches. No Directus policy reads or writes the three collections, so
 * every read and write here is made with the app's token, and the community
 * is in every filter: a deck of another community is a 404, never a 403.
 */
import type { H3Event } from "h3";
import { deleteFiles, readItems } from "@directus/sdk";
import { z } from "zod";
import type { ReadSpec } from "#core/server/utils/directus-graphql";
import { imageDimensions, optimizeImageBuffer } from "#core/server/utils/image-optimize";
import { storeRecordUpload, type UploadPart } from "#core/server/utils/private-uploads";
import {
  decidePresentationAccess,
  type DeckMeetingState,
  type PresentationAccess,
  type PresentationViewerHats,
} from "#core/shared/presentations/access";
import { meetingReaches, type MeetingViewer } from "#core/shared/meetings/audience";
import type { MeetingDeckRow } from "#core/shared/presentations/meeting-decks";
import { meetingViewerOf } from "#core/server/utils/meeting-audience";
import { LIVE_SLIDE_KINDS, MAX_ALT_TEXT_LENGTH, MAX_DECK_TITLE_LENGTH, MAX_SLIDE_IMAGE_BYTES, PRESENTATION_STATUSES } from "#core/shared/presentations/slides";

const DECKS = "hoa_presentations";
const SLIDES = "hoa_presentation_slides";
const LINKS = "hoa_meetings_presentations";

const idOf = (v: any): string | null => (v == null ? null : typeof v === "string" ? v : (v.id ?? null));

export const DECK_FIELDS = ["id", "organization", "title", "description", "status", "show_before_meeting", "date_created", "date_updated"] as const;
export const SLIDE_FIELDS = ["id", "presentation", "sort", "kind", "file", "width", "height", "alt_text", "live_ref"] as const;
const LINK_FIELDS = [
  "id",
  "sort",
  "hoa_presentations_id",
  "hoa_meetings_id.id",
  "hoa_meetings_id.title",
  "hoa_meetings_id.meeting_date",
  "hoa_meetings_id.is_published",
  "hoa_meetings_id.target_audience",
  "hoa_meetings_id.organization",
] as const;

/** 403 unless the caller works meetings in `orgId`. */
export function requirePresentationsWork(event: H3Event, orgId: string) {
  return requireAreaWork(event, orgId, "meetings");
}

/** Every hat the caller wears in `orgId` that the decision reads. */
export async function getPresentationHats(event: H3Event, orgId: string): Promise<PresentationViewerHats> {
  const [admin, membership, grants, helps] = await Promise.all([
    checkAdminAccess(event, orgId),
    checkMembership(event, orgId),
    getManagerGrants(event, orgId),
    getHelperAreas(event, orgId),
  ]);
  return {
    isAdmin: admin.isAdmin === true,
    isMember: membership.isMember === true,
    // Null for anyone who is not an ACTIVE manager of this org.
    hasMeetingsGrant: grants?.meetings === true,
    helpsMeetings: (helps as readonly string[]).includes("meetings"),
  };
}

// ── Reads ───────────────────────────────────────────────────────────────────

/** The list page's three reads: every deck of the community, their slides, the meetings they are on. */
export function presentationsPageSpecs(orgId: string): Record<"decks" | "slides" | "links", ReadSpec> {
  return {
    decks: { collection: DECKS, filter: { organization: { _eq: orgId } }, fields: [...DECK_FIELDS], sort: ["-date_created"], limit: -1 },
    slides: { collection: SLIDES, filter: { organization: { _eq: orgId } }, fields: ["id", "presentation", "sort", "kind", "file"], sort: ["sort"], limit: -1 },
    links: { collection: LINKS, filter: { hoa_presentations_id: { organization: { _eq: orgId } } }, fields: [...LINK_FIELDS], limit: -1 },
  };
}

/** One deck's three reads. The community is in the deck's and the slides' filters. */
export function deckSpecs(orgId: string, id: string): Record<"deck" | "slides" | "links", ReadSpec> {
  return {
    deck: { collection: DECKS, filter: { id: { _eq: id }, organization: { _eq: orgId } }, fields: [...DECK_FIELDS], limit: 1 },
    slides: { collection: SLIDES, filter: { presentation: { _eq: id }, organization: { _eq: orgId } }, fields: [...SLIDE_FIELDS], sort: ["sort"], limit: -1 },
    links: { collection: LINKS, filter: { hoa_presentations_id: { _eq: id } }, fields: [...LINK_FIELDS], limit: -1 },
  };
}

/** A live slide's first read, with the caller's role context: the deck, that one slide, the deck's meetings. */
export function liveSlideSpecs(orgId: string, id: string, slideId: string): Record<"deck" | "slide" | "links", ReadSpec> {
  return {
    deck: { collection: DECKS, filter: { id: { _eq: id }, organization: { _eq: orgId } }, fields: [...DECK_FIELDS], limit: 1 },
    slide: {
      collection: SLIDES,
      filter: { id: { _eq: slideId }, presentation: { _eq: id }, organization: { _eq: orgId } },
      fields: ["id", "kind", "live_ref"],
      limit: 1,
    },
    links: { collection: LINKS, filter: { hoa_presentations_id: { _eq: id } }, fields: [...LINK_FIELDS], limit: -1 },
  };
}

/**
 * A poll slide's second read, one batch: the decision (this community's only,
 * so a foreign id misses), its option rows and their images, its vote rows and
 * a ballot's frozen eligibility list: what `decisionResult` counts from. The
 * vote rows carry `user`; the route reduces them to counts and whether the
 * caller voted, and returns no row.
 */
export function livePollSpecs(orgId: string, pollId: string): Record<"poll" | "options" | "images" | "votes" | "eligible", ReadSpec> {
  const ofPoll = { poll: { _eq: pollId }, organization: { _eq: orgId } };
  return {
    poll: {
      collection: "hoa_polls",
      filter: { id: { _eq: pollId }, organization: { _eq: orgId } },
      fields: [
        "id", "kind", "title", "status", "options", "closes_at", "allow_multiple", "results_visibility", "weighting",
        "eligible_units", "eligible_weight", "quorum_percent", "threshold_percent", "threshold_base",
      ],
      limit: 1,
    },
    options: { collection: "hoa_poll_options", filter: ofPoll, fields: ["id", "poll", "key", "sort", "label", "summary", "tags", "cost", "cost_note"], sort: ["sort"], limit: -1 },
    images: {
      collection: "hoa_poll_options_images",
      filter: { hoa_poll_options_id: ofPoll },
      fields: ["id", "hoa_poll_options_id", "directus_files_id", "sort"],
      sort: ["sort"],
      limit: -1,
    },
    votes: { collection: "hoa_poll_votes", filter: ofPoll, fields: ["id", "option_id", "user", "unit"], limit: -1 },
    eligible: { collection: "hoa_poll_eligible_units", filter: ofPoll, fields: ["poll", "unit", "unit_number", "weight"], limit: -1 },
  };
}

export interface DeckMeeting extends DeckMeetingState {
  id: string;
  title: string | null;
  meeting_date: string | null;
  is_published: boolean;
  target_audience: string | null;
}

/** The meetings of `orgId` each deck is on, by deck id, in the junction's rows. */
export function meetingsByDeck(links: readonly any[], orgId: string): Map<string, DeckMeeting[]> {
  const out = new Map<string, DeckMeeting[]>();
  for (const link of links ?? []) {
    const deckId = idOf(link?.hoa_presentations_id);
    const m = link?.hoa_meetings_id;
    if (!deckId || !m || typeof m !== "object" || idOf(m.organization) !== orgId) continue;
    const list = out.get(deckId) ?? [];
    list.push({
      id: String(m.id),
      title: m.title ?? null,
      meeting_date: m.meeting_date ?? null,
      is_published: m.is_published === true,
      target_audience: m.target_audience ?? null,
    });
    out.set(deckId, list);
  }
  return out;
}

/** Each meeting with whether its audience reaches `viewer` (docs/spec-meeting-audience.md). */
export function withReach(meetings: readonly DeckMeeting[], viewer: MeetingViewer): DeckMeeting[] {
  return meetings.map((m) => ({ ...m, reaches: meetingReaches(m.target_audience, viewer) }));
}

/** A deck's meetings as a route returns them: the audience stays on the server. */
export function deckMeetingsOut(meetings: readonly DeckMeeting[]) {
  return meetings.map(({ target_audience: _a, reaches: _r, ...m }) => m);
}

const bySort = (a: any, b: any) => (Number(a.sort) || 0) - (Number(b.sort) || 0);

/** A slide as the routes return it. */
export function slideOut(row: any) {
  return {
    id: String(row.id),
    sort: Number(row.sort) || 0,
    kind: row.kind as string,
    file: idOf(row.file),
    width: row.width ?? null,
    height: row.height ?? null,
    alt_text: row.alt_text ?? null,
    live_ref: row.live_ref ?? null,
  };
}

/** Slides in deck order. */
export function slidesOut(rows: readonly any[]) {
  return [...(rows ?? [])].sort(bySort).map(slideOut);
}

/** A deck as the routes return it. */
export function deckOut(row: any) {
  return {
    id: String(row.id),
    title: row.title as string,
    description: row.description ?? null,
    status: row.status === "published" ? "published" : "draft",
    show_before_meeting: row.show_before_meeting === true,
    date_created: row.date_created ?? null,
    date_updated: row.date_updated ?? null,
  };
}

/** The deck `id` if it is `orgId`'s, else 404. */
export async function requireOrgDeck(orgId: string, id: string): Promise<any> {
  const rows = (await getTypedDirectus().request(
    readItems(DECKS as any, { filter: { id: { _eq: id }, organization: { _eq: orgId } }, fields: [...DECK_FIELDS], limit: 1 } as any)
  )) as any[];
  const row = rows?.[0];
  if (!row || idOf(row.organization) !== orgId) throw createError({ statusCode: 404, message: "Presentation not found" });
  return row;
}

/** A deck's slides, in order, with each image's size on disk (for the storage counter). */
export async function readDeckSlides(orgId: string, deckId: string): Promise<any[]> {
  const rows = (await getTypedDirectus().request(
    readItems(SLIDES as any, {
      filter: { presentation: { _eq: deckId }, organization: { _eq: orgId } },
      fields: ["id", "sort", "kind", "file.id", "file.filesize"],
      sort: ["sort"],
      limit: -1,
    } as any)
  )) as any[];
  return [...(rows ?? [])].sort(bySort);
}

/** The slide `slideId` if it is on deck `deckId` of `orgId`, else 404. */
export async function requireDeckSlide(orgId: string, deckId: string, slideId: string): Promise<any> {
  const rows = (await getTypedDirectus().request(
    readItems(SLIDES as any, {
      filter: { id: { _eq: slideId }, presentation: { _eq: deckId }, organization: { _eq: orgId } },
      fields: [...SLIDE_FIELDS, "file.id", "file.filesize"],
      limit: 1,
    } as any)
  )) as any[];
  const row = rows?.[0];
  if (!row) throw createError({ statusCode: 404, message: "Slide not found" });
  return row;
}

/**
 * The slides a member does not get: a live slide whose poll is still a draft
 * (a draft belongs to whoever runs polls). A poll that no longer exists stays,
 * and renders as unavailable.
 */
export async function draftPollSlideIds(orgId: string, slides: readonly any[]): Promise<Set<string>> {
  const polls = slides.filter((s) => s.kind === "poll" && s.live_ref);
  if (!polls.length) return new Set();
  const drafts = (await getTypedDirectus().request(
    readItems("hoa_polls" as any, {
      filter: { id: { _in: polls.map((s) => s.live_ref) }, organization: { _eq: orgId }, status: { _eq: "draft" } },
      fields: ["id"],
      limit: -1,
    } as any)
  )) as any[];
  const draftIds = new Set((drafts ?? []).map((p) => String(p.id)));
  return new Set(polls.filter((s) => draftIds.has(String(s.live_ref))).map((s) => String(s.id)));
}

/** What the caller may do with one deck, from its rows. */
export function deckAccess(hats: PresentationViewerHats, deck: any, meetings: readonly DeckMeetingState[], now: Date = new Date()): PresentationAccess {
  return decidePresentationAccess(hats, { status: deck?.status, show_before_meeting: deck?.show_before_meeting, meetings }, now);
}

// ── Bodies ──────────────────────────────────────────────────────────────────

const title = z.string().trim().min(1, "Title is required").max(MAX_DECK_TITLE_LENGTH, `A title is at most ${MAX_DECK_TITLE_LENGTH} characters.`);
const description = z.string().trim().max(20000).nullable().optional();

export const deckCreateBody = z.object({ title, description });

export const deckPatchBody = z
  .object({
    title: title.optional(),
    description,
    status: z.enum(PRESENTATION_STATUSES).optional(),
    show_before_meeting: z.boolean().optional(),
  })
  .refine((b) => Object.values(b).some((v) => v !== undefined), "Nothing to change.");

export const altTextBody = z.object({
  alt_text: z.string().trim().max(MAX_ALT_TEXT_LENGTH, `Alt text is at most ${MAX_ALT_TEXT_LENGTH} characters.`).nullable(),
});

/** A live slide: a live kind and the id of the record it shows. */
export const liveSlideBody = z.object({
  kind: z.enum(LIVE_SLIDE_KINDS as [string, ...string[]], { errorMap: () => ({ message: "Pick what the live slide shows." }) }),
  ref: z.string({ required_error: "Pick a poll." }).trim().uuid("Pick a poll."),
});

/** Parse with zod, 400 with the first message. */
export function parsePresentationBody<T>(schema: z.ZodType<T>, raw: unknown): T {
  const parsed = schema.safeParse(raw);
  if (!parsed.success) throw createError({ statusCode: 400, message: parsed.error.issues[0]?.message ?? "Check the presentation." });
  return parsed.data;
}

/** A router param that must be there. */
export function presentationParam(event: H3Event, name: string): string {
  const value = String(getRouterParam(event, name) ?? "").trim();
  if (!value) throw createError({ statusCode: 400, message: `${name} is required` });
  return value;
}

// ── Slide images ────────────────────────────────────────────────────────────

/**
 * Store one slide image: a JPEG, PNG or WebP, 4 MB at most, capped and
 * re-encoded (image-optimize.ts), in the community's Records › Presentations
 * folder with the `record-presentation-slide` mark, as the sender's. Until a
 * slide names it the asset proxy serves it to no one.
 */
export async function storeSlideImage(orgId: string, userId: string, part: UploadPart | undefined) {
  let stored: Buffer = part?.data ?? Buffer.alloc(0);
  const file = await storeRecordUpload(orgId, userId, part, {
    record: "slide",
    accept: ["jpeg", "png", "webp"],
    maxBytes: MAX_SLIDE_IMAGE_BYTES,
    missing: "Attach the slide image.",
    wrongKind: "A slide has to be an image (JPEG, PNG or WebP).",
    tooBig: "That image is over 4 MB. Save a smaller copy and try again.",
    fallbackName: "slide",
    prepare: async (bytes, type, filename) => {
      const optimized = await optimizeImageBuffer(bytes, type, filename);
      stored = optimized.bytes;
      return { bytes: optimized.bytes, filename: optimized.filename };
    },
  });
  const size = await imageDimensions(stored);
  await addOrgStorageUsage(orgId, stored.length);
  return { id: file.id, width: size?.width ?? null, height: size?.height ?? null, bytes: stored.length };
}

/**
 * Delete slide images whose slides are gone, and give their bytes back to the
 * community's storage counter. Best-effort: with no slide naming it a file is
 * served to no one, so a failed delete leaves an orphan, not a leak.
 */
export async function removeSlideFiles(orgId: string, files: ReadonlyArray<{ id?: string | null; filesize?: number | string | null } | string | null | undefined>): Promise<void> {
  const ids = [...new Set(files.map(idOf).filter((v): v is string => !!v))];
  if (!ids.length) return;
  try {
    await getTypedDirectus().request((deleteFiles as any)(ids));
  } catch (e: any) {
    console.error("[presentations] slide files not deleted:", e?.errors?.[0]?.message ?? e?.message ?? String(e));
    return;
  }
  const freed = files.reduce<number>((n, f) => n + (f && typeof f === "object" ? Number(f.filesize) || 0 : 0), 0);
  if (freed) await addOrgStorageUsage(orgId, -freed);
}

// ── The asset proxy's rule ──────────────────────────────────────────────────

/**
 * True or false when a slide names this file; null when none does. True for
 * whoever works meetings in the slide's community, and for a member who may
 * view its deck (file → slide → deck → the rule above).
 */
export async function mayOpenPresentationSlide(event: H3Event, fileId: string): Promise<boolean | null> {
  let slides: any[];
  try {
    slides = (await getTypedDirectus().request(
      readItems(SLIDES as any, {
        filter: { file: { _eq: fileId } },
        fields: ["id", "organization", "presentation.id", "presentation.status", "presentation.show_before_meeting", "presentation.organization"],
        limit: -1,
      } as any)
    )) as any[];
  } catch {
    slides = [];
  }
  if (!slides?.length) return null;

  const now = new Date();
  for (const slide of slides) {
    const deck = slide.presentation;
    const orgId = idOf(deck?.organization);
    // A slide whose community is not its deck's is nobody's.
    if (!deck || typeof deck !== "object" || !orgId || idOf(slide.organization) !== orgId) continue;
    const hats = await getPresentationHats(event, orgId);
    if (deckAccess(hats, deck, [], now).canWork) return true;
    if (!hats.isMember || deck.status !== "published") continue;
    const [links, role] = await Promise.all([
      getTypedDirectus().request(
        readItems(LINKS as any, { filter: { hoa_presentations_id: { _eq: deck.id } }, fields: [...LINK_FIELDS], limit: -1 } as any)
      ) as Promise<any[]>,
      getRoleContext(event, orgId),
    ]);
    const meetings = withReach(meetingsByDeck(links, orgId).get(String(deck.id)) ?? [], meetingViewerOf(role.context));
    if (deckAccess(hats, deck, meetings, now).canView) return true;
  }
  return false;
}

// ── A meeting's decks ───────────────────────────────────────────────────────

/**
 * The PUT's reads, one batch: the meeting, the decks it names (this
 * community's only; no read when it names none), and its rows now.
 */
export function meetingDeckWriteSpecs(orgId: string, meetingId: string, ids: readonly string[]): Record<string, ReadSpec> {
  return {
    meeting: { collection: "hoa_meetings", filter: { id: { _eq: meetingId }, organization: { _eq: orgId } }, fields: ["id", "organization"], limit: 1 },
    ...(ids.length
      ? { decks: { collection: DECKS, filter: { id: { _in: [...ids] }, organization: { _eq: orgId } }, fields: ["id", "organization"], limit: -1 } }
      : {}),
    links: { collection: LINKS, filter: { hoa_meetings_id: { _eq: meetingId } }, fields: ["id", "sort", "hoa_presentations_id"], limit: -1 },
  };
}

/**
 * The member meetings page's decks, in the same batch as the meetings
 * (GET /api/org/meetings/mine?with=presentations): every junction row of a
 * published meeting of `orgId` whose deck is this community's, and the
 * community's slides (for the counts). Who gets which is `meetingDecksFor`.
 */
export function memberMeetingDeckSpecs(orgId: string): Record<"deckLinks" | "deckSlides", ReadSpec> {
  return {
    deckLinks: {
      collection: LINKS,
      filter: {
        hoa_meetings_id: { organization: { _eq: orgId }, is_published: { _eq: true } },
        hoa_presentations_id: { organization: { _eq: orgId } },
      },
      fields: [
        "id",
        "sort",
        "hoa_meetings_id.id",
        "hoa_meetings_id.meeting_date",
        "hoa_meetings_id.is_published",
        "hoa_meetings_id.target_audience",
        "hoa_presentations_id.id",
        "hoa_presentations_id.title",
        "hoa_presentations_id.status",
        "hoa_presentations_id.show_before_meeting",
      ],
      limit: -1,
    },
    deckSlides: { collection: SLIDES, filter: { organization: { _eq: orgId } }, fields: ["id", "presentation"], limit: -1 },
  };
}

/** The junction rows of the member read, with the access rule's view of each meeting. */
export function memberDeckRows(links: readonly any[], viewer: MeetingViewer): MeetingDeckRow[] {
  const out: MeetingDeckRow[] = [];
  for (const link of links ?? []) {
    const m = link?.hoa_meetings_id;
    const d = link?.hoa_presentations_id;
    if (!m || typeof m !== "object" || !d || typeof d !== "object") continue;
    out.push({
      meetingId: String(m.id),
      sort: link.sort ?? null,
      deck: { id: String(d.id), title: d.title ?? "Untitled", status: d.status, show_before_meeting: d.show_before_meeting },
      meeting: { is_published: m.is_published, meeting_date: m.meeting_date ?? null, reaches: meetingReaches(m.target_audience, viewer) },
    });
  }
  return out;
}

/** Slides per deck. */
export function slideCountsOf(slides: readonly any[]): Map<string, number> {
  const counts = new Map<string, number>();
  for (const s of slides ?? []) {
    const deckId = idOf(s?.presentation);
    if (deckId) counts.set(deckId, (counts.get(deckId) ?? 0) + 1);
  }
  return counts;
}
