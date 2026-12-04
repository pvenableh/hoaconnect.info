/**
 * A community's space types, seeded on first use (docs/spec-spaces.md, "The
 * records" › hoa_space_types; Decided 5). As idea-category-seed.ts does it:
 *
 * The first read that finds none writes DEFAULT_SPACE_TYPES in one create.
 * Each row's id is a UUIDv5 of (organization, default key)
 * (`planSpaceTypeSeed` + `spaceTypeSeedId`), and a multi-row create is one
 * transaction, so two first reads at once write one set: the loser's create
 * fails on the taken ids (RECORD_NOT_UNIQUE) and it reads the winner's rows.
 */
import * as sdk from "@directus/sdk";
import { planSpaceTypeSeed } from "#core/shared/spaces/types";
import { spaceTypeSeedId } from "./space-ids";
import { SPACE_TYPE_FIELDS, spaceTypesSpec } from "./space-reads";

const isDuplicate = (e: any) =>
  (Array.isArray(e?.errors) && e.errors.some((x: any) => x?.extensions?.code === "RECORD_NOT_UNIQUE")) ||
  e?.code === "RECORD_NOT_UNIQUE";

const bySort = (a: any, b: any) => (Number(a?.sort) || 0) - (Number(b?.sort) || 0);

/**
 * The community's types: `existing` as read, or, when it read none, the
 * defaults just written (or written a moment ago by a racing request).
 */
export async function ensureSpaceTypes(orgId: string, existing: readonly any[] | undefined): Promise<any[]> {
  const rows = [...(existing ?? [])];
  const plan = planSpaceTypeSeed(orgId, rows);
  if (!plan.length) return rows.sort(bySort);
  const seed = plan.map(({ seedName, key: _key, ...row }) => ({ id: spaceTypeSeedId(seedName), ...row }));
  try {
    const created = (await getTypedDirectus().request((sdk as any).createItems("hoa_space_types", seed, { fields: [...SPACE_TYPE_FIELDS] }))) as any[];
    return (created?.length ? created : seed).slice().sort(bySort);
  } catch (e) {
    if (!isDuplicate(e)) throw e;
    const again = await readItemsBatch({ types: spaceTypesSpec(orgId) });
    return [...(again.types ?? [])].sort(bySort);
  }
}
