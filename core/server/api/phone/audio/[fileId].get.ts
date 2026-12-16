/**
 * GET /api/phone/audio/:fileId?e={expiry}&s={signature} (docs/spec-phone-line.md §13.5)
 *
 * What Twilio plays for a prompt in the custom voice. Public, by signature
 * alone. Serves only a file marked as a phone prompt; anything else (bad,
 * missing or expired signature, another kind of file, no such file) is the same
 * 404.
 */
import { readPromptFile, verifyAudio } from "#core/server/utils/phone-media";

export default defineEventHandler(async (event) => {
  const notFound = () => createError({ statusCode: 404, statusMessage: "Not found" });
  const fileId = String(getRouterParam(event, "fileId") ?? "");
  const query = getQuery(event);
  if (!verifyAudio(fileId, query.e, query.s)) throw notFound();
  const bytes = await readPromptFile(fileId);
  if (!bytes) throw notFound();
  setHeader(event, "Content-Type", "audio/mpeg");
  setHeader(event, "Content-Length", String(bytes.length));
  setHeader(event, "Cache-Control", "public, max-age=86400");
  setHeader(event, "ETag", `"${fileId}"`);
  return bytes;
});
