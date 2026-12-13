/**
 * Several `readItems` reads as ONE Directus request (GraphQL), with rows shaped
 * as the REST reads return them: the same values (checked against live data),
 * though a row's keys may come in another order.
 *
 * Why: Directus spends ~40ms of CPU on every authenticated request (token,
 * permissions) in a single Node process, so concurrent REST reads queue behind
 * each other: four reads ≈ 230ms, the same four as one GraphQL query ≈ 105ms.
 * A route that needs several independent reads gets them in one request here.
 *
 * Callers write ordinary REST specs (dotted `fields`, `filter`, `deep`, `sort`,
 * `limit`). GraphQL needs to know which fields are relations: a bare m2o field
 * is selected as `field { id }` and flattened back to its id, a filter on an
 * m2o compares `{ id: ... }`, and `deep` becomes arguments on the nested field.
 * GraphQL also sends a decimal as a number (100) where REST sends text
 * ("100.00"), so decimals go back to text at their column's scale. The
 * relations and the decimal scales come from the layout saved with the code
 * (pnpm snapshot:layout), then from a `/graphql/system` read made in the
 * background a minute after an instance starts and every half hour after
 * (LAYOUT_TIMING). If GraphQL refuses a query, the specs run as parallel
 * REST reads, so the batch is never wronger than the reads it replaces.
 * Related primary keys are assumed to be `id`.
 */
import { aggregate, readItems } from "@directus/sdk";
import { directusFetch } from "#core/server/utils/directus-fetch";
import { LAYOUT_QUERY, layoutOf, type DirectusLayout } from "#core/server/utils/directus-layout";
import savedLayout from "#core/server/generated/directus-layout.json";

export interface ReadSpec {
  collection: string;
  fields: readonly string[];
  filter?: Record<string, unknown>;
  deep?: Record<string, unknown>;
  sort?: readonly string[];
  limit?: number;
  offset?: number;
}

/**
 * A row count, REST's `aggregate: { count: "*" }`, optionally grouped by
 * the collection's own fields (an m2o groups by its raw key). Rows come back
 * as REST returns them: the group's fields and `count` as text
 * ({ event_type, count: "3" }). GraphQL's
 * `countAll` reads null under groupBy, so the batch counts primary keys.
 */
export interface CountSpec {
  collection: string;
  count: "*";
  groupBy?: readonly string[];
  filter?: Record<string, unknown>;
  limit?: number;
}

export type BatchSpec = ReadSpec | CountSpec;
const isCount = (s: BatchSpec): s is CountSpec => "count" in s;

/** `collection.field` → the collection it points at (m2o fields, o2m aliases), or a decimal's scale. */
export interface RelationMap {
  m2o: Map<string, string>;
  o2m: Map<string, string>;
  decimals: Map<string, number>;
  /**
   * Each collection's fields, when the map was built from the whole schema. A
   * REST read silently leaves out a field the collection does not have;
   * GraphQL refuses the whole query. With this, the batch leaves it out too.
   */
  fields?: Map<string, Set<string>>;
}

/**
 * Where the map comes from. A new server instance starts from the layout saved
 * with the code (pnpm snapshot:layout) and reads the live one later: the read
 * is ~300 KB and enough work that Directus turned other requests away "under
 * pressure" when it ran in an instance's first, busiest moments. The live read
 * then repeats every half hour, so a schema change made since the save is seen
 * within about a minute of a start and half an hour after that. A failed read
 * waits a little before the next try rather than trying on every request.
 */
export const LAYOUT_TIMING = {
  /** After an instance's first batch, before its first live read; plus up to half again, so instances started together spread out. */
  firstReadMs: 60_000,
  refreshMs: 30 * 60_000,
  retryMs: 2 * 60_000,
};
let relations: { map: RelationMap; nextReadAt: number } | null = null;
let loading: Promise<void> | null = null;

/**
 * Build the map from Directus relation rows and field rows (`type`,
 * `schema.numeric_scale`). `allFields`: the field rows are the whole schema,
 * so a field missing from them does not exist.
 */
export function relationMapOf(rows: readonly any[], fields: readonly any[] = [], allFields = false): RelationMap {
  const m2o = new Map<string, string>();
  const o2m = new Map<string, string>();
  const decimals = new Map<string, number>();
  const known = new Map<string, Set<string>>();
  for (const f of fields) {
    if (f?.type === "decimal" && f.collection && f.field) decimals.set(`${f.collection}.${f.field}`, Number(f.schema?.numeric_scale ?? 0));
    if (allFields && f?.collection && f.field) {
      if (!known.has(f.collection)) known.set(f.collection, new Set());
      known.get(f.collection)!.add(f.field);
    }
  }
  for (const r of rows) {
    if (!r?.collection || !r?.field || !r?.related_collection) continue; // m2a and the like: not handled
    m2o.set(`${r.collection}.${r.field}`, r.related_collection);
    if (r.meta?.one_field) o2m.set(`${r.related_collection}.${r.meta.one_field}`, r.collection);
  }
  return allFields ? { m2o, o2m, decimals, fields: known } : { m2o, o2m, decimals };
}

