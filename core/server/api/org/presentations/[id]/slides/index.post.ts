/**
 * POST /api/org/presentations/:id/slides — multipart: `orgId`, `file` (one
 * JPEG, PNG or WebP, 4 MB at most), optional `alt_text`. Stores the image as
 * a record file (Records › Presentations, capped and re-encoded) and adds it
 * as an image slide at the end of the deck. One image per request: a PDF
 * import and a multi-select upload both send their pages one at a time.
 * Admin, the `meetings` grant, or a helper or committee holding it; 404 for a
 * deck of another community; refused past 200 slides.
 */
import { createItem } from "@directus/sdk";
import {
  presentationParam,
  readDeckSlides,
  removeSlideFiles,
  requireOrgDeck,
  requirePresentationsWork,
  slideOut,
  storeSlideImage,
} from "#core/server/utils/presentation-access";
import { MAX_ALT_TEXT_LENGTH, MAX_SLIDES_PER_DECK } from "#core/shared/presentations/slides";

export default defineEventHandler(async (event) => {
  const { userId } = await requireAuthenticatedUser(event);
  const parts = (await readMultipartFormData(event)) ?? [];
  const field = (name: string) => parts.find((p) => p.name === name && !p.filename)?.data.toString("utf8").trim() ?? "";
  const orgId = field("orgId");
  if (!orgId) throw createError({ statusCode: 400, message: "orgId is required" });
  const id = presentationParam(event, "id");
  await requirePresentationsWork(event, orgId);

  const altText = field("alt_text");
  if (altText.length > MAX_ALT_TEXT_LENGTH) throw createError({ statusCode: 400, message: `Alt text is at most ${MAX_ALT_TEXT_LENGTH} characters.` });
  await requireOrgDeck(orgId, id);
  const slides = await readDeckSlides(orgId, id);
  if (slides.length >= MAX_SLIDES_PER_DECK) {
    throw createError({ statusCode: 400, message: `A presentation holds at most ${MAX_SLIDES_PER_DECK} slides.` });
  }

  const image = await storeSlideImage(orgId, userId, parts.find((p) => p.name === "file" && p.filename));
  const sort = slides.reduce((max, s) => Math.max(max, Number(s.sort) || 0), 0) + 1;
  try {
    const created: any = await getTypedDirectus().request(
      createItem("hoa_presentation_slides" as any, {
        presentation: id,
        organization: orgId,
        sort,
        kind: "image",
        file: image.id,
        width: image.width,
        height: image.height,
        alt_text: altText || null,
        live_ref: null,
      } as any)
    );
    return { slide: slideOut(created) };
  } catch (e) {
    // No slide names the file, so nothing would ever show or remove it.
    await removeSlideFiles(orgId, [{ id: image.id, filesize: image.bytes }]);
    throw e;
  }
});
