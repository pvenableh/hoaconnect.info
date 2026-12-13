/**
 * POST /api/org/past-books/review `{ orgId, year, rowIds? }` — Review with the
 * Assistant (docs/plan-past-books-worksheet.md §2.2a, docs/spec-past-books.md
 * §13, PB.8a). The assistant reads the chosen rows (or the year's rows not yet
 * labelled), the homes and their owners, the funds and the past rates, and
 * answers a suggestion for each row it can explain, with its reason, plus
 * things to look at. Writes nothing: the person accepts, edits or rejects,
 * and accepting is `lines/bulk` with the answered lines, which keep
 * `suggested_from: assistant` and the reason.
 *
 * Nothing sent holds an account, card, routing, reference or check number, or
 * an id (`reviewPayload`).
 *
 * Who: admins, the Treasurer and the Secretary (`records:keep`, "ask" in §11), then payments or
 * funds, then the assistant (`requireAiAccess`: the feature switch, the
 * community's audience, the person's own setting and their monthly cap), then
 * the community's AI credits.
 */
import { bankOrgId } from "#core/server/utils/bank";
import { pastBooksGate, refusePast } from "#core/server/utils/past-books";
import { answerReview, prepareReview, reviewPastRows, reviewSpecs } from "#core/server/utils/past-review";

export default defineEventHandler(async (event) => {
  const body = (await readBody(event).catch(() => null)) ?? {};
  const orgId = await bankOrgId(event, body.orgId);
  const year = Number(body.year);
  if (!Number.isInteger(year) || year < 1990 || year > 2100) refusePast(400, "bad_year", "Choose a year.");
  const { viewer, read } = await pastBooksGate(event, orgId, "canUpload", "Reviewing with the assistant", { write: false, specs: reviewSpecs(orgId, year) });
  const prepared = prepareReview(read, year, body.rowIds);
  await requireAiAccess(event, "assistant", orgId, { spends: true });

  // allow-ai-activity: reviewPastRows records its own activity row (one per review).
  const reading = await reviewPastRows(event, { orgId, userId: viewer.userId, payload: prepared.payload, rowCount: prepared.rows.length });
  return { ...answerReview(read, prepared, reading.input), credits: reading.credits };
});