/** The map from a saved or freshly read layout: it lists the whole schema, so a field missing from it does not exist. */
export function relationMapFromLayout(layout: DirectusLayout): RelationMap {
  return {
    m2o: new Map(Object.entries(layout.m2o)),
    o2m: new Map(Object.entries(layout.o2m)),
    decimals: new Map(Object.entries(layout.decimals)),
    fields: new Map(Object.entries(layout.fields).map(([c, f]) => [c, new Set(f)])),
  };
}

function loadRelations(): void {
  if (loading) return;
  const config = useRuntimeConfig();
  loading = fetch(`${config.directus.url}/graphql/system`, {
    method: "POST",
    headers: { Authorization: `Bearer ${config.directus.staticToken}`, "content-type": "application/json" },
    body: JSON.stringify({ query: LAYOUT_QUERY }),
  })
    .then(async (r) => {
      const body = (await r.json()) as any;
      if (!r.ok || body?.errors?.length || !body?.data?.relations) throw new Error(`schema read ${r.status}`);
      relations = {
        map: relationMapFromLayout(layoutOf(body.data.relations, body.data.fields ?? [])),
        nextReadAt: Date.now() + LAYOUT_TIMING.refreshMs,
      };
    })
    .catch((e) => {
      console.warn("[directus-graphql] layout read failed; keeping the one in use:", e?.message ?? e);
      if (relations) relations.nextReadAt = Date.now() + LAYOUT_TIMING.retryMs;
    })
    .finally(() => (loading = null));
}

/**
 * The schema map: the saved layout until the live one has been read, and the
 * live one after. Reads the live layout in the background, never while a
 * request waits, and never in an instance's first minute.
 */
function currentRelations(): RelationMap | null {
  const now = Date.now();
  if (!relations) {
    const wait = LAYOUT_TIMING.firstReadMs * (1 + Math.random() * 0.5);
    relations = { map: relationMapFromLayout(savedLayout as DirectusLayout), nextReadAt: now + wait };
    // Read on time even if no batch comes then; an instance that is paused
    // meanwhile reads at its next batch instead (below).
    (setTimeout(loadRelations, wait) as unknown as { unref?: () => void }).unref?.();
  } else if (now >= relations.nextReadAt) {
    loadRelations();
  }
  return relations.map;
}

/**
 * Of `fields`, the ones the collection has, by the layout in use (the saved
 * snapshot until the live one is read). A REST read naming a field that does
 * not exist is refused whole, so a field a schema script has yet to add is
 * named only once it is there (PB.9a's `bill_monthly`).
 */
export function liveFieldsOf(collection: string, fields: readonly string[]): string[] {
  const known = currentRelations()?.fields?.get(collection);
  return known ? fields.filter((f) => known.has(f)) : [];
}

// ── Query building (pure; exported for tests) ────────────────────────────────

/** A field tree: name → subtree (empty for a leaf). */
type Tree = Map<string, Tree>;

function treeOf(fields: readonly string[]): Tree {
  const root: Tree = new Map();
  for (const f of fields) {
    if (f.includes("*")) throw new Error(`wildcard field ${f} is not supported`);
    let node = root;
    for (const part of f.split(".")) {
      if (!node.has(part)) node.set(part, new Map());
      node = node.get(part)!;
    }
  }
  return root;
}

/** A JS value as a GraphQL input literal. */
export function gqlLiteral(v: unknown): string {
  if (v === null || v === undefined) return "null";
  if (Array.isArray(v)) return `[${v.map(gqlLiteral).join(", ")}]`;
  if (typeof v === "object") {
    return `{${Object.entries(v as Record<string, unknown>)
      .filter(([, x]) => x !== undefined)
      .map(([k, x]) => `${k}: ${gqlLiteral(x)}`)
      .join(", ")}}`;
  }
  if (typeof v === "string") return JSON.stringify(v);
  if (typeof v === "number" || typeof v === "boolean") return String(v);
  throw new Error(`cannot write ${typeof v} into a GraphQL query`);
}

const isOperatorObject = (v: unknown) =>
  !!v && typeof v === "object" && !Array.isArray(v) && Object.keys(v as object).some((k) => k.startsWith("_"));

