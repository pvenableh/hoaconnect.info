import { describe, expect, it } from "vitest";
import { spendingPicture } from "../../core/shared/finance/spending-picture";

const money = (n: number) => `$${n.toLocaleString("en-US")}`;
const row = (category: string, total: number, label = category) => ({ category, label, total });

describe("spendingPicture", () => {
  it("says the biggest cost and its share of what was spent", () => {
    const p = spendingPicture([row("other", 2090, "Other"), row("utilities", 4330, "Utilities"), row("not_labelled", 2489, "Not yet labelled")], money)!;
    expect(p.total).toBe(8909);
    expect(p.sentences).toEqual([
      "The biggest cost was Utilities: $4,330 of the $8,909 spent (49%).",
      "$2,489 (28%) has not been labelled yet.",
    ]);
    expect(p.slices.map((s) => [s.key, s.share])).toEqual([["utilities", "49%"], ["other", "23%"], ["not_labelled", "28%"]]);
  });

  it("names four categories and folds the rest, keeping unlabelled money apart", () => {
    const p = spendingPicture([row("a", 600), row("b", 500), row("c", 400), row("d", 300), row("e", 200), row("f", 1), row("not_labelled", 900)], money)!;
    expect(p.slices.map((s) => s.key)).toEqual(["a", "b", "c", "d", "everything_else", "not_labelled"]);
    expect(p.slices[4]!.value).toBe(201);
    expect(p.slices.reduce((s, x) => s + x.value, 0)).toBe(p.total);
    expect(new Set(p.slices.map((s) => s.color)).size).toBe(6);
  });

  it("names a fifth category when it is the only one left over", () => {
    const p = spendingPicture(["a", "b", "c", "d", "e"].map((k, i) => row(k, 500 - i)), money)!;
    expect(p.slices.map((s) => s.key)).toEqual(["a", "b", "c", "d", "e"]);
  });

  it("never calls Other the biggest cost, and says under 1% rather than 0%", () => {
    const p = spendingPicture([row("other", 1000, "Other"), row("utilities", 2, "Utilities")], money)!;
    expect(p.sentences[0]).toBe("The biggest named cost was Utilities: $2 of the $1,002 spent (under 1%).");
  });

  it("is nothing with no spending", () => {
    expect(spendingPicture([row("utilities", 0), row("insurance", -5)], money)).toBeNull();
  });
});
