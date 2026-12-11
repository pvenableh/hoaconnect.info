import { describe, expect, it } from "vitest";
import {
  caughtUpLine,
  dedupeNeeds,
  groupNeedsByHat,
  isNeedOverdue,
  planSuggestion,
  rankNeeds,
  showsHatWord,
  splitNeeds,
  type NeedItem,
} from "../../core/shared/home/needs";

const NOW = new Date("2026-12-11T15:00:00Z");

function need(p: Partial<NeedItem> & Pick<NeedItem, "key">): NeedItem {
  return {
    source: "test",
    hat: "owner",
    tier: 2,
    eyebrow: "Waiting on you",
    title: p.key,
    verb: { label: "Open", kind: "link" },
    snoozable: true,
    ...p,
  };
}

const keys = (xs: NeedItem[]) => xs.map((x) => x.key);

describe("rankNeeds", () => {
  it("orders by tier first", () => {
    const out = rankNeeds([need({ key: "soft", tier: 3 }), need({ key: "wait", tier: 2 }), need({ key: "block", tier: 0 }), need({ key: "soon", tier: 1 })], NOW);
    expect(keys(out)).toEqual(["block", "soon", "wait", "soft"]);
  });

  it("puts billing (tier 0) above everything else", () => {
    const out = rankNeeds(
      [need({ key: "approval", hat: "admin", tier: 1, due: "2026-12-12" }), need({ key: "billing", hat: "admin", tier: 0, snoozable: false })],
      NOW,
    );
    expect(out[0]!.key).toBe("billing");
  });

  it("within a tier: overdue, then soonest due, then undated, then oldest", () => {
    const out = rankNeeds(
      [
        need({ key: "undated-young", age: 1 }),
        need({ key: "undated-old", age: 9 }),
        need({ key: "later", due: "2026-12-20" }),
        need({ key: "sooner", due: "2026-12-13" }),
        need({ key: "overdue", due: "2026-12-01" }),
      ],
      NOW,
    );
    expect(keys(out)).toEqual(["overdue", "sooner", "later", "undated-old", "undated-young"]);
  });

  it("breaks ties to the higher hat", () => {
    const out = rankNeeds([need({ key: "o", hat: "owner" }), need({ key: "b", hat: "board" }), need({ key: "a", hat: "admin" })], NOW);
    expect(keys(out)).toEqual(["a", "b", "o"]);
  });

  it("never puts tier 3 on top while tiers 0 to 2 have anything", () => {
    const out = rankNeeds([need({ key: "rsvp", tier: 3, due: "2026-12-12" }), need({ key: "form", tier: 2, age: 0 })], NOW);
    expect(out[0]!.key).toBe("form");
  });

  it("dedupes one fact, keeping the most urgent copy", () => {
    const out = dedupeNeeds([need({ key: "x", tier: 2, hat: "owner" }), need({ key: "x", tier: 1, hat: "board" }), need({ key: "y" })]);
    expect(out).toHaveLength(2);
    expect(out.find((i) => i.key === "x")!.tier).toBe(1);
  });

  it("a date-only due counts the whole day", () => {
    expect(isNeedOverdue({ due: "2026-12-11" }, NOW)).toBe(false);
    expect(isNeedOverdue({ due: "2026-12-10" }, NOW)).toBe(true);
    expect(isNeedOverdue({ due: "2026-12-11T14:00:00Z" }, NOW)).toBe(true);
  });
});

describe("splitNeeds", () => {
  it("keeps an admin's or manager's tier-3 item off the stack", () => {
    const ranked = rankNeeds([need({ key: "unread", hat: "admin", tier: 3 }), need({ key: "queue", hat: "manager", tier: 3 })], NOW);
    const { cards, listOnly } = splitNeeds(ranked);
    expect(cards).toEqual([]);
    expect(keys(listOnly)).toEqual(["unread", "queue"]);
  });

  it("a resident's tier-3 item is still a card", () => {
    const { cards } = splitNeeds([need({ key: "rsvp", hat: "owner", tier: 3 })]);
    expect(keys(cards)).toEqual(["rsvp"]);
  });
});

describe("multi-hat", () => {
  it("one stack, ranked by tier not by hat", () => {
    const out = rankNeeds(
      [need({ key: "approval", hat: "board", tier: 2 }), need({ key: "dues-overdue", hat: "owner", tier: 0, snoozable: false })],
      NOW,
    );
    expect(keys(out)).toEqual(["dues-overdue", "approval"]);
  });

  it("groups See all by hat, owner and tenant as one", () => {
    const groups = groupNeedsByHat(
      rankNeeds([need({ key: "o1", hat: "owner" }), need({ key: "b1", hat: "board" }), need({ key: "b2", hat: "board", tier: 1 })], NOW),
    );
    expect(groups.map((g) => [g.label, keys(g.items)])).toEqual([
      ["Board", ["b2", "b1"]],
      ["Your home", ["o1"]],
    ]);
  });

  it("the hat word shows only with two or more hats", () => {
    expect(showsHatWord(["owner"])).toBe(false);
    expect(showsHatWord(["owner", "tenant"])).toBe(false);
    expect(showsHatWord(["board", "owner"])).toBe(true);
  });
});

describe("caughtUpLine", () => {
  it("speaks for the widest hat", () => {
    expect(caughtUpLine(["admin"], { openRequests: 12 })).toEqual({
      line: "You're all caught up.",
      second: "12 requests are moving with your team.",
    });
    expect(caughtUpLine(["manager"], { medianHours: 14.2 }).second).toBe("Median 14 h to finish this month.");
    expect(caughtUpLine(["board", "owner"], { pastDue: 4180 })).toEqual({
      line: "Nothing needs the board right now.",
      second: "Owners owe $4,180 past due.",
    });
    expect(caughtUpLine(["board"], { pastDue: 0 }).second).toBe("Every account is current.");
    expect(caughtUpLine(["team"], { dueNextWeek: 3 }).second).toBe("3 are due next week.");
    expect(caughtUpLine(["owner"], { nextDues: { amount: 385, date: "2027-04-15" } }).second).toBe("Next dues: $385 on April 15.");
    expect(caughtUpLine(["tenant"]).second).toBe("If something in your home needs fixing, report it.");
  });

  it("drops the second line when it has no fact", () => {
    expect(caughtUpLine(["admin"], {})).toEqual({ line: "You're all caught up." });
    expect(caughtUpLine(["owner"])).toEqual({ line: "You're all set." });
  });
});

describe("planSuggestion", () => {
  it("only for an admin, the first thing the plan lacks", () => {
    expect(planSuggestion(["board"], { forms: false })).toBeNull();
    expect(planSuggestion(["admin"], { forms: false, ai: false })!.key).toBe("forms");
    expect(planSuggestion(["admin"], { forms: true, payments: false })!.key).toBe("payments");
    expect(planSuggestion(["admin"], { forms: true, ai: true, payments: true })).toBeNull();
  });
});

describe("hatsLine", () => {
  it("is null with one hat", async () => {
    const { hatsLine } = await import("#core/shared/home/needs");
    expect(hatsLine(["owner"])).toBeNull();
  });
  it("names each hat, the unit on the residency", async () => {
    const { hatsLine } = await import("#core/shared/home/needs");
    expect(hatsLine(["board", "owner"], { unit: "214" })).toBe("Board member · Owner, unit 214");
    expect(hatsLine(["manager", "tenant"], { managerTitle: "Community manager" })).toBe("Community manager · Tenant");
  });
});