/** A REST filter rewritten for GraphQL: an operator on an m2o field compares the related `id`. */
export function gqlFilter(collection: string, filter: unknown, rel: RelationMap): unknown {
  if (!filter || typeof filter !== "object" || Array.isArray(filter)) return filter;
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(filter as Record<string, unknown>)) {
    if (k === "_and" || k === "_or") {
      out[k] = (v as unknown[]).map((f) => gqlFilter(collection, f, rel));
    } else if (k.startsWith("_")) {
      out[k] = v;
    } else if (rel.m2o.has(`${collection}.${k}`)) {
      const related = rel.m2o.get(`${collection}.${k}`)!;
      // `{ user: { _eq: x } }` compares the id; `{ user: { status: ... } }` or `_and`/`_or` reach into the related row.
      const keys = Object.keys((v ?? {}) as object);
      const comparesId = isOperatorObject(v) && keys.every((op) => op.startsWith("_") && op !== "_and" && op !== "_or");
      out[k] = comparesId ? { id: v } : gqlFilter(related, v, rel);
    } else if (rel.o2m.has(`${collection}.${k}`)) {
      out[k] = gqlFilter(rel.o2m.get(`${collection}.${k}`)!, v, rel);
    } else {
      out[k] = v;
    }
  }
  return out;
}

function argsOf(
  collection: string,
  a: { filter?: unknown; sort?: unknown; limit?: unknown; offset?: unknown; groupBy?: unknown },
  rel: RelationMap
): string {
  const parts: string[] = [];
  if (a.filter) parts.push(`filter: ${gqlLiteral(gqlFilter(collection, a.filter, rel))}`);
  if (a.sort) parts.push(`sort: ${gqlLiteral(a.sort)}`);
  if (a.groupBy) parts.push(`groupBy: ${gqlLiteral(a.groupBy)}`);
  if (a.limit !== undefined) parts.push(`limit: ${gqlLiteral(a.limit)}`);
  if (a.offset !== undefined) parts.push(`offset: ${gqlLiteral(a.offset)}`);
  return parts.length ? `(${parts.join(", ")})` : "";
}

function selection(collection: string, tree: Tree, deep: Record<string, any> | undefined, rel: RelationMap): string {
  const parts: string[] = [];
  const known = rel.fields?.get(collection);
  for (const [name, sub] of tree) {
    // As REST does: a field the collection does not have is left out of the row.
    if (known && !known.has(name)) continue;
    const m2o = rel.m2o.get(`${collection}.${name}`);
    const o2m = rel.o2m.get(`${collection}.${name}`);
    const related = m2o ?? o2m;
    if (!related) {
      if (sub.size) throw new Error(`${collection}.${name} is not a relation`);
      parts.push(name);
      continue;
    }
    const d = deep?.[name] as Record<string, any> | undefined;
    const args = d ? argsOf(related, { filter: d._filter, sort: d._sort, limit: d._limit }, rel) : "";
    parts.push(`${name}${args} { ${sub.size ? selection(related, sub, d, rel) : "id"} }`);
  }
  return parts.join(" ");
}

/** The GraphQL query for a batch of specs, one aliased root field per key. */
export function buildBatchQuery(specs: Record<string, BatchSpec>, rel: RelationMap): string {
  const roots = Object.entries(specs).map(([key, s]) => {
    if (!/^[A-Za-z_][A-Za-z0-9_]*$/.test(key)) throw new Error(`batch key ${key} is not a GraphQL name`);
    if (isCount(s)) {
      for (const g of s.groupBy ?? []) {
        // An m2o groups by its raw key, as REST does ({ channel: "<id>" }); an o2m or a dotted path cannot.
        if (g.includes(".") || rel.o2m.has(`${s.collection}.${g}`)) throw new Error(`groupBy ${g} is not a field of ${s.collection}`);
      }
      return `${key}: ${s.collection}_aggregated${argsOf(s.collection, s, rel)} { group count { id } }`;
    }
    return `${key}: ${s.collection}${argsOf(s.collection, s, rel)} { ${selection(s.collection, treeOf(s.fields), s.deep as any, rel)} }`;
  });
  return `query {\n  ${roots.join("\n  ")}\n}`;
}

/**
 * GraphQL rows back to REST's shape: a relation selected only for its id
 * becomes that id, and a decimal becomes text at its scale ("100.00").
 */
