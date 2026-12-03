/**
 * GET /api/org/presentations?orgId= — every deck of the community for the
 * meetings work page: title, status, slide count, the first slide, and the
 * meetings it is attached to. One request with the caller's access snapshot.
 * Admin, the `meetings` grant, or a helper or committee holding it
 * (core/server/utils/presentation-access.ts).
 */
import { readForArea, requireOrgId } from "#core/server/utils/area-reads";
import { deckOut, meetingsByDeck, presentationsPageSpecs, slidesOut } from "#core/server/utils/presentation-access";

export default defineEventHandler(async (event) => {
  const orgId = requireOrgId(getQuery(event).orgId);
  const { rows } = await readForArea(event, orgId, "meetings", presentationsPageSpecs(orgId));

  const slides = new Map<string, ReturnType<typeof slidesOut>>();
  for (const row of rows.slides ?? []) {
    const deckId = typeof row.presentation === "string" ? row.presentation : row.presentation?.id;
    if (deckId) slides.set(deckId, [...(slides.get(deckId) ?? []), ...slidesOut([row])]);
  }
  const meetings = meetingsByDeck(rows.links, orgId);

  const presentations = [...(rows.decks ?? [])]
    .sort((a, b) => String(b.date_created ?? "").localeCompare(String(a.date_created ?? "")))
    .map((deck) => {
      const own = [...(slides.get(String(deck.id)) ?? [])].sort((a, b) => a.sort - b.sort);
      const first = own[0];
      return {
        ...deckOut(deck),
        slideCount: own.length,
        firstSlide: first ? { id: first.id, kind: first.kind, file: first.file } : null,
        meetings: meetings.get(String(deck.id)) ?? [],
      };
    });
  return { presentations };
});
