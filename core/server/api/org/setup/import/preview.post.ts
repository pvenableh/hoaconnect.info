/**
 * POST /api/org/setup/import/preview (multipart `orgId`, `file`,
 * `columnMap?`) — read a file of homes and owners and say what importing it
 * would do (docs/spec-payments-onboarding.md §2, §7). Stores nothing, writes
 * nothing. Admins. Answers `state`: needs_map | unreadable | planned.
 */
import { toCsv } from "#core/shared/export/csv";
import { problemRows } from "#core/shared/units/home-import";
import { loadCommunity, planFile, readImportFile, readImportUpload, requireImporter, unfinishedImport } from "#core/server/utils/home-import";

export default defineEventHandler(async (event) => {
  const upload = await readImportUpload(event);
  await requireImporter(event, upload.orgId);
  let file;
  try {
    file = readImportFile(upload.bytes, upload.filename);
  } catch (e: any) {
    if (!e?.data?.reason) throw e;
    return { state: "unreadable" as const, message: String(e.message) };
  }
  const community = await loadCommunity(upload.orgId);
  const { map, missing, plan } = planFile(file, upload.columnMap, community);
  const unfinished = unfinishedImport(community.records);
  const samples = Object.fromEntries(
    file.headers.map((h, i) => [h, file.rows.map((r) => (r[i] ?? "").trim()).filter(Boolean).slice(0, 2)]),
  );
  const problems = plan ? problemRows(file, plan) : null;
  return {
    state: plan ? ("planned" as const) : ("needs_map" as const),
    fileName: upload.filename,
    rows: file.rows.filter((r) => r.some((c) => c.trim())).length,
    headers: file.headers,
    samples,
    map,
    missing,
    plan,
    funds: community.options.funds.map((f) => ({ id: f.id, name: f.name })),
    problemsCsv: problems?.rows.length ? toCsv(problems.headers, problems.rows) : null,
    unfinished: unfinished ? { id: String(unfinished.id), fileName: unfinished.file_name } : null,
  };
});