export function restShaped(collection: string, fields: readonly string[], rows: readonly any[], rel: RelationMap): any[] {
  const flatten = (c: string, tree: Tree, row: any): any => {
    if (!row || typeof row !== "object") return row;
    const out: Record<string, unknown> = { ...row };
    for (const [name, sub] of tree) {
      if (!(name in out)) continue;
      const scale = rel.decimals.get(`${c}.${name}`);
      if (scale !== undefined) {
        if (typeof out[name] === "number") out[name] = (out[name] as number).toFixed(scale);
        continue;
      }
      const related = rel.m2o.get(`${c}.${name}`) ?? rel.o2m.get(`${c}.${name}`);
      if (!related) continue;
      const v = out[name];
      const one = (x: any) => (sub.size ? flatten(related, sub, x) : x && typeof x === "object" ? x.id ?? null : x);
      out[name] = Array.isArray(v) ? v.map(one) : v == null ? v : one(v);
    }
    return out;
  };
  const tree = treeOf(fields);
  return rows.map((r) => flatten(collection, tree, r));
}

/** GraphQL count rows back to REST's: the group's fields and `count` as text. */
export function restCounts(rows: readonly any[]): any[] {
  return rows.map((r) => ({ ...(r?.group ?? {}), count: String(r?.count?.id ?? 0) }));
}

// ── The batch ────────────────────────────────────────────────────────────────

function restRead(s: BatchSpec): Promise<any[]> {
  if (isCount(s)) {
    return getTypedDirectus()
      .request(
        aggregate(s.collection as any, {
          aggregate: { count: "*" },
          ...(s.groupBy ? { groupBy: [...s.groupBy] } : {}),
          query: { ...(s.filter ? { filter: s.filter } : {}), ...(s.limit !== undefined ? { limit: s.limit } : {}) },
        } as any)
      )
      .then((r) => ((r ?? []) as any[]));
  }
  return getTypedDirectus()
    .request(
      readItems(s.collection as any, {
        fields: [...s.fields] as any,
        ...(s.filter ? { filter: s.filter as any } : {}),
        ...(s.deep ? { deep: s.deep as any } : {}),
        ...(s.sort ? { sort: [...s.sort] as any } : {}),
        ...(s.limit !== undefined ? { limit: s.limit } : {}),
        ...(s.offset !== undefined ? { offset: s.offset } : {}),
      })
    )
    .then((r) => ((r ?? []) as any[]));
}

/** The same specs as parallel REST reads: the fallback, and what tests run against a fake Directus. */
export async function readItemsBatchRest<K extends string>(specs: { [P in K]?: BatchSpec }): Promise<Record<K, any[]>> {
  const keys = (Object.keys(specs) as K[]).filter((k) => specs[k] != null);
  const rows = await Promise.all(keys.map((k) => restRead(specs[k]!)));
  return Object.fromEntries(keys.map((k, i) => [k, rows[i]])) as Record<K, any[]>;
}

/**
 * The rows for each spec, as `readItems` (or `aggregate`, for a CountSpec) would return them, read in one
 * GraphQL request when the relation map is loaded, else as parallel REST reads.
 */
export async function readItemsBatch<K extends string>(given: { [P in K]?: BatchSpec }): Promise<Record<K, any[]>> {
  // A spec left out by a conditional spread is simply not read.
  const specs = Object.fromEntries(Object.entries(given).filter(([, v]) => v != null)) as Record<K, BatchSpec>;
  const rel = currentRelations();
  if (!rel) return readItemsBatchRest(specs);
  let query: string;
  try {
    query = buildBatchQuery(specs, rel);
  } catch (e: any) {
    console.warn("[directus-graphql] cannot batch; using REST:", e?.message ?? e);
    return readItemsBatchRest(specs);
  }
  const config = useRuntimeConfig();
  const res = await directusFetch(
    `${config.directus.url}/graphql`,
    {
      method: "POST",
      headers: { Authorization: `Bearer ${config.directus.staticToken}`, "content-type": "application/json" },
      body: JSON.stringify({ query }),
    },
    { readOnly: true }
  );
  const body = (await res.json().catch(() => null)) as { data?: Record<string, any[]>; errors?: any[] } | null;
  if (!res.ok || !body?.data || body.errors?.length) {
    // A query GraphQL refuses (a field type it reads differently, a schema
    // change) must not break the page: the REST reads give the same answer.
    console.warn("[directus-graphql] query refused; using REST:", JSON.stringify(body?.errors ?? res.status).slice(0, 500));
    return readItemsBatchRest(specs);
  }
  const out = {} as Record<K, any[]>;
  for (const k of Object.keys(specs) as K[]) {
    const s = specs[k];
    out[k] = isCount(s) ? restCounts(body.data[k] ?? []) : restShaped(s.collection, s.fields, body.data[k] ?? [], rel);
  }
  return out;
}
