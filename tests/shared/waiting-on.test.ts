import { describe, expect, it } from "vitest";
import { andList, waitingOnWords } from "../../core/shared/money/waiting-on";

const ava = { userId: "u-ava", name: "Ava Bennett", office: "Director" };
const bea = { userId: "u-bea", name: "Bea Board", office: "Director" };
const cal = { userId: "u-cal", name: "Cal Chen", office: null };

describe("waitingOnWords", () => {
  it("names the viewer 'you', first", () => {
    expect(waitingOnWords([ava, bea], "u-bea")).toBe("you and Ava Bennett");
    expect(waitingOnWords([ava, bea, cal], "u-bea")).toBe("you, Ava Bennett and Cal Chen");
    expect(waitingOnWords([bea], "u-bea")).toBe("you");
  });

  it("lists names when the viewer is not waited on, or unknown", () => {
    expect(waitingOnWords([ava, cal], "u-bea")).toBe("Ava Bennett and Cal Chen");
    expect(waitingOnWords([ava, bea], null)).toBe("Ava Bennett and Bea Board");
    expect(waitingOnWords([], "u-bea")).toBe("");
  });

  it("adds offices where asked", () => {
    expect(waitingOnWords([ava, bea, cal], "u-bea", { office: true })).toBe("you, Ava Bennett (Director) and Cal Chen");
  });

  it("andList", () => {
    expect(andList(["a"])).toBe("a");
    expect(andList(["a", "b", "c"])).toBe("a, b and c");
  });
});
