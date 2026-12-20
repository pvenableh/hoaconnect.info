/**
 * A decision's files (docs/spec-decisions.md, "Rich options"): its cover and
 * each option's images and PDF attachments. They are RECORD files, as a
 * presentation's slide images are (core/shared/records/files.ts): filed in
 * the community's Records › Decisions folder with the `record-decision` mark,
 * uploaded with the app's token as the sender's, never publicly readable (the
 * public file rule leaves out every `record-` file), and served only through
 * the asset proxy, which asks `mayOpenDecisionFile`:
 *
 *   file → the option that names it (images, attachments) or the decision
 *   whose cover it is → the decision → the See rule (`canSeeDecision`): whoever
 *   runs decisions sees all, drafts included; an active member sees an open or
 *   closed decision whose audience reaches them.
 *
 * Until an option or a cover names it, a file is served to no one.
 *
 * No Directus policy reads or writes the decision collections, so every read
 * and write here is made with the app's token, with the community in the
 * filter: an option of another community never names a file here.
 */
import type { H3Event } from "h3";
import { deleteFiles } from "@directus/sdk";
import type { BatchSpec } from "./directus-graphql";
import { imageDimensions, optimizeImageBuffer } from "./image-optimize";
import { storeRecordUpload, type UploadPart } from "./private-uploads";
import { canSeeDecision, decisionViewerOf } from "#core/shared/decisions/access";
import { MAX_OPTION_ATTACHMENT_BYTES, MAX_OPTION_IMAGE_BYTES, refId } from "#core/shared/decisions/records";

export type DecisionFileKind = "image" | "attachment";

export const OPTION_FILE_JUNCTIONS: Record<DecisionFileKind, "hoa_poll_options_images" | "hoa_poll_options_attachments"> = {
  image: "hoa_poll_options_images",
  attachment: "hoa_poll_options_attachments",
};

const FILE_FIELDS = [
  "directus_files_id.id",
  "directus_files_id.type",
  "directus_files_id.title",
  "directus_files_id.filename_download",
  "directus_files_id.filesize",
  "directus_files_id.width",
  "directus_files_id.height",
] as const;
export const OPTION_FILE_FIELDS = ["id", "hoa_poll_options_id", "sort", ...FILE_FIELDS] as const;

/** Every image and attachment row of one decision's options, as two batch specs. */
export function decisionFileSpecs(orgId: string, pollId: string): Record<"dec_images" | "dec_attachments", BatchSpec> {
  const ofPoll = { hoa_poll_options_id: { poll: { _eq: pollId }, organization: { _eq: orgId } } };
  return {
    dec_images: { collection: OPTION_FILE_JUNCTIONS.image, filter: ofPoll, fields: [...OPTION_FILE_FIELDS], sort: ["sort"], limit: -1 },
    dec_attachments: { collection: OPTION_FILE_JUNCTIONS.attachment, filter: ofPoll, fields: [...OPTION_FILE_FIELDS], sort: ["sort"], limit: -1 },
  };
}

// ── Storing and removing ────────────────────────────────────────────────────

/**
 * Store one option image (JPEG, PNG or WebP, 4 MB at most, capped and
 * re-encoded) or one attachment (a PDF, 4 MB at most) as a decision record
 * file, as the sender's.
 */
export async function storeDecisionFile(orgId: string, userId: string, part: UploadPart | undefined, kind: DecisionFileKind) {
  let stored: Buffer = part?.data ?? Buffer.alloc(0);
  const file =
    kind === "image"
      ? await storeRecordUpload(orgId, userId, part, {
          record: "decision",
          accept: ["jpeg", "png", "webp"],
          maxBytes: MAX_OPTION_IMAGE_BYTES,
          missing: "Attach the image.",
          wrongKind: "An option image has to be a JPEG, PNG or WebP.",
          tooBig: "That image is over 4 MB. Save a smaller copy and try again.",
          fallbackName: "option",
          prepare: async (bytes, type, filename) => {
            const optimized = await optimizeImageBuffer(bytes, type, filename);
            stored = optimized.bytes;
            return { bytes: optimized.bytes, filename: optimized.filename };
          },
        })
      : await storeRecordUpload(orgId, userId, part, {
          record: "decision",
          accept: ["pdf"],
          maxBytes: MAX_OPTION_ATTACHMENT_BYTES,
          missing: "Attach the PDF.",
          wrongKind: "An attachment has to be a PDF.",
          tooBig: "That PDF is over 4 MB. Save a smaller copy and try again.",
          fallbackName: "attachment",
        });
  const size = kind === "image" ? await imageDimensions(stored) : null;
  await addOrgStorageUsage(orgId, stored.length);
  return { ...file, width: size?.width ?? null, height: size?.height ?? null, bytes: stored.length };
}

