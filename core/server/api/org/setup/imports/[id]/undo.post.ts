/**
 * POST /api/org/setup/imports/:id/undo `{ orgId }` — Undo This Import
 * (docs/spec-payments-onboarding.md §2.7). Only while nothing made by it is
 * used; else 409 `import_in_use`, saying what is in the way. Deletes its links,
 * members and units and marks it undone. Changes made to homes and owners that
 * were already there stay (the record keeps their old values). Admins.
 */
import { updateItem } from "@directus/sdk";
import {
  actorFor, deleteMade, loadCommunity, logImport, madeIds, readImportRecord, requireImporter, stillWriting, undoBlockers,
} from "#core/server/utils/home-import";

const refuse = (statusCode: number, reason: string, message: string) => createError({ statusCode, message, statusMessage: message, data: { reason } });

const list = (words: string[]) => (words.length > 1 ? `${words.slice(0, -1).join(", ")} and ${words.at(-1)}` : words[0]!);

export default defineEventHandler(async (event) => {
  const orgId = String((await readBody(event))?.orgId ?? "");
  if (!orgId) throw createError({ statusCode: 400, message: "orgId is required" });
  const userId = await requireImporter(event, orgId, { write: true });
  const id = String(getRouterParam(event, "id"));
  const record = await readImportRecord(orgId, id);
  if (record.status === "undone") return { id, undone: true };
  if (stillWriting(record)) throw refuse(409, "import_in_progress", "That import is still running. Give it a minute.");

  // A finished import names what it made; one that stopped is asked again.
  const made = record.counts?.state === "done" ? record.made : await madeIds(orgId, id, record.made.job);
  const { records } = await loadCommunity(orgId);
  const blockers = await undoBlockers(orgId, record, made, records);
  if (blockers.length) {
    throw refuse(409, "import_in_use", `This import can't be undone: its homes or owners now have ${list(blockers)}.`);
  }

  await deleteMade(made);
  await getTypedDirectus().request(
    updateItem("setup_imports" as never, id, { status: "undone", undone_at: new Date().toISOString(), undone_by: userId } as never),
  );
  await recomputeMemberCount(orgId);
  await logImport(orgId, id, record.file_name, made, await actorFor(orgId, userId), true);
  return { id, undone: true };
});
