/**
 * The connections audit (GET /api/org/connections/audit): the filter from
 * the query, the batch specs, the row shape and the CSV.
 */
import type { BatchSpec } from "#core/server/utils/directus-graphql";
import { toCsv } from "#core/shared/export/csv";
import { VIEW_KIND_LABELS, PROVIDER_LABELS, connectionProviderOf, connectionViewKindOf } from "#core/shared/connections/records";

/** The most rows one CSV carries. */
export const AUDIT_CSV_MAX = 10_000;

const AUDIT_FIELDS = [
  "id",
  "date_created",
  "kind",
  "subject",
  "user.id",
  "user.first_name",
  "user.last_name",
  "connection.id",
  "connection.label",
  "connection.provider",
  "connection.category",
] as const;

const DATE = /^\d{4}-\d{2}-\d{2}$/;
const ID = /^[A-Za-z0-9-]{1,64}$/;
const DAY_MS = 24 * 60 * 60 * 1000;

/** A date (UTC day) or a timestamp; `endOfDay` makes a date reach to the next day's start. */
function boundOf(value: unknown, endOfDay: boolean): string | null | false {
  if (value === undefined || value === null || value === "") return null;
  const v = String(value);
  if (DATE.test(v)) {
    const t = Date.parse(`${v}T00:00:00.000Z`);
    if (Number.isNaN(t)) return false;
    return new Date(endOfDay ? t + DAY_MS : t).toISOString();
  }
  const t = Date.parse(v);
  return Number.isNaN(t) ? false : new Date(t).toISOString();
}

/**
 * The Directus filter for the query's `user`, `kind`, `from` and `to`, always
 * inside `orgId`. Null when a filter is not valid.
 */
export function auditFilterOf(orgId: string, q: Record<string, unknown>): Record<string, unknown> | null {
  const and: Record<string, unknown>[] = [{ organization: { _eq: orgId } }];
  if (q.user !== undefined && q.user !== "") {
    if (!ID.test(String(q.user))) return null;
    and.push({ user: { _eq: String(q.user) } });
  }
  if (q.kind !== undefined && q.kind !== "") {
    const kind = connectionViewKindOf(q.kind);
    if (!kind) return null;
    and.push({ kind: { _eq: kind } });
  }
  const from = boundOf(q.from, false);
  const to = boundOf(q.to, true);
  if (from === false || to === false) return null;
  if (from) and.push({ date_created: { _gte: from } });
  if (to) and.push({ date_created: DATE.test(String(q.to)) ? { _lt: to } : { _lte: to } });
  return { _and: and };
}

export function auditSpecs(filter: Record<string, unknown>, offset: number, limit: number): Record<"audit_rows" | "audit_count", BatchSpec> {
  return {
    audit_rows: { collection: "hoa_connection_views", filter, fields: AUDIT_FIELDS, sort: ["-date_created", "-id"], limit, offset },
    audit_count: { collection: "hoa_connection_views", filter, count: "*" },
  };
}

export interface AuditRowOut {
  readonly id: string;
  readonly at: string | null;
  readonly kind: string;
  readonly kindLabel: string;
  readonly subject: string | null;
  readonly user: { readonly id: string; readonly name: string } | null;
  readonly connection: { readonly id: string; readonly label: string | null; readonly provider: string | null } | null;
}

const idOf = (v: unknown) => (v && typeof v === "object" ? ((v as { id?: string }).id ?? null) : typeof v === "string" ? v : null);

export function auditRowOut(row: any): AuditRowOut {
  const kind = connectionViewKindOf(row?.kind);
  const userId = idOf(row?.user);
  const name = row?.user && typeof row.user === "object" ? [row.user.first_name, row.user.last_name].filter(Boolean).join(" ").trim() : "";
  const connId = idOf(row?.connection);
  return {
    id: String(row?.id ?? ""),
    at: row?.date_created ?? null,
    kind: kind ?? String(row?.kind ?? ""),
    kindLabel: kind ? VIEW_KIND_LABELS[kind] : String(row?.kind ?? ""),
    subject: row?.subject ?? null,
    // A person or connection since removed reads as null (SET NULL).
    user: userId ? { id: userId, name: name || "Unknown person" } : null,
    connection: connId ? { id: connId, label: row.connection?.label ?? null, provider: row.connection?.provider ?? null } : null,
  };
}

/** A cell a spreadsheet would run as a formula gets a leading apostrophe. */
function safeCell(v: string | null): string {
  const s = v ?? "";
  return /^[=+\-@\t\r]/.test(s) ? `'${s}` : s;
}

export function auditCsv(rows: readonly AuditRowOut[]): string {
  return toCsv(
    ["When (UTC)", "Person", "Opened", "Subject", "Connection", "Provider"],
    rows.map((r) => {
      const p = connectionProviderOf(r.connection?.provider);
      return [
        r.at ?? "",
        safeCell(r.user?.name ?? "Removed person"),
        r.kindLabel,
        safeCell(r.subject),
        safeCell(r.connection?.label ?? "Removed connection"),
        p ? PROVIDER_LABELS[p] : "",
      ];
    })
  );
}