type FileRef = { id?: string | null; filesize?: number | string | null } | string | null | undefined;

/**
 * Delete decision files nothing names any more, and give their bytes back to
 * the community's storage counter. Best-effort: with no option or cover
 * naming it a file is served to no one, so a failed delete leaves an orphan,
 * not a leak.
 */
export async function removeDecisionFiles(orgId: string, files: readonly FileRef[]): Promise<void> {
  const ids = [...new Set(files.map((f) => (typeof f === "string" ? f : (f?.id ?? null))).filter((v): v is string => !!v))];
  if (!ids.length) return;
  try {
    await getTypedDirectus().request((deleteFiles as any)(ids));
  } catch (e: any) {
    console.error("[decisions] files not deleted:", e?.errors?.[0]?.message ?? e?.message ?? String(e));
    return;
  }
  const freed = files.reduce<number>((n, f) => n + (f && typeof f === "object" ? Number(f.filesize) || 0 : 0), 0);
  if (freed) await addOrgStorageUsage(orgId, -freed);
}

// ── The asset proxy's rule ──────────────────────────────────────────────────

/**
 * True or false when an option or a decision's cover names this file; null
 * when none does. True when the caller may see that decision (the See rule).
 * Two requests: what names the file, then the caller's role context.
 */
export async function mayOpenDecisionFile(event: H3Event, fileId: string): Promise<boolean | null> {
  const byFile = { directus_files_id: { _eq: fileId } };
  const optionFields = ["hoa_poll_options_id.organization", "hoa_poll_options_id.poll.id", "hoa_poll_options_id.poll.organization"];
  let named: Record<"images" | "attachments" | "covers", any[]>;
  try {
    named = await readItemsBatch({
      images: { collection: OPTION_FILE_JUNCTIONS.image, filter: byFile, fields: optionFields, limit: 20 },
      attachments: { collection: OPTION_FILE_JUNCTIONS.attachment, filter: byFile, fields: optionFields, limit: 20 },
      covers: { collection: "hoa_polls", filter: { cover_image: { _eq: fileId } }, fields: ["id", "organization"], limit: 20 },
    });
  } catch {
    return null;
  }

  // (org, decision) pairs; an option whose community is not its decision's is nobody's.
  const pairs = new Map<string, { orgId: string; pollId: string }>();
  for (const row of [...(named.images ?? []), ...(named.attachments ?? [])]) {
    const option = row?.hoa_poll_options_id;
    const poll = option?.poll;
    const orgId = refId(poll?.organization);
    if (!orgId || !poll?.id || refId(option?.organization) !== orgId) continue;
    pairs.set(`${orgId}:${poll.id}`, { orgId, pollId: String(poll.id) });
  }
  for (const poll of named.covers ?? []) {
    const orgId = refId(poll?.organization);
    if (orgId && poll?.id) pairs.set(`${orgId}:${poll.id}`, { orgId, pollId: String(poll.id) });
  }
  if (!pairs.size) return null;

  const byOrg = new Map<string, string[]>();
  for (const { orgId, pollId } of pairs.values()) byOrg.set(orgId, [...(byOrg.get(orgId) ?? []), pollId]);
  for (const [orgId, pollIds] of byOrg) {
    const { context, rows } = await getRoleContextWith(event, orgId, {
      polls: {
        collection: "hoa_polls",
        filter: { id: { _in: pollIds }, organization: { _eq: orgId } },
        fields: ["id", "kind", "status", "target_audience", "shared_at"],
        limit: pollIds.length,
      },
    });
    const viewer = decisionViewerOf(context);
    if ((rows.polls ?? []).some((p: any) => canSeeDecision(p, viewer))) return true;
  }
  return false;
}

// ── The routes ──────────────────────────────────────────────────────────────

/** The option row a path names, by its key or its row id; 404 when it is not this decision's. */
export function optionFromPath(options: readonly any[] | undefined, optionId: string): any {
  const option = (options ?? []).find((o) => String(o.key) === optionId || String(o.id) === optionId);
  if (!option) throw createError({ statusCode: 404, statusMessage: "No such option on this decision." });
  return option;
}
