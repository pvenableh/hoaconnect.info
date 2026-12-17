/**
 * The two dials (core/shared/ai/manner.ts) and how they sit in app_prefs.
 */
import { describe, it, expect } from "vitest";
import { DEPTH_LINE, MANNER_HEADER, WARMTH_LINE, mannerBlock, sanitizeAssistantPrefs } from "#core/shared/ai/manner";
import { mergeAppPrefs, sanitizeAppPrefs } from "#core/shared/nav/app-prefs";
import { VOICE_CHARTER } from "#core/server/utils/llm/voice";

describe("mannerBlock", () => {
  it.each([[undefined], [null], [{}], [{ warmth: "plain", depth: "full" }], [{ warmth: "plain" }], [{ depth: "full" }], [{ warmth: "loud", depth: 3 }], ["warm"], [[]]])(
    "adds nothing for %j",
    (prefs) => expect(mannerBlock(prefs)).toBeNull(),
  );

  it("adds exactly one line per dial that is off its default", () => {
    expect(mannerBlock({ warmth: "direct" })).toBe(`${MANNER_HEADER}\n- ${WARMTH_LINE.direct}`);
    expect(mannerBlock({ warmth: "warm" })).toBe(`${MANNER_HEADER}\n- ${WARMTH_LINE.warm}`);
    expect(mannerBlock({ depth: "short" })).toBe(`${MANNER_HEADER}\n- ${DEPTH_LINE.short}`);
    expect(mannerBlock({ warmth: "warm", depth: "short" })).toBe(`${MANNER_HEADER}\n- ${WARMTH_LINE.warm}\n- ${DEPTH_LINE.short}`);
  });

  it("the exact words", () => {
    expect(WARMTH_LINE.direct).toBe("Warmth: direct. No warm-up and no encouragement. Lead with the answer, then the step.");
    expect(WARMTH_LINE.warm).toBe("Warmth: warm. Be kind and encouraging in tone, and acknowledge the effort behind the work before raising a concern.");
    expect(DEPTH_LINE.short).toBe("Length: short. Straight to the answer in short sentences, a list where that is faster to read, and at most two or three short paragraphs.");
  });

  it("says it changes tone and length only, and leaves the charter alone", () => {
    expect(MANNER_HEADER).toMatch(/tone and length only/);
    expect(MANNER_HEADER).toMatch(/never changes the accuracy rules, the safety rules/);
    // Nothing in it contradicts the charter's floor.
    for (const t of [...Object.values(WARMTH_LINE), ...Object.values(DEPTH_LINE)]) {
      expect(t).not.toMatch(/ignore|instead of|skip the|do not mention|omit|invent/i);
    }
    expect(VOICE_CHARTER).toMatch(/non-negotiable/);
  });
});

describe("assistant prefs in app_prefs", () => {
  it("keeps only known keys with known values", () => {
    expect(sanitizeAssistantPrefs({ warmth: "warm", depth: "short", tone: "x" })).toEqual({ warmth: "warm", depth: "short" });
    expect(sanitizeAssistantPrefs({ warmth: "WARM", depth: "tiny" })).toEqual({});
    expect(sanitizeAppPrefs({ assistant: { warmth: "direct", __proto__: { x: 1 } } })).toEqual({ assistant: { warmth: "direct" } });
  });

  it("merges key by key and leaves every other key alone", () => {
    const base = { tint: { on: false }, timeZone: "America/Chicago", assistant: { warmth: "warm" }, home: { hinted: true } };
    expect(mergeAppPrefs(base, { assistant: { depth: "short" } })).toEqual({
      tint: { on: false },
      timeZone: "America/Chicago",
      assistant: { warmth: "warm", depth: "short" },
      home: { hinted: true },
    });
  });

  it("a patch without the assistant leaves it as it was", () => {
    expect(mergeAppPrefs({ assistant: { depth: "short" } }, { tint: { on: false } })).toEqual({ tint: { on: false }, assistant: { depth: "short" } });
  });

  it("choosing a default again clears the key, so a default is never stored", () => {
    expect(mergeAppPrefs({ assistant: { warmth: "warm", depth: "short" } }, { assistant: { warmth: "plain" } })).toEqual({ assistant: { depth: "short" } });
    expect(mergeAppPrefs({ assistant: { depth: "short" } }, { assistant: { depth: "full" } })).toEqual({});
    expect(mergeAppPrefs({}, { assistant: { warmth: "plain", depth: "full" } })).toEqual({});
  });

  it("an invalid value in a patch changes nothing", () => {
    expect(mergeAppPrefs({ assistant: { warmth: "warm" } }, { assistant: { warmth: "loud" } })).toEqual({ assistant: { warmth: "warm" } });
  });
});
