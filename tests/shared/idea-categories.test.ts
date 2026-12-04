import { describe, expect, it } from "vitest";
import {
  CATEGORY_REFUSAL_TEXT,
  DEFAULT_IDEA_CATEGORIES,
  activeCategoryCount,
  categoryAllowedForIdea,
  categoryLabelOf,
  checkCategoryLabel,
  decideCategoryAdd,
  decideCategoryDelete,
  decideCategoryUnarchive,
  normalizeCategoryLabel,
  offeredCategories,
  planCategorySeed,
} from "#core/shared/ideas/categories";
import { categorySeedName, type IdeaCategoryRow } from "#core/shared/ideas/records";
import { ideaCategorySeedId } from "#core/server/utils/idea-ids";

const ORG_A = "11111111-1111-4111-8111-111111111111";
const ORG_B = "22222222-2222-4222-8222-222222222222";

const cat = (id: string, label: string, over: Partial<IdeaCategoryRow> = {}): IdeaCategoryRow => ({ id, label, archived: false, ...over });

describe("the default seed", () => {
  it("is the spec's list, in order", () => {
    expect(DEFAULT_IDEA_CATEGORIES.map((c) => c.label)).toEqual([
      "Amenities and shared spaces",
      "Building and grounds",
      "Safety and security",
      "Social and events",
      "Sustainability",
      "Rules and policies",
      "Other",
    ]);
  });

  it("writes the defaults only for a community that has none", () => {
    const rows = planCategorySeed(ORG_A, []);
    expect(rows.map((r) => [r.label, r.sort, r.organization, r.archived])).toEqual(
      DEFAULT_IDEA_CATEGORIES.map((c, i) => [c.label, i + 1, ORG_A, false])
    );
    expect(planCategorySeed(ORG_A, [cat("x", "Parking", { archived: true })])).toEqual([]);
    expect(planCategorySeed("", [])).toEqual([]);
  });

  it("names each row by community and key, so two first reads write one set", () => {
    const first = planCategorySeed(ORG_A, []).map((r) => ideaCategorySeedId(r.seedName));
    const again = planCategorySeed(ORG_A, []).map((r) => ideaCategorySeedId(r.seedName));
    expect(again).toEqual(first);
    expect(new Set(first).size).toBe(DEFAULT_IDEA_CATEGORIES.length);
    for (const id of first) expect(id).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-5[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/);
  });

  it("gives another community other ids", () => {
    const a = planCategorySeed(ORG_A, []).map((r) => ideaCategorySeedId(r.seedName));
    const b = planCategorySeed(ORG_B, []).map((r) => ideaCategorySeedId(r.seedName));
    expect(a.filter((id) => b.includes(id))).toEqual([]);
  });

  it("pins the name and the id, so a deploy never re-seeds a community", () => {
    expect(categorySeedName(ORG_A, "amenities")).toBe(`idea-category:${ORG_A}:amenities`);
    expect(ideaCategorySeedId(categorySeedName(ORG_A, "amenities"))).toBe(ideaCategorySeedId(`idea-category:${ORG_A}:amenities`));
  });
});

describe("labels", () => {
  const list = [cat("a", "Parking"), cat("b", "Old garden", { archived: true })];

  it("are trimmed with whitespace collapsed", () => {
    expect(normalizeCategoryLabel("  Pool   and  gym ")).toBe("Pool and gym");
    expect(checkCategoryLabel("  Pool   and  gym ", list)).toEqual({ ok: true, label: "Pool and gym" });
  });

  it("are 1 to 60 characters", () => {
    expect(checkCategoryLabel("   ", list)).toEqual({ ok: false, reason: "empty" });
    expect(checkCategoryLabel(42, list)).toEqual({ ok: false, reason: "empty" });
    expect(checkCategoryLabel("x".repeat(60), list).ok).toBe(true);
    expect(checkCategoryLabel("x".repeat(61), list)).toEqual({ ok: false, reason: "too_long" });
  });

  it("are unique in the community with case ignored, archived ones included", () => {
    expect(checkCategoryLabel("PARKING", list)).toEqual({ ok: false, reason: "duplicate" });
    expect(checkCategoryLabel("old  garden", list)).toEqual({ ok: false, reason: "duplicate" });
  });

  it("a rename does not clash with itself", () => {
    expect(checkCategoryLabel("parking", list, "a")).toEqual({ ok: true, label: "parking" });
    expect(checkCategoryLabel("parking", list, "b")).toEqual({ ok: false, reason: "duplicate" });
  });
});

describe("the active limit", () => {
  const twenty = Array.from({ length: 20 }, (_, i) => cat(`c${i}`, `Category ${i}`));

  it("refuses a 21st active category", () => {
    expect(activeCategoryCount(twenty)).toBe(20);
    expect(decideCategoryAdd("Another", twenty)).toEqual({ ok: false, reason: "too_many" });
    expect(decideCategoryAdd("Another", twenty.slice(1)).ok).toBe(true);
  });

  it("archived ones do not count, until unarchived", () => {
    const withArchived = [...twenty.slice(1), cat("z", "Archived", { archived: true })];
    expect(decideCategoryAdd("Another", withArchived).ok).toBe(true);
    expect(decideCategoryUnarchive("z", withArchived)).toEqual({ ok: true });
    expect(decideCategoryUnarchive("z", [...twenty, cat("z", "Archived", { archived: true })])).toEqual({ ok: false, reason: "too_many" });
    expect(decideCategoryUnarchive("missing", twenty)).toEqual({ ok: false, reason: "not_found" });
    expect(decideCategoryUnarchive("c0", twenty)).toEqual({ ok: true });
  });
});

describe("archive vs delete", () => {
  it("deletes an unused category, refuses one in use", () => {
    expect(decideCategoryDelete(0)).toEqual({ ok: true });
    expect(decideCategoryDelete(3)).toEqual({ ok: false, reason: "in_use" });
    expect(CATEGORY_REFUSAL_TEXT.in_use).toMatch(/Archive it instead/);
  });

  it("an archived category is not offered for a new idea but stays on old ones", () => {
    const list = [cat("b", "Second", { sort: 2 }), cat("a", "First", { sort: 1 }), cat("x", "Gone", { archived: true, sort: 0 })];
    expect(offeredCategories(list).map((c) => c.id)).toEqual(["a", "b"]);
    expect(categoryAllowedForIdea("x", list)).toBe(false);
    expect(categoryAllowedForIdea("x", list, "x")).toBe(true);
    expect(categoryAllowedForIdea("x", list, { id: "x" })).toBe(true);
    expect(categoryAllowedForIdea("a", list)).toBe(true);
    expect(categoryAllowedForIdea(null, list)).toBe(true);
  });

  it("another community's category is never in the list, so never allowed", () => {
    expect(categoryAllowedForIdea("other-org-cat", [cat("a", "First")])).toBe(false);
  });

  it("no category shows as Other", () => {
    expect(categoryLabelOf(null)).toBe("Other");
    expect(categoryLabelOf({ label: "  " })).toBe("Other");
    expect(categoryLabelOf({ label: "Parking" })).toBe("Parking");
  });
});
