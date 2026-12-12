/**
 * GET /api/org/money/opening/file.zip?orgId= — the Opening File (package
 * 4.11, D-80): `opening.csv` (start date, statement lines, fund lines, the
 * line), `adjustments.csv` (every adjustment, status, amounts, year, reason,
 * approvers, posted day), `brought-forward.csv` and the files. Whoever reads
 * the opening, the outside accountant's `bookkeeper` grant included.
 */
import archiver from "archiver";
import { readAssetArrayBuffer, readFiles } from "@directus/sdk";
import { adjustmentsCsv, broughtForwardCsv, openingCsv } from "#core/shared/money/opening";
import { decisionsByApproval, DECISION_FIELDS, orgDecisionsFilter, normaliseApproval, APPROVAL_FIELDS } from "#core/server/utils/money-approvals";
import { namesByUser } from "#core/shared/members/display-name";
import { householdName, openingFileIds, readOpening, requireOpeningRead } from "#core/server/utils/opening";

export default defineEventHandler(async (event) => {
  const orgId = String(getQuery(event).orgId ?? "");
  if (!orgId) await requireMoneyRead(event); // 401, then 400
  await requireUserSession(event);
  const ctx = await readOpening(orgId, {
    approvals: { collection: "money_approvals", filter: { organization: { _eq: orgId }, kind: { _eq: "opening" } }, fields: [...APPROVAL_FIELDS], limit: -1 },
    decisions: { collection: "money_approval_decisions", filter: orgDecisionsFilter(orgId, { kind: { _eq: "opening" } }), fields: [...DECISION_FIELDS], limit: -1 },
  });
  await requireOpeningRead(event, ctx);
  if (!ctx.opening) throw createError({ statusCode: 404, message: "This community has no opening yet." });

  const fundName = new Map(ctx.funds.map((f) => [String(f.id), f.name ?? "Fund"]));
  const household = new Map(ctx.adjustments.filter((a) => a.memberId).map((a) => [a.memberId!, householdName(ctx.members, a.memberId) ?? a.memberId!]));
  const names = namesByUser(ctx.members.filter((m: any) => !!m.user));
  const decisions = decisionsByApproval(ctx.read.decisions ?? []);
  const approvalOf = new Map((ctx.read.approvals ?? []).map((r: any) => normaliseApproval(r)).map((a) => [a.opening_adjustment ?? "", a.id]));
  const approvers = new Map(
    ctx.adjustments.map((a) => [
      a.id,
      (decisions.get(approvalOf.get(a.id) ?? "") ?? []).filter((d) => d.decision === "approve").map((d) => (d.decided_by ? (names.get(d.decided_by) ?? "A board member") : "A board member")),
    ])
  );

  const ids = [...openingFileIds(ctx)];
  const meta = ids.length ? (((await getTypedDirectus().request(readFiles({ filter: { id: { _in: ids } } as any, fields: ["id", "filename_download"] as any, limit: -1 }))) ?? []) as any[]) : [];
  const archive = archiver("zip", { zlib: { level: 6 } });
  const chunks: Buffer[] = [];
  archive.on("data", (c: Buffer) => chunks.push(c));
  const done = new Promise<void>((resolve, reject) => {
    archive.on("end", () => resolve());
    archive.on("error", reject);
  });
  archive.append(openingCsv(ctx.opening, ctx.adjustments, fundName), { name: "opening.csv" });
  archive.append(adjustmentsCsv(ctx.adjustments, { fund: fundName, household, approvers }), { name: "adjustments.csv" });
  archive.append(broughtForwardCsv(ctx.adjustments, household), { name: "brought-forward.csv" });
  for (const f of meta) {
    const bytes = Buffer.from((await getTypedDirectus().request((readAssetArrayBuffer as any)(f.id))) as ArrayBuffer);
    archive.append(bytes, { name: `files/${String(f.id).slice(0, 8)}-${String(f.filename_download ?? "file").replace(/[\\/]/g, "_")}` });
  }
  await archive.finalize();
  await done;
  const slug = ctx.org?.slug || "community";
  setHeader(event, "Content-Type", "application/zip");
  setHeader(event, "Content-Disposition", `attachment; filename="${slug}-opening-file.zip"`);
  return Buffer.concat(chunks);
});
