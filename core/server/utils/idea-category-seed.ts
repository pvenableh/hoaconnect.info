/**
 * A community's idea categories, seeded on first use (docs/spec-ideas.md,
 * "The records" › hoa_idea_categories; Decided 7).
 *
 * The first read that finds none writes DEFAULT_IDEA_CATEGORIES in one
 * create. Each row's id is a UUIDv5 of (organization, default key)
 * (`planCategorySeed` + `ideaCategorySeedId`), and a multi-row create is one
 * transaction, so two first reads at once write one set: the loser's create
 * fails on the taken ids (RECORD_NOT_UNIQUE) and it reads the winner's rows.
 */
import * as sdk from "@directus/sdk";
import { planCategorySeed } from "#core/shared/ideas/categories";
import { ideaCategorySeedId } from "./idea-ids";
import { IDEA_CATEGORY_FIELDS, ideaCategoriesSpec } from "./idea-reads";

const isDuplicate = (e: any) =>
  (Array.isArray(e?.errors) && e.errors.some((x: any) => x?.extensions?.code === "RECORD_NOT_UNIQUE")) ||
  e?.code === "RECORD_NOT_UNIQUE";

const bySort = (a: any, b: any) => (Number(a?.sort) || 0) - (Number(b?.sort) || 0);

/**
 * The community's categories: `existing` as read, or, when it read none, the
 * defaults just written (or written a moment ago by a racing request).
 */
export async function ensureIdeaCategories(orgId: string, existing: readonly any[] | undefined): Promise<any[]> {
  const rows = [...(existing ?? [])];
  const plan = planCategorySeed(orgId, rows);
  if (!plan.length) return rows.sort(bySort);
  const directus = getTypedDirectus();
  const seed = plan.map(({ seedName, ...row }) => ({ id: ideaCategorySeedId(seedName), ...row }));
  try {
    const created = (await directus.request((sdk as any).createItems("hoa_idea_categories", seed, { fields: [...IDEA_CATEGORY_FIELDS] }))) as any[];
    return (created?.length ? created : seed).slice().sort(bySort);
  } catch (e) {
    if (!isDuplicate(e)) throw e;
    const again = await readItemsBatch({ cats: ideaCategoriesSpec(orgId) });
    return [...(again.cats ?? [])].sort(bySort);
  }
}
