import { describe, expect, it } from "vitest";
import {
  ALLOWANCE_NOTICE_AT,
  CARRY_MAX,
  EMPTY_THREAD_SPEND,
  LONG_MESSAGES,
  addThreadTurn,
  allowanceNotice,
  allowanceNoticeKey,
  carryOver,
  isLongConversation,
  longConversationNotice,
  cleanCarry,
} from "#core/shared/ai/thread-spend";

const turns = (...credits: number[]) => credits.reduce(addThreadTurn, EMPTY_THREAD_SPEND);

describe("addThreadTurn", () => {
  it("counts a paid turn and keeps the first and the last", () => {
    expect(turns(5, 9, 22)).toEqual({ credits: 36, turns: 3, first: 5, last: 22 });
  });

  it("leaves a records answer out: it charged nothing", () => {
    expect(turns(5, 0, 7)).toEqual({ credits: 12, turns: 2, first: 5, last: 7 });
    expect(addThreadTurn(EMPTY_THREAD_SPEND, undefined)).toBe(EMPTY_THREAD_SPEND);
    expect(addThreadTurn(EMPTY_THREAD_SPEND, "nope")).toBe(EMPTY_THREAD_SPEND);
  });
});

describe("isLongConversation", () => {
  it("is long when a reply costs four times a fresh one, after three paid turns", () => {
    expect(isLongConversation(turns(5, 10, 20), 6)).toBe(true);
    expect(isLongConversation(turns(5, 10, 19), 6)).toBe(false);
  });

  it("is not long on two turns, however big the second", () => {
    expect(isLongConversation(turns(5, 80), 4)).toBe(false);
  });

  it("falls back on length for a conversation opened from history, and only then", () => {
    expect(isLongConversation(EMPTY_THREAD_SPEND, LONG_MESSAGES)).toBe(true);
    expect(isLongConversation(EMPTY_THREAD_SPEND, LONG_MESSAGES - 1)).toBe(false);
    // Charges are known here, so a long run of cheap replies is not "costing more".
    expect(isLongConversation(turns(5, 5, 5), 40)).toBe(false);
  });
});

describe("longConversationNotice", () => {
  const long = { spend: turns(5, 10, 20), messageCount: 6 };

  it("says the plan's words, once", () => {
    const n = longConversationNotice({ ...long, said: false });
    expect(`${n?.text} ${n?.offer}`).toBe("This conversation is long, so each reply costs more. Start fresh? I'll bring what matters.");
    expect(longConversationNotice({ ...long, said: true })).toBeNull();
  });

  it("is quiet while the conversation is short", () => {
    expect(longConversationNotice({ spend: turns(5, 6), messageCount: 4, said: false })).toBeNull();
  });
});

describe("carryOver", () => {
  const chat = (...questions: string[]) =>
    questions.flatMap((q) => [
      { role: "user", content: q },
      { role: "assistant", content: "An answer the note must not copy." },
    ]);

  it("brings the last three things asked, in order, and none of the answers", () => {
    const c = carryOver(chat("one", "two", "three", "four"));
    expect(c?.count).toBe(3);
    expect(c?.label).toBe("your last 3 questions");
    expect(c?.note).toContain('"two"; "three"; "four"');
    expect(c?.note).not.toContain('"one"');
    expect(c?.note).not.toContain("answer");
  });

  it("names a single question in the singular", () => {
    expect(carryOver(chat("Who is the treasurer?"))?.label).toBe("your last question");
  });

  it("shortens a long question and stays inside what the route reads", () => {
    const c = carryOver(chat("x".repeat(400), "y".repeat(400), "z".repeat(400)));
    expect(c!.note.length).toBeLessThanOrEqual(CARRY_MAX);
    expect(c!.count).toBeGreaterThan(0);
  });

  it("brings nothing when nothing was asked", () => {
    expect(carryOver([])).toBeNull();
    expect(carryOver([{ role: "assistant", content: "hello" }])).toBeNull();
    expect(carryOver([{ role: "user", content: "   " }])).toBeNull();
  });
});

describe("cleanCarry", () => {
  it("keeps one bounded line of text and nothing that could close the bracket it sits in", () => {
    expect(cleanCarry("  The person asked:\n\"a [b]\"  ")).toBe('The person asked: "a (b)"');
    expect(cleanCarry("x".repeat(900))!.length).toBeLessThanOrEqual(CARRY_MAX);
  });

  it("is null for anything that is not usable text", () => {
    for (const v of [undefined, null, 5, {}, ["x"], "", "  \n "]) expect(cleanCarry(v)).toBeNull();
  });
});

describe("allowanceNotice", () => {
  it("speaks at 80% of the month's included credits, not before", () => {
    expect(allowanceNotice({ includedCredits: 1000, allowanceCredits: 201 })).toBeNull();
    expect(allowanceNotice({ includedCredits: 1000, allowanceCredits: 200 })?.percent).toBe(80);
    expect(ALLOWANCE_NOTICE_AT).toBe(0.8);
  });

  it("reads 100% when the allowance is gone, and says the percent in words", () => {
    const n = allowanceNotice({ includedCredits: 1000, allowanceCredits: 0 });
    expect(n?.percent).toBe(100);
    expect(n?.text).toContain("100% of this month's AI credits");
  });

  it("has no month to measure without an included allowance", () => {
    expect(allowanceNotice({ includedCredits: 0, allowanceCredits: 0 })).toBeNull();
    expect(allowanceNotice({})).toBeNull();
  });

  it("does not read a pack's credits as allowance", () => {
    // 900 left of 1000 is 10% used, whatever else the wallet holds.
    expect(allowanceNotice({ includedCredits: 1000, allowanceCredits: 900 })).toBeNull();
  });

  it("is remembered once per community per month", () => {
    expect(allowanceNoticeKey("o1", "2027-01-01T00:00:00.000Z")).toBe("ai-allowance-notice:o1:2027-01-01T00:00:00.000Z");
    expect(allowanceNoticeKey("o1", null)).toBeNull();
    expect(allowanceNoticeKey(null, "x")).toBeNull();
  });
});
