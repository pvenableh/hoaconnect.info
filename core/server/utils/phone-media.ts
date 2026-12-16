/**
 * The phone line's prompt audio as files, and the signed address Twilio plays
 * them from (docs/spec-phone-line.md §13.3, §13.5).
 *
 * A prompt is stored as a private Directus file marked `record-phone-prompt` in
 * the community's Records › Phone line folder. It skips the storage limit: the
 * platform makes it and it is about 100 KB. The address is
 * `{APP_URL}/api/phone/audio/{fileId}?e={expiry}&s={signature}`; the route
 * serves only files carrying the mark, and only with a valid signature.
 */
import { createHash, createHmac, timingSafeEqual } from "node:crypto";
import { deleteFiles, readAssetArrayBuffer, readFile, readFiles, readItems, uploadFiles } from "@directus/sdk";
import { appOrigin } from "#core/server/utils/twilio-master";
import { RECORD_FILE_MARKS, RECORD_FOLDER_KEYS } from "#core/shared/records/files";

const DAY_SECONDS = 86_400;

/** The end of the next UTC day, in Unix seconds: the same all day, and at least 24 hours away. */
export function audioExpiry(now = Date.now()): number {
  return (Math.floor(now / 1000 / DAY_SECONDS) + 2) * DAY_SECONDS;
}

function signingKey(): Buffer {
  const token = String(useRuntimeConfig().directus?.staticToken ?? "");
  return createHash("sha256").update(`phone-audio:${token}`).digest();
}

/** base64url HMAC-SHA256 of `{fileId}.{e}`. */
export function signAudio(fileId: string, expiry: number): string {
  return createHmac("sha256", signingKey()).update(`${fileId}.${expiry}`).digest("base64url");
}

/** True for a well-formed, unexpired address whose signature matches. Never throws. */
export function verifyAudio(fileId: unknown, expiry: unknown, signature: unknown, now = Date.now()): boolean {
  if (typeof fileId !== "string" || !fileId || typeof signature !== "string" || !signature) return false;
  const e = typeof expiry === "string" && /^\d{1,12}$/.test(expiry) ? Number(expiry) : NaN;
  if (!Number.isFinite(e) || e * 1000 <= now) return false;
  const want = Buffer.from(signAudio(fileId, e));
  const got = Buffer.from(signature);
  return want.length === got.length && timingSafeEqual(want, got);
}

/** The address Twilio plays a prompt from, or null when `APP_URL` is not usable. Makes no call. */
export function phoneAudioUrl(fileId: string, now = Date.now()): string | null {
  const origin = appOrigin();
  if (!origin || !fileId) return null;
  const e = audioExpiry(now);
  return `${origin}/api/phone/audio/${encodeURIComponent(fileId)}?e=${e}&s=${signAudio(fileId, e)}`;
}

/** True when a file row is one of the phone line's prompts. */
export const isPhonePromptFile = (file: { description?: unknown } | null | undefined): boolean =>
  file?.description === RECORD_FILE_MARKS.phonePrompt;

/** Store one rendered prompt for a community. Returns the file id; throws when Directus will not take it. */
export async function storePromptFile(orgId: string, bytes: Uint8Array, name: string): Promise<string> {
  const storage = await ensureOrgStorage(orgId);
  const filename = `${name.replace(/[^a-zA-Z0-9_-]+/g, "-").slice(0, 60) || "prompt"}.mp3`;
  // Directus reads only the fields before the file, so they go first.
  const form = new FormData();
  form.append("title", filename.replace(/\.mp3$/, ""));
  form.append("description", RECORD_FILE_MARKS.phonePrompt);
  form.append("folder", storage.map[RECORD_FOLDER_KEYS.phonePrompt] || storage.rootId);
  form.append("file", new File([new Uint8Array(bytes)], filename, { type: "audio/mpeg" }), filename);
  const uploaded = (await getTypedDirectus().request(uploadFiles(form))) as unknown as { id?: string } | null;
  if (!uploaded?.id) throw new Error("Directus stored no file");
  return uploaded.id;
}

/** Delete prompt files. Only files that carry the mark are removed; a failure is logged, never thrown. */
export async function deletePromptFiles(ids: readonly string[]): Promise<void> {
  const unique = [...new Set(ids.filter((i) => typeof i === "string" && i))];
  if (!unique.length) return;
  try {
    const directus = getTypedDirectus();
    const marked: string[] = [];
    for (const id of unique) {
      const file = (await directus.request((readFile as any)(id, { fields: ["id", "description"] }))) as { description?: unknown } | null;
      if (isPhonePromptFile(file)) marked.push(id);
    }
    if (marked.length) await directus.request((deleteFiles as any)(marked));
  } catch (e: any) {
    console.warn("[phone-media] prompt files not deleted:", e?.message ?? String(e));
  }
}

/**
 * Delete prompt files no line points to. Only files carrying the mark and over
 * a day old go: a render on another server may be about to point at a newer
 * one, and a caller on the line may still be sent one just replaced. A failed
 * read throws, so nothing is deleted on a doubt. Returns how many.
 */
export async function cleanPromptFiles(opts: { now?: Date; dry?: boolean } = {}): Promise<number> {
  const before = (opts.now ?? new Date()).getTime() - DAY_SECONDS * 1000;
  const directus = getTypedDirectus();
  const files = (await directus.request(
    (readFiles as any)({
      filter: { _and: [{ description: { _eq: RECORD_FILE_MARKS.phonePrompt } }, { uploaded_on: { _lt: new Date(before).toISOString() } }] },
      fields: ["id", "description", "uploaded_on"],
      limit: 500,
    })
  )) as Array<{ id: string; description?: unknown; uploaded_on?: string | null }>;
  const old = files.filter((f) => isPhonePromptFile(f) && Date.parse(String(f.uploaded_on ?? "")) < before).map((f) => f.id);
  if (!old.length) return 0;
  const lines = (await directus.request((readItems as any)("phone_lines", { fields: ["id", "audio"], limit: -1 }))) as Array<{ audio?: { items?: Record<string, { file?: string }> } | null }>;
  const used = new Set(lines.flatMap((l) => Object.values(l.audio?.items ?? {}).map((i) => i?.file)));
  const orphans = old.filter((id) => !used.has(id));
  if (!opts.dry) await deletePromptFiles(orphans);
  return orphans.length;
}

/** The file's bytes, or null when it is not a phone prompt or cannot be read. */
export async function readPromptFile(fileId: string): Promise<Buffer | null> {
  try {
    const directus = getTypedDirectus();
    const file = (await directus.request((readFile as any)(fileId, { fields: ["id", "description"] }))) as { description?: unknown } | null;
    if (!isPhonePromptFile(file)) return null;
    return Buffer.from((await directus.request((readAssetArrayBuffer as any)(fileId))) as ArrayBuffer);
  } catch {
    return null;
  }
}
