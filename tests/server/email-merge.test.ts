import { describe, expect, it } from "vitest";
import { applyMergeFields, findUnknownTags, MERGE_FIELDS, SAMPLE_MERGE_VALUES } from "#core/server/utils/email-merge";
import { defaultSalutations, mergeFieldGroups, MERGE_FIELD_REGISTRY } from "#core/shared/email/merge-fields";

describe("applyMergeFields", () => {
  it("substitutes values, case-insensitively and with inner spaces", () => {
    const v = { first_name: "Ana", org_name: "Oak HOA" };
    expect(applyMergeFields("Hi {{first_name}}, {{ FIRST_NAME }} {{  Org_Name  }}", v)).toBe("Hi Ana, Ana Oak HOA");
  });

  it("uses the tag's default fallback for an empty or missing value", () => {
    expect(applyMergeFields("Hi {{first_name}},", { first_name: "" })).toBe("Hi neighbor,");
    expect(applyMergeFields("Hi {{first_name}},", {})).toBe("Hi neighbor,");
  });

  it("prefers the inline fallback, and tags without a default render empty", () => {
    expect(applyMergeFields("Hi {{first_name|friend}}", { first_name: "" })).toBe("Hi friend");
    expect(applyMergeFields("Hi {{ first_name | friend }}", { first_name: "" })).toBe("Hi friend");
    expect(applyMergeFields("Unit {{unit}}.", { unit: "" })).toBe("Unit .");
    expect(applyMergeFields("Unit {{unit|TBD}}.", {})).toBe("Unit TBD.");
  });

  it("ignores the fallback when a value exists", () => {
    expect(applyMergeFields("{{first_name|friend}}", { first_name: "Ana" })).toBe("Ana");
  });

  it("leaves unknown tags as written", () => {
    expect(applyMergeFields("{{frist_name}} {{nope|x}}", { first_name: "Ana" })).toBe("{{frist_name}} {{nope|x}}");
  });
});

describe("findUnknownTags", () => {
  it("lists unknown tags once, lower-cased, ignoring known ones and fallbacks", () => {
    expect(findUnknownTags("{{first_name}} {{Frist}} {{ frist }} {{foo|bar}} {{unit|1}}")).toEqual(["frist", "foo"]);
    expect(findUnknownTags("")).toEqual([]);
    expect(findUnknownTags("no tags")).toEqual([]);
  });
});

describe("registry", () => {
  it("drives the server catalog, samples and client groups", () => {
    expect(MERGE_FIELDS.map((f) => f.token)).toEqual(MERGE_FIELD_REGISTRY.map((f) => f.key));
    const sample = SAMPLE_MERGE_VALUES({ name: "Oak HOA" });
    expect(Object.keys(sample).sort()).toEqual(MERGE_FIELD_REGISTRY.map((f) => f.key).sort());
    expect(sample.first_name).toBe("Jordan");
    expect(sample.org_name).toBe("Oak HOA");
    const grouped = mergeFieldGroups().flatMap((g) => g.fields.map((f) => f.token));
    expect(grouped.sort()).toEqual(MERGE_FIELD_REGISTRY.map((f) => f.key).sort());
    expect(grouped).toContain("unit_number");
    expect(grouped).toContain("org_legal_name");
  });

  it("defines a salutation for every email type", () => {
    expect(Object.keys(defaultSalutations).sort()).toEqual(
      ["alert", "announcement", "basic", "newsletter", "notice", "reminder"],
    );
  });
});
