import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { isUuid } from "#core/shared/uuid";

describe("ids are checked before any query (S14 finding)", () => {
  it("isUuid accepts a Directus id and refuses anything else", () => {
    expect(isUuid("8f54bb30-2c32-4289-b52c-e6b6af7e543f")).toBe(true);
    for (const bad of ["x", "", "123", "8f54bb30-2c32-4289-b52c", null, undefined, 5]) expect(isUuid(bad)).toBe(false);
  });
  it("the routes that took a made-up id answer 400", () => {
    const read = (p: string) => readFileSync(p, "utf8");
    expect(read("core/server/api/org/ledger/year/adjustments-decide.post.ts")).toContain('z.string().uuid("That approval id is not valid.")');
    expect(read("core/server/api/org/ledger/month/type-balance.post.ts")).toContain(".uuid(");
    for (const p of ["core/server/utils/month-close-route.ts", "core/server/api/org/ledger/journal.get.ts", "core/server/api/org/ledger/pack.get.ts", "core/server/api/org/money/ledger-statements.get.ts", "core/server/api/org/money/finances.get.ts", "core/server/api/org/ledger/month/locked.get.ts"]) {
      expect(read(p)).toMatch(/!isUuid\(orgId\)\) throw createError\(\{ statusCode: 400/);
    }
  });
});

describe("the transfer note asks only when the viewer can read the law (S14 finding)", () => {
  it("passes the admin check to the composable, which skips the request otherwise", () => {
    expect(readFileSync("app/components/Law/ReserveTransferNote.vue", "utf8")).toContain("!!isAdmin.value");
    expect(readFileSync("core/app/composables/useGoverningLaw.ts", "utf8")).toContain("toValue(enabled)");
  });
});

describe("the year-end form clears after a send (S14 finding)", () => {
  const page = readFileSync("app/pages/[slug]/finances/year-end.vue", "utf8");
  it("send reports success and the form resets only then", () => {
    expect(page).toContain("Promise<boolean>");
    expect(page).toMatch(/if \(sent\) \{[\s\S]*adj\.date = "";[\s\S]*adj\.memo = "";[\s\S]*adj\.reverse = false;[\s\S]*lines\.value = \[/);
  });
});
