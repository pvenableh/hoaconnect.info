/**
 * POST /api/org/setup/import (multipart) — import homes and owners
 * (docs/spec-payments-onboarding.md §2.6). The preview's fields plus
 * `clientKey` (a UUID; a retry answers, or finishes, the first),
 * `fingerprint` (the plan the person checked) and `apply` (the ids of the
 * changes they ticked). Admins; the demo community is read only.
 *
 * Invites no one and emails no one: it writes units, members with no login and
 * their owner links, then keeps the file and what it made.
 *
 *   400 needs_map        the columns are not all known
 *   409 plan_changed     the community changed since the preview (with the new one)
 *   409 unfinished       an earlier import stopped part way: finish or undo it
 *   409 nothing_new      there is nothing to write
 *   409 import_in_progress / key_used
 */
import { createHash } from "node:crypto";
import { createItem } from "@directus/sdk";
import { hasWork, importJob } from "#core/shared/units/home-import";
import { isRecordNotUnique } from "#core/shared/funds/dedupe";
import { storeRecordUpload } from "#core/server/utils/private-uploads";
import {
  importAnswer, loadCommunity, planFile, readImportFile, readImportUpload, requireImporter, runImport, stillWriting, unfinishedImport,
} from "#core/server/utils/home-import";

const refuse = (statusCode: number, reason: string, message: string, data: Record<string, unknown> = {}) =>
  createError({ statusCode, message, statusMessage: message, data: { reason, ...data } });

const inProgress = () => refuse(409, "import_in_progress", "This file is being imported already. Give it a minute, then look at Past imports.");

export default defineEventHandler(async (event) => {
  const upload = await readImportUpload(event);
  const userId = await requireImporter(event, upload.orgId, { write: true });
  const { orgId } = upload;
  if (!upload.clientKey) throw refuse(400, "client_key_required", "Send a clientKey so a retry cannot import twice.");
  const clientKey = `${orgId}:${upload.clientKey}`;
  const sha = createHash("sha256").update(upload.bytes).digest("hex");
  const community = await loadCommunity(orgId);

  const prior = community.records.find((r) => r.client_key === clientKey);
  if (prior) {
    if (prior.status !== "imported" || prior.file_sha256 !== sha) {
      throw refuse(409, "key_used", "That import was already used. Choose the file again.");
    }
    if (prior.counts?.state === "done") return importAnswer(prior);
    if (stillWriting(prior)) throw inProgress();
    return runImport(orgId, userId, prior);
  }
  const unfinished = unfinishedImport(community.records);
  if (unfinished) {
    throw refuse(409, "unfinished", `The import of ${unfinished.file_name} stopped part way. Finish it or undo it under Past imports first.`, { id: String(unfinished.id) });
  }

  const file = readImportFile(upload.bytes, upload.filename);
  const { map, plan } = planFile(file, upload.columnMap, community);
  if (!plan) throw refuse(400, "needs_map", "Choose which column is which first.");
  if (plan.fingerprint !== upload.fingerprint) {
    throw refuse(409, "plan_changed", "The community changed since you checked this file. Check it again.");
  }
  if (!hasWork(plan, upload.apply)) throw refuse(409, "nothing_new", "Nothing new in this file.");
  const job = importJob(file, map, community.existing, plan, upload.apply, community.options);

  const stored = await storeRecordUpload(
    orgId,
    userId,
    { name: "file", filename: upload.filename, data: upload.bytes },
    {
      record: "import",
      accept: [file.format],
      kindOf: () => file.format,
      maxBytes: upload.bytes.length,
      missing: "Choose the file of homes and owners.",
      wrongKind: "Choose an .xlsx or .csv file.",
      tooBig: "That file is over 4 MB.",
      fallbackName: "homes-and-owners",
    },
  );
  await addOrgStorageUsage(orgId, upload.bytes.length);

  let record: any;
  try {
    record = await getTypedDirectus().request(
      createItem("setup_imports" as never, {
        organization: orgId,
        kind: "homes",
        status: "imported",
        file: stored.id,
        file_name: upload.filename,
        file_sha256: sha,
        column_map: map,
        client_key: clientKey,
        fingerprint: plan.fingerprint,
        counts: { state: "writing", changed: plan.counts.homesChanged, problems: plan.counts.rowsWithProblems },
        made: { units: [], members: [], links: [], job },
        changes: job.changes,
        balances: job.balances,
        created_by: userId,
      } as never) as never,
    );
  } catch (e) {
    if (!isRecordNotUnique(e)) throw e;
    throw inProgress();
  }
  return runImport(orgId, userId, record);
});
