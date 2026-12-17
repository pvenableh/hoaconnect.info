/**
 * Home's greeting (core/shared/ai/greeting.ts): real counts only, honest at
 * zero, one and many, and still when it is drawn twice.
 */
import { describe, it, expect } from "vitest";
import { greetingCounts, greetingText, headerText, homeGreeting, stackGreeting } from "#core/shared/ai/greeting";

const DAY = "2026-12-16";
const text = (waiting: number, extra: { late?: number; proposals?: number } = {}, seed = "u1", day = DAY) => {
  const g = homeGreeting({ waiting, ...extra }, seed, day);
  return g ? greetingText(g) : null;
};
const SEEDS = Array.from({ length: 40 }, (_, i) => `user-${i}`);
const DAYS = Array.from({ length: 30 }, (_, i) => `2026-12-${String(i + 1).padStart(2, "0")}`);

describe("homeGreeting", () => {
  it("says something calm and honest when nothing waits, and no number", () => {
    for (const seed of SEEDS) {
      const g = homeGreeting({ waiting: 0 }, seed, DAY)!;
      expect(g.line).toMatch(/Nothing|quiet|clear/i);
      expect(g.detail).toBeNull();
      expect(g.line).not.toMatch(/\d/);
      expect(g.line).not.toMatch(/good (morning|afternoon|evening)/i);
    }
  });

  it("reads as one for one, never '1 things'", () => {
    for (const seed of SEEDS) {
      const line = text(1, {}, seed)!;
      expect(line).toMatch(/\bone\b/i);
      expect(line).not.toMatch(/\d/);
      expect(line).not.toMatch(/things are|items are|\bthings\b/);
    }
  });

  it("states the count for many, and the same count that was given", () => {
    for (const n of [2, 3, 7, 12, 40]) {
      for (const seed of SEEDS) {
        const line = homeGreeting({ waiting: n }, seed, DAY)!.line;
        expect(line.match(/\d+/g)).toEqual([String(n)]);
      }
    }
  });

  it("never states a number it was not given", () => {
    for (const seed of SEEDS) {
      for (const day of DAYS) {
        const t = text(5, { late: 2, proposals: 3 }, seed, day)!;
        for (const n of (t.match(/\d+/g) ?? []).map(Number)) expect([5, 2, 3]).toContain(n);
      }
    }
  });

  it("names the late and the assistant's share with the right verb", () => {
    expect(homeGreeting({ waiting: 5, late: 1 }, "u", DAY)!.detail).toBe("1 is past due.");
    expect(homeGreeting({ waiting: 5, late: 3 }, "u", DAY)!.detail).toBe("3 are past due.");
    expect(homeGreeting({ waiting: 5, late: 5 }, "u", DAY)!.detail).toBe("All of them are past due.");
    expect(homeGreeting({ waiting: 1, late: 1 }, "u", DAY)!.detail).toBe("It is past due.");
    expect(homeGreeting({ waiting: 4, proposals: 2 }, "u", DAY)!.detail).toBe("2 are from your assistant.");
    expect(homeGreeting({ waiting: 1, proposals: 1 }, "u", DAY)!.detail).toBe("It is from your assistant.");
    expect(homeGreeting({ waiting: 4, late: 1, proposals: 2 }, "u", DAY)!.detail).toBe("1 is past due. 2 are from your assistant.");
    expect(homeGreeting({ waiting: 4, late: 0, proposals: 0 }, "u", DAY)!.detail).toBeNull();
  });

  it("drops a part larger than its whole rather than state it", () => {
    expect(homeGreeting({ waiting: 2, late: 9 }, "u", DAY)!.detail).toBeNull();
    expect(homeGreeting({ waiting: 2, proposals: 3 }, "u", DAY)!.detail).toBeNull();
  });

  it("gives nothing when the counts cannot be trusted", () => {
    expect(homeGreeting(null, "u", DAY)).toBeNull();
    expect(homeGreeting(undefined, "u", DAY)).toBeNull();
    for (const bad of [-1, 1.5, NaN, Infinity, "3" as any, null as any, undefined as any]) {
      expect(homeGreeting({ waiting: bad }, "u", DAY)).toBeNull();
    }
    // A part that cannot be read is left out, not made a zero that is said.
    expect(homeGreeting({ waiting: 3, late: NaN, proposals: -1 }, "u", DAY)!.detail).toBeNull();
  });

  it("holds still for one person on one day, at every count", () => {
    for (const n of [0, 1, 2, 9]) {
      const first = text(n, { late: Math.min(n, 1) });
      for (let i = 0; i < 20; i += 1) expect(text(n, { late: Math.min(n, 1) })).toBe(first);
    }
  });

  it("rotates: the day changes it, and two people do not all read the same", () => {
    for (const n of [0, 1, 4]) {
      expect(new Set(DAYS.map((d) => text(n, {}, "u1", d))).size).toBeGreaterThan(1);
      expect(new Set(SEEDS.map((s) => text(n, {}, s))).size).toBeGreaterThan(1);
    }
  });
});

