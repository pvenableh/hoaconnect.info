import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

// Walk #4: the "on the way" note had a route and no field. The sheet now offers one on an old on-the-way item.
const src = readFileSync("app/components/Finances/MonthCheckSheet.vue", "utf8");

describe("month sheet note field (walk #4)", () => {
  it("offers a note and a Keep as Explained button only on an old on-the-way item the checker can change", () => {
    expect(src).toContain('it.kind === "old_on_the_way"');
    expect(src).toContain("props.canCheck");
    expect(src).toContain('view.value?.state !== "signed_off"');
    expect(src).toContain("Keep as Explained");
  });
  it("sends the item's ref and the text to the same route that already stores notes", () => {
    expect(src).toMatch(/note: \{ ref: it\.ref, text:/);
    expect(src).toContain("BALANCE_ROUTE");
  });
  it("lists what was kept as explained", () => {
    expect(src).toContain("month-noted");
  });
});

describe("Mark Checked says why it is off (S14 finding)", () => {
  it("shows the accounts that do not agree next to the disabled button", () => {
    expect(src).toContain("month-check-why");
    expect(src).toContain("cannotCheckWhy");
    expect(src).toContain("not agree with the bank yet");
  });
});

describe("refusal pages and the error page (S14 findings)", () => {
  const unavailable = readFileSync("app/components/Finances/Unavailable.vue", "utf8");
  it("hides Try again on a refusal and offers a way back", () => {
    expect(unavailable).toContain("isRefusal");
    expect(unavailable).toContain('v-if="!refused"');
    expect(unavailable).toContain("Back to Finances");
  });
  it("every finance page uses it", () => {
    for (const f of ["index", "year-end", "statements", "books-access"]) {
      const page = readFileSync(`app/pages/[slug]/finances/${f}.vue`, "utf8");
      expect(page).toContain("<FinancesUnavailable");
      expect(page).not.toContain(">Try again</AppButton>");
    }
  });
  it("the error page follows the app theme", () => {
    expect(readFileSync("app/error.vue", "utf8")).toContain("useWorkspaceAppearance()");
  });
});
