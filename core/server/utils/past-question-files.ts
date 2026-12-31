/**
 * One photo or PDF on a question about past finances, and one on its answer
 * (docs/plan-finance-open-questions.md D5, §9). The words are saved first, by
 * the question's own routes; the file comes after, so a refused file never
 * costs what was typed.
 *
 *   - On a question: whoever may ask, while it is open.
 *   - On an answer: whoever wrote the answer as it now reads, under the answer's
 *     own rules (`answeringAs`), until the question is closed.
 *   - Opened only here, by whoever may read the question. The asset proxy and
 *     every file list refuse the mark, and the file's id is never sent out.
 */
import type { H3Event } from "h3";
import { deleteFiles, readFile, readFiles } from "@directus/sdk";
import { RECORD_FILE_MARKS } from "#core/shared/records/files";
import { streamDirectusFile } from "#core/server/utils/asset-stream";
import { bankRefId, guardBank } from "#core/server/utils/bank";
import { readItemsBatch } from "#core/server/utils/directus-graphql";
import { refusePast } from "#core/server/utils/past-books";
import { answeringAs, checkStill, questionFor, questionToRead, writeIfStill } from "#core/server/utils/past-questions";
import { storeRecordUpload, type UploadPart } from "#core/server/utils/private-uploads";

export type QuestionFileWhich = "question" | "answer";

/** The limits and words of an owner's photo on Something Looks Wrong (earlier-history.ts). */
const MAX_BYTES = 4 * 1024 * 1024;
const FIELD: Record<QuestionFileWhich, "file" | "answer_file"> = { question: "file", answer: "answer_file" };

const whichOf = (raw: unknown): QuestionFileWhich => {
  if (raw !== "question" && raw !== "answer") refusePast(400, "bad_which", "Say whether the file is for the question or the answer.");
  return raw as QuestionFileWhich;
};

/** Delete a file this route stored and nothing names any more, and give its bytes back. A failure is logged: the file opens to no one. */
async function dropQuestionFile(orgId: string, id: string): Promise<void> {
  try {
    const rows = (await getTypedDirectus().request(
      readFiles({ filter: { id: { _eq: id }, description: { _eq: RECORD_FILE_MARKS.pastQuestion } }, fields: ["id", "filesize"], limit: 1 } as never),
    )) as Array<{ id: string; filesize?: unknown }>;
    const file = rows[0];
    if (!file) return;
    await getTypedDirectus().request((deleteFiles as any)([file.id]));
    await addOrgStorageUsage(orgId, -(Number(file.filesize) || 0));
  } catch (e: any) {
    console.error("[past-questions] file not deleted:", e?.message ?? e);
  }
}

/** Whether the question names this file, read again after a write that failed part way. */
async function isNamed(orgId: string, questionId: string, field: string, fileId: string): Promise<boolean> {
  const read = (await guardBank(() =>
    readItemsBatch({ fileNow: { collection: "past_questions", fields: ["id", field], filter: { organization: { _eq: orgId }, id: { _eq: questionId } }, limit: 1 } }),
  )) as Record<string, any[]>;
  return bankRefId(read.fileNow?.[0]?.[field]) === fileId;
}

/** Attach a file, or put it in place of the one there. */
export async function attachQuestionFile(
  event: H3Event,
  orgId: string,
  id: string,
  input: { which: unknown; seen: unknown; part: UploadPart | undefined },
) {
  const which = whichOf(input.which);
  const { viewer, read, q, shown } = await questionFor(event, orgId, id, which === "question" ? "canAsk" : "canNote", "Attaching a file to a question");
  if (which === "question") {
    checkStill(shown, "answer", input.seen);
    if (shown.state !== "open") {
      refusePast(409, "answered", "This question has an answer now, so a file cannot be added to it. Ask a follow-up instead.", { question: shown });
    }
  } else {
    const how = answeringAs(viewer, read, q, shown, input.seen);
    // The file goes with the words: the person asked attaches to what they saved, never under someone else's note of it.
    if (!q.answer || (how === "self" && bankRefId(q.answered_by) !== viewer.userId)) {
      refusePast(409, "answer_first", "Save the answer first, then attach the file.", { question: shown });
    }
  }

  const field = FIELD[which];
  const had = bankRefId(q[field]);
  const file = await storeRecordUpload(orgId, viewer.userId, input.part, {
    record: "pastQuestion",
    accept: ["jpeg", "png", "webp", "pdf"],
    maxBytes: MAX_BYTES,
    missing: "Attach the photo.",
    wrongKind: "Attach a photo (JPEG, PNG or WebP) or a PDF.",
    tooBig: "That file is over 4 MB. Take a smaller photo and try again.",
    fallbackName: "past-question",
  });
  await addOrgStorageUsage(orgId, input.part!.data.length);
  let done: Awaited<ReturnType<typeof writeIfStill>>;
  try {
    done = await writeIfStill(orgId, viewer, read, q, { [field]: file.id }, [{ [field]: had ? { _eq: had } : { _null: true } }]);
  } catch (e) {
    if (!(await isNamed(orgId, id, field, file.id).catch(() => true))) await dropQuestionFile(orgId, file.id);
    throw e;
  }
  if (had) await dropQuestionFile(orgId, had);
  return done;
}

/** The question's file or the answer's, for whoever may read the question. */
export async function streamQuestionFile(event: H3Event, orgId: string, id: string, which: unknown) {
  const field = FIELD[whichOf(which)];
  const q = await questionToRead(event, orgId, id, "Opening a question's file");
  const fileId = bankRefId(q[field]);
  if (!fileId) refusePast(404, "no_file", "There is no file there.");
  let file: { id: string; filename_download?: string | null };
  try {
    file = (await getTypedDirectus().request(readFile(fileId!, { fields: ["id", "type", "filename_download"] }))) as typeof file;
  } catch {
    refusePast(404, "no_file", "The file is missing.");
  }
  return streamDirectusFile(event, file!, { transforms: false });
}
