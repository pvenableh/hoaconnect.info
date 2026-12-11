/**
 * The Directus layout the batch reader needs, in a compact, saveable shape:
 * relations (m2o, and the o2m alias each one names), decimal scales, and every
 * collection's fields. `scripts/snapshot-directus-layout.ts` saves it from the
 * live schema; directus-graphql.ts starts from that file and refreshes it.
 */

/** The one GraphQL read of the whole layout. */
export const LAYOUT_QUERY =
  "{ relations { collection field related_collection meta { one_field } } fields { collection field type schema { numeric_scale } } }";

export interface DirectusLayout {
  /** `collection.field` → the collection it points at. */
  m2o: Record<string, string>;
  /** `collection.alias` → the collection whose rows it lists. */
  o2m: Record<string, string>;
  /** `collection.field` → the decimal's scale. */
  decimals: Record<string, number>;
  /** collection → every field it has. */
  fields: Record<string, string[]>;
}

/** The layout from Directus relation rows and field rows (`type`, `schema.numeric_scale`). */
export function layoutOf(relationRows: readonly any[], fieldRows: readonly any[]): DirectusLayout {
  const layout: DirectusLayout = { m2o: {}, o2m: {}, decimals: {}, fields: {} };
  for (const f of fieldRows) {
    if (!f?.collection || !f.field) continue;
    (layout.fields[f.collection] ??= []).push(f.field);
    if (f.type === "decimal") layout.decimals[`${f.collection}.${f.field}`] = Number(f.schema?.numeric_scale ?? 0);
  }
  for (const r of relationRows) {
    if (!r?.collection || !r?.field || !r?.related_collection) continue; // m2a and the like: not handled
    layout.m2o[`${r.collection}.${r.field}`] = r.related_collection;
    if (r.meta?.one_field) layout.o2m[`${r.related_collection}.${r.meta.one_field}`] = r.collection;
  }
  for (const c of Object.keys(layout.fields)) layout.fields[c]!.sort();
  return layout;
}