describe("greetingCounts", () => {
  const NOW = Date.parse("2026-12-16T15:00:00Z");
  it("counts what waits, what is past due and what the assistant proposed", () => {
    const items = [
      { source: "dues", due: "2026-12-10" },
      { source: "dues", due: "2026-12-16" }, // today is not late
      { source: "proposal", due: null },
      { source: "meeting", due: "2026-12-16T09:00:00Z" }, // earlier today, past
      { source: "poll", due: "2026-12-16T20:00:00Z" },
      { source: "task" },
      { source: "notice-proposal" }, // a "Worth a look" notice is not the assistant's proposal
    ];
    expect(greetingCounts(items, "2026-12-16", NOW)).toEqual({ waiting: 7, late: 2, proposals: 1 });
  });
  it("is zero for no items", () => {
    expect(greetingCounts([], "2026-12-16", NOW)).toEqual({ waiting: 0, late: 0, proposals: 0 });
  });
  it("ignores a due value it cannot read", () => {
    expect(greetingCounts([{ source: "x", due: "soon" }], "2026-12-16", NOW).late).toBe(0);
  });
});

describe("stackGreeting: it follows the stack", () => {
  const who = { seed: "u1", today: DAY, nowMs: Date.parse("2026-12-16T15:00:00Z") };
  const card = (i: number) => ({ source: "dues", due: null as string | null, key: `k${i}` });
  const stack = (n: number) => Array.from({ length: n }, (_, i) => card(i));

  it("counts down as cards are done, to the calm line at none", () => {
    const said = [5, 4, 3, 2, 1, 0].map((n) => stackGreeting(stack(n), who)!);
    expect(said[0]).toMatch(/\b5\b/);
    expect(said[1]).toMatch(/\b4\b/);
    expect(said[4]).toMatch(/\bone\b/i);
    expect(said[5]).toMatch(/Nothing|quiet|clear/i);
    for (const s of said) expect(s).not.toMatch(/\b5\b.*\b4\b/);
  });

  it("keeps its template within a kind and changes the number only", () => {
    for (let n = 2; n < 12; n += 1) {
      const a = stackGreeting(stack(n), who)!;
      const b = stackGreeting(stack(n + 1), who)!;
      expect(a.replace(String(n), "#")).toBe(b.replace(String(n + 1), "#"));
    }
    expect(stackGreeting(stack(0), who)).toBe(stackGreeting(stack(0), who));
  });

  it("comes back when a card is undone or arrives", () => {
    expect(stackGreeting(stack(1), who)).toMatch(/one/i);
    expect(stackGreeting(stack(3), who)).toMatch(/\b3\b/);
  });

  it("says nothing once a source has failed, so Home shows its usual line", () => {
    expect(stackGreeting([...stack(3), { source: "failed" }], who)).toBeNull();
    expect(stackGreeting([{ source: "failed" }], who)).toBeNull();
  });

  it("counts a card put off to the bottom, as the stack does, and ignores nothing it shows", () => {
    // Later moves a card down the stack but it stays in it; a snoozed one is out of `cards`.
    expect(stackGreeting(stack(4), who)).toMatch(/\b4\b/);
    expect(stackGreeting(stack(3), who)).toMatch(/\b3\b/);
  });
});

describe("headerText: the roles line stays", () => {
  it("keeps the roles line beside the greeting", () => {
    expect(headerText("One thing is waiting on you.", "Owner, unit 214 · Manager")).toEqual({
      kicker: "Owner, unit 214 · Manager",
      description: "One thing is waiting on you.",
    });
  });
  it("is exactly today's header without a greeting", () => {
    expect(headerText(null, "Owner, unit 214 · Manager")).toEqual({ kicker: "", description: "Owner, unit 214 · Manager" });
    expect(headerText(null, undefined)).toEqual({ kicker: "", description: undefined });
    expect(headerText("All quiet.", null)).toEqual({ kicker: "", description: "All quiet." });
  });
});
