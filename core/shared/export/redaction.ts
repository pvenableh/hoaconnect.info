/**
 * Tier redaction for the Data Trust export.
 *
 * Only the `shareable` tier redacts anything; `full` is verbatim by definition —
 * it is the community's own copy, and an anti-lock-in promise that quietly
 * withheld fields from the board would not be worth making.
 *
 * Redacted fields are NULLED rather than deleted. Dropping the key would make a
 * shareable archive structurally different from a full one, and anything reading
 * it later (the Phase 4 transition wizard, a successor's import tool) would have
 * to guess whether a missing column meant "empty" or "withheld". A null plus the
 * manifest's `redacted` list says exactly which it was.
 *
 * `omit` is the one exception to "full is verbatim": columns no copy may carry
 * (sealed credentials). They are left out of the read itself (`exportFields`)
 * and, belt and braces, deleted from every row in every tier. The manifest's
 * `omitted` list says so.
 *
 * Pure: no Directus, no fs, no H3.
 */

import type { ExportEntry, ExportTier } from "./collections";

export type Row = Record<string, unknown>;

/** Fields this entry redacts in this tier — empty unless the tier is shareable. */
export function redactedFields(entry: ExportEntry, tier: ExportTier): readonly string[] {
  if (tier !== "shareable") return [];
  return entry.redact ?? [];
}

/** Fields this entry leaves out of every tier, full included. */
export function omittedFields(entry: ExportEntry): readonly string[] {
  return entry.omit ?? [];
}

/**
 * The fields to read for an entry: `["*"]`, or, when it omits any, every
 * column of the collection but those, so an omitted value never crosses the
 * wire. `columns` is the collection's field list from the schema; an entry
 * that omits but whose columns are unknown throws rather than read `*`.
 */
export function exportFields(entry: ExportEntry, columns: readonly string[] | undefined): string[] {
  const omit = omittedFields(entry);
  if (omit.length === 0) return ["*"];
  if (!columns?.length) throw new Error(`No columns known for ${entry.collection}; refusing to read it with *`);
  return columns.filter((c) => !omit.includes(c));
}

/** A copy of `row` without the omitted fields and with the tier's redacted fields set to null. */
export function redactRow(entry: ExportEntry, tier: ExportTier, row: Row): Row {
  const fields = redactedFields(entry, tier);
  const omit = omittedFields(entry);
  if (fields.length === 0 && !omit.some((f) => f in row)) return row;
  const out: Row = { ...row };
  for (const field of omit) delete out[field];
  for (const field of fields) {
    // Only null a field the row actually has, so redaction never invents columns.
    if (field in out) out[field] = null;
  }
  return out;
}

export function redactRows(
  entry: ExportEntry,
  tier: ExportTier,
  rows: readonly Row[]
): Row[] {
  const fields = redactedFields(entry, tier);
  if (fields.length === 0 && omittedFields(entry).length === 0) return [...rows];
  return rows.map((row) => redactRow(entry, tier, row));
}
