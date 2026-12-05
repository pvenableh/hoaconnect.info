/**
 * GET /api/org/connections/audit?orgId|slug — the view log, newest first
 * (docs/spec-connections.md, "Who sees what": the audit).
 *
 * Filters: `user` (a person's id), `kind` (a view kind), `from` and `to`
 * (dates or timestamps; `to` as a date takes the whole day). Paged: `page`
 * (from 1) and `limit` (default 50, at most 200); the answer carries `total`.
 * `?format=csv` answers every matching row (up to AUDIT_CSV_MAX) as a CSV
 * download.
 *
 * Who: admins. No add-on needed: the log stays readable after an add-on is
 * turned off. Reading the audit is not itself logged (it holds no door or
 * camera data). One request: rows and count ride with the role context.
 */
import { requireSetsUpConnections } from "#core/server/utils/security-access";
import { connectionsOrgId, readConnectionsAs, refuseConnection } from "#core/server/connections/admin";
import { auditCsv, auditFilterOf, auditRowOut, auditSpecs, AUDIT_CSV_MAX } from "#core/server/connections/audit";

export default defineEventHandler(async (event) => {
  const q = getQuery(event);
  const orgId = await connectionsOrgId({ orgId: q.orgId, slug: q.slug });
  const filter = auditFilterOf(orgId, q);
  if (!filter) {
    // Decide who asks before saying what is wrong with the filter.
    const { viewer } = await readConnectionsAs(event, orgId, {});
    requireSetsUpConnections(viewer, "The connections audit");
    refuseConnection(400, "bad_filter");
  }
  const csv = q.format === "csv";
  const page = Math.max(1, Math.floor(Number(q.page) || 1));
  const limit = csv ? AUDIT_CSV_MAX : Math.min(200, Math.max(1, Math.floor(Number(q.limit) || 50)));
  const { viewer, rows } = await readConnectionsAs(event, orgId, auditSpecs(filter, csv ? 0 : (page - 1) * limit, limit));
  requireSetsUpConnections(viewer, "The connections audit");

  const views = (rows.audit_rows ?? []).map(auditRowOut);
  if (csv) {
    setResponseHeader(event, "Content-Type", "text/csv; charset=utf-8");
    setResponseHeader(event, "Content-Disposition", `attachment; filename="connections-audit.csv"`);
    setResponseHeader(event, "Cache-Control", "private, no-store");
    return auditCsv(views);
  }
  const total = Number(rows.audit_count?.[0]?.count ?? 0) || 0;
  return { views, total, page, limit };
});
