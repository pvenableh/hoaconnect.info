/**
 * Decks, slides and meetings for the presentations tests
 * (docs/spec-meeting-presentations.md), on the in-memory Directus of
 * responsibilities-db.ts.
 */
import { ID, ORG, OTHER, PERSONAS, seed, uuid, type Db, type Who } from "./responsibilities-db";

export const SLIDE_MARK = "record-presentation-slide";

export const M = { started: uuid(2001), upcoming: uuid(2002), hidden: uuid(2003), undated: uuid(2004), theirs: uuid(2005) };
export const D = {
  /** Published, on a published meeting that has started. */
  open: uuid(2101),
  draft: uuid(2102),
  /** Published, on a published meeting that has not started; switch off. */
  early: uuid(2103),
  /** The same, with `show_before_meeting` on. */
  earlyOn: uuid(2104),
  /** Published, attached to nothing. */
  loose: uuid(2105),
  /** Published, on an unpublished meeting. */
  onHidden: uuid(2106),
  theirs: uuid(2107),
};
export const S = { a: uuid(2201), b: uuid(2202), draftPoll: uuid(2203), openPoll: uuid(2204), gonePoll: uuid(2205), draft: uuid(2206), early: uuid(2207), earlyOn: uuid(2208), theirs: uuid(2209) };
export const F = { a: uuid(2301), b: uuid(2302), draft: uuid(2303), early: uuid(2304), earlyOn: uuid(2305), theirs: uuid(2306), unnamed: uuid(2307) };
export const POLL = { draft: uuid(2401), open: uuid(2402), gone: uuid(2499) };

export const WHO = {
  admin: PERSONAS.admin,
  manager: { ...PERSONAS.manager, grants: { meetings: true } } as Who,
  plainManager: { ...PERSONAS.manager, memberId: null, grants: { projects: true } } as Who,
  helper: { ...PERSONAS.owner, helps: ["meetings"] } as Who,
  board: PERSONAS.board,
  member: PERSONAS.owner,
  outsider: PERSONAS.outsider,
  nobody: PERSONAS.nobody,
};

const image = (id: string, filesize = 1000) => ({ id, type: "image/jpeg", description: SLIDE_MARK, filename_download: "slide.jpg", filesize });
const deck = (id: string, organization: string, status: string, title: string, over: Record<string, unknown> = {}) => ({
  id,
  organization,
  status,
  title,
  description: null,
  show_before_meeting: false,
  date_created: "2026-12-01T00:00:00Z",
  date_updated: null,
  ...over,
});
const slide = (id: string, presentation: string, sort: number, file: string | null, over: Record<string, unknown> = {}) => ({
  id,
  presentation,
  organization: presentation === D.theirs ? OTHER : ORG,
  sort,
  kind: "image",
  file,
  width: 1920,
  height: 1080,
  alt_text: null,
  live_ref: null,
  ...over,
});

export function presentationsDb(): Db {
  const base = seed();
  return {
    ...base,
    directus_files: [...base.directus_files!, image(F.a), image(F.b, 2000), image(F.draft), image(F.early), image(F.earlyOn), image(F.theirs), image(F.unnamed)],
    hoa_meetings: [
      { id: M.started, organization: ORG, title: "November board", meeting_date: "2020-11-01T18:00:00Z", is_published: true },
      { id: M.upcoming, organization: ORG, title: "Annual", meeting_date: "2999-01-01T18:00:00Z", is_published: true },
      { id: M.hidden, organization: ORG, title: "Executive session", meeting_date: "2020-10-01T18:00:00Z", is_published: false },
      { id: M.undated, organization: ORG, title: "To be scheduled", meeting_date: null, is_published: true },
      { id: M.theirs, organization: OTHER, title: "Theirs", meeting_date: "2020-11-01T18:00:00Z", is_published: true },
    ],
    hoa_polls: [
      { id: POLL.draft, organization: ORG, title: "Paint colour", status: "draft" },
      { id: POLL.open, organization: ORG, title: "Pool hours", status: "open" },
    ],
    hoa_presentations: [
      deck(D.open, ORG, "published", "Budget 2027", { date_created: "2026-12-02T00:00:00Z" }),
      deck(D.draft, ORG, "draft", "Roof options"),
      deck(D.early, ORG, "published", "Annual report"),
      deck(D.earlyOn, ORG, "published", "Annual agenda", { show_before_meeting: true }),
      deck(D.loose, ORG, "published", "Loose"),
      deck(D.onHidden, ORG, "published", "Executive"),
      deck(D.theirs, OTHER, "published", "Theirs"),
    ],
    hoa_presentation_slides: [
      // Stored out of order: the routes sort.
      slide(S.b, D.open, 2, F.b, { alt_text: "Reserve chart" }),
      slide(S.a, D.open, 1, F.a),
      slide(S.draftPoll, D.open, 3, null, { kind: "poll", live_ref: POLL.draft, width: null, height: null }),
      slide(S.openPoll, D.open, 4, null, { kind: "poll", live_ref: POLL.open, width: null, height: null }),
      slide(S.gonePoll, D.open, 5, null, { kind: "poll", live_ref: POLL.gone, width: null, height: null }),
      slide(S.draft, D.draft, 1, F.draft),
      slide(S.early, D.early, 1, F.early),
      slide(S.earlyOn, D.earlyOn, 1, F.earlyOn),
      slide(S.theirs, D.theirs, 1, F.theirs),
    ],
    hoa_meetings_presentations: [
      { id: uuid(2501), hoa_meetings_id: M.started, hoa_presentations_id: D.open, sort: 1 },
      { id: uuid(2502), hoa_meetings_id: M.hidden, hoa_presentations_id: D.open, sort: 1 },
      { id: uuid(2503), hoa_meetings_id: M.started, hoa_presentations_id: D.draft, sort: 2 },
      { id: uuid(2504), hoa_meetings_id: M.upcoming, hoa_presentations_id: D.early, sort: 1 },
      { id: uuid(2505), hoa_meetings_id: M.upcoming, hoa_presentations_id: D.earlyOn, sort: 2 },
      { id: uuid(2506), hoa_meetings_id: M.hidden, hoa_presentations_id: D.onHidden, sort: 2 },
      { id: uuid(2507), hoa_meetings_id: M.theirs, hoa_presentations_id: D.theirs, sort: 1 },
      { id: uuid(2508), hoa_meetings_id: M.undated, hoa_presentations_id: D.early, sort: 1 },
    ],
  };
}

/** requireAreaWork as manager-access.ts decides it, on the personas. */
export function areaGate(state: { who: Who }) {
  return async (_e: unknown, _orgId: string, key: string) => {
    const who = state.who;
    if (who.admin) return { via: "admin" };
    if (who.grants?.[key] === true) return { via: "manager" };
    if ((who.helps ?? []).includes(key)) return { via: "helper" };
    throw Object.assign(new Error(`Not authorized for this action (${key})`), { statusCode: 403 });
  };
}

export { ID, ORG, OTHER };
