import { describe, expect, it } from "vitest";
import { appendDictated, dictationMessage, speechChunks, speechText } from "#core/shared/ai/speech-text";

describe("speechText", () => {
  it("drops markdown, citation tokens and raw links but keeps link words", () => {
    const out = speechText("## Dues\n**Pay** by the 1st [Bylaws §4.2]. See [the portal](https://x.test/a) or https://x.test/b now.");
    expect(out).not.toMatch(/[*#[\]]|https?:/);
    expect(out).toContain("Pay by the 1st.");
    expect(out).toContain("the portal");
    expect(out).not.toContain("Bylaws");
  });
  it("reads money and dates sensibly", () => {
    expect(speechText("The fee is $1,250.50, due 2026-12-15.")).toBe("The fee is 1,250 dollars and 50 cents, due December 15, 2026.");
    expect(speechText("Paid $1 and $40 on 12/5/2026.")).toBe("Paid 1 dollar and 40 dollars on December 5, 2026.");
  });
  it("leaves a bracket with no letters, and an impossible date, alone", () => {
    expect(speechText("Item [12] on 2026-13-40.")).toBe("Item [12] on 2026-13-40.");
  });
  it("reads a list as separate sentences and drops code", () => {
    const out = speechText("Steps:\n- Open the page\n- Press save\n\n```js\nx()\n```\n1. Done");
    expect(out).toBe("Steps: Open the page. Press save. Done.");
  });
  it("is empty for nothing", () => {
    expect(speechText("")).toBe("");
    expect(speechText("[Bylaws §1]")).toBe("");
  });
});

describe("speechText amounts, dates and numbers", () => {
  const cases: [string, string][] = [
    ["$1.2 million", "1.2 million dollars."],
    ["$1.2M", "1.2 million dollars."],
    ["$250K", "250 thousand dollars."],
    ["$250k", "250 thousand dollars."],
    ["$3bn", "3 billion dollars."],
    ["$3 billion", "3 billion dollars."],
    ["$1,250", "1,250 dollars."],
    ["$1,250.50", "1,250 dollars and 50 cents."],
    ["$0.50", "50 cents."],
    ["$0.01", "1 cent."],
    ["$1", "1 dollar."],
    ["$1.00", "1 dollar."],
    ["-$50", "negative 50 dollars."],
    ["($50)", "negative 50 dollars."],
    ["$500-$750", "500 to 750 dollars."],
    ["$500 - $750", "500 to 750 dollars."],
    ["$1.5-2 million", "1.5 to 2 million dollars."],
    ["costs $20 each", "costs 20 dollars each."],
    // Not fully understood: left as written, never partly rewritten.
    ["$1.2", "$1.2."],
    ["$1.234", "$1.234."],
    ["$1,25", "$1,25."],
    ["$5abc", "$5abc."],
    ["US$5", "US$5."],
    ["($50", "($50."],
    ["$1.5-2", "$1.5-2."],
    ["5-$10", "5-$10."],
    ["$", "$."],
  ];
  it.each(cases)("%s", (input, spoken) => {
    expect(speechText(input)).toBe(spoken);
  });
  it("never leaves half a figure behind", () => {
    for (const [input] of cases) expect(speechText(input)).not.toMatch(/dollars?\.\d|\d dollars? and \d+ dollars/);
  });

  const other: [string, string][] = [
    ["2.5%", "2.5 percent."],
    ["50 % of owners", "50 percent of owners."],
    ["Pay 100%", "Pay 100 percent."],
    ["3.5 hours", "3.5 hours."],
    ["3.5 hours\n2.5 hours", "3.5 hours. 2.5 hours."],
    ["1. First\n2) Second\n10. Tenth", "First. Second. Tenth."],
    ["2026. A good year", "2026. A good year."],
    ["2026-12-15", "December 15, 2026."],
    ["2026-12-15T19:00", "2026-12-15T19:00."],
    ["2026-12-15-01", "2026-12-15-01."],
    ["12/15/2026", "December 15, 2026."],
    ["112/15/2026", "112/15/2026."],
    ["due 1/2/2026.", "due January 2, 2026."],
    ["2026-13-40", "2026-13-40."],
  ];
  it.each(other)("%j", (input, spoken) => {
    expect(speechText(input)).toBe(spoken);
  });
});

describe("speechChunks", () => {
  it("packs sentences and keeps every piece under the cap", () => {
    const text = Array.from({ length: 30 }, (_, i) => `Sentence number ${i} says something.`).join(" ");
    const chunks = speechChunks(text, 100);
    expect(chunks.length).toBeGreaterThan(5);
    expect(chunks.every((c) => c.length <= 100)).toBe(true);
    expect(chunks.join(" ")).toBe(text);
  });
  it("splits one very long sentence", () => {
    const chunks = speechChunks(Array(200).fill("word").join(" "), 80);
    expect(chunks.every((c) => c.length <= 80)).toBe(true);
    expect(chunks.join(" ").split(" ")).toHaveLength(200);
  });
});

describe("dictation helpers", () => {
  it("adds to what is typed, never replacing it", () => {
    expect(appendDictated("When is the", "annual meeting")).toBe("When is the annual meeting");
    expect(appendDictated("typed  ", "more")).toBe("typed more");
    expect(appendDictated("", " hello ")).toBe("hello");
    expect(appendDictated("keep", "  ")).toBe("keep");
  });
  it("says something plain for a refusal and for silence, nothing for our own stop", () => {
    expect(dictationMessage("not-allowed")).toMatch(/microphone is turned off/i);
    expect(dictationMessage("no-speech")).toMatch(/didn't hear/i);
    expect(dictationMessage("aborted")).toBeNull();
    expect(dictationMessage(null)).toBeNull();
    expect(dictationMessage("weird")).toMatch(/still type/i);
  });
  it("never claims audio stays on the device", () => {
    for (const c of ["not-allowed", "no-speech", "network", "x"]) expect(dictationMessage(c) ?? "").not.toMatch(/on your device|stays/i);
  });
});
