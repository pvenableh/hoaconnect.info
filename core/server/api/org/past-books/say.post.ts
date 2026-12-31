/**
 * POST /api/org/past-books/say `{ orgId, year, sentence, questions: [{ kind,
 * rowIds }] }` — "Say it in a sentence" on a question card
 * (docs/plan-past-years-questions.md Q3, docs/spec-past-books.md §14.4). The
 * model reads the sentence against the open questions and answers which one it
 * is about and how: `{ said: { index, answer } | null, credits }`, `index` the
 * place in `questions`. Writes nothing: the card fills in the answer, and the
 * person previews and confirms it (`lines/bulk`, or the rate form).
 *
 * The questions are rebuilt from the community's own rows; the model reads
 * stripped words and short keys, never an id (`sayPayload`).
 *
 * Who: as Review with the Assistant: admins, the Treasurer and the Secretary,
 * then payments or funds, then the assistant (`requireAiAccess`), then the
 * community's AI credits.
 */
import { bankOrgId } from "#core/server/utils/bank";
import { pastBooksGate, refusePast } from "#core/server/utils/past-books";
import { askedQuestions, prepareSay, readSentence, saySpecs } from "#core/server/utils/past-say";
import { yearSpecs } from "#core/server/utils/past-year-rules";
import { sayFrom } from "#core/shared/bank/past-say";

export default defineEventHandler(async (event) => {
  const body = (await readBody(event).catch(() => null)) ?? {};
  const orgId = await bankOrgId(event, body.orgId);
  const year = Number(body.year);
  if (!Number.isInteger(year) || year < 1990 || year > 2100) refusePast(400, "bad_year", "Choose a year.");
  const asked = askedQuestions(body.questions);
  const { viewer, read } = await pastBooksGate(event, orgId, "canUpload", "Answering in a sentence", { write: false, specs: { ...yearSpecs(orgId), ...saySpecs(orgId, asked) } });
  const prepared = prepareSay(read, year, body.sentence, asked);
  await requireAiAccess(event, "assistant", orgId, { spends: true });

  // allow-ai-activity: readSentence records its own activity row (one per sentence).
  const reading = await readSentence(event, { orgId, userId: viewer.userId, payload: prepared.payload });
  const said = sayFrom(reading.input, prepared.keys);
  return { said: said ? { index: prepared.sentIndex[said.index]!, answer: said.answer } : null, credits: reading.credits };
});
