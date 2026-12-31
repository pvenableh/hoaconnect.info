import { describe, expect, it } from "vitest";
import {
  ACTION_VERBS,
  cacheEntryValid,
  clipHistory,
  HISTORY_CLIP_CHARS,
  HISTORY_FULL_TURNS,
  isActionRequest,
  normalizeQuestion,
  guidedReply,
  recordsAnswer,
  routeQuestion,
  tiersKey,
  toolsForTurn,
} from "#core/shared/ai/route";
import { ROUTE_ANSWER_MARGIN, ROUTE_ANSWER_SCORE, ROUTE_COMPOSE_SCORE } from "#core/shared/ai/ask";

const fact = { intent: "next_meeting", title: "December board meeting", text: "Thu, Dec 24, 2026, 1:00 PM · Lobby lounge.", to: "/meetings" };
const strong = { score: ROUTE_ANSWER_SCORE + 1 };
const close = { score: ROUTE_ANSWER_SCORE + 1 - ROUTE_ANSWER_MARGIN / 2 };
const weak = { score: ROUTE_COMPOSE_SCORE + 0.5 };

describe("routeQuestion", () => {
  it("answers from a stored fact without a model", () => {
    expect(routeQuestion({ question: "When is the next meeting?", answers: [fact], passages: [] })).toEqual({ route: "answer", why: "fact" });
  });

  it("answers a lookup from one passage that stands far above the rest", () => {
    expect(routeQuestion({ question: "What was Bayside paid in November?", answers: [], passages: [strong, weak] })).toEqual({
      route: "answer",
      why: "passage",
    });
  });

  it("does not answer from a passage with a close runner-up: it composes", () => {
    expect(routeQuestion({ question: "What was Bayside paid?", answers: [], passages: [strong, close] }).route).toBe("compose");
  });

  it("does not answer a non-lookup from a passage", () => {
    expect(routeQuestion({ question: "Bayside payments", answers: [], passages: [strong] }).route).toBe("compose");
  });

  it("serves a valid cached answer before wording anything", () => {
    expect(routeQuestion({ question: "Summarize the utility bills", answers: [], passages: [weak], cacheHit: true })).toEqual({
      route: "cached",
      why: "cache",
    });
  });

  it("prefers a live fact to a cached answer", () => {
    expect(routeQuestion({ question: "When is the next meeting?", answers: [fact], passages: [], cacheHit: true }).route).toBe("answer");
  });

  it("composes when the question asks for wording, even with a fact", () => {
    expect(routeQuestion({ question: "Explain my balance", answers: [fact], passages: [] })).toEqual({ route: "compose", why: "wording" });
    expect(routeQuestion({ question: "Summarize what we paid for utilities", answers: [], passages: [strong] }).route).toBe("compose");
  });

  it("reasons when nothing was found", () => {
    expect(routeQuestion({ question: "What is the meaning of life?", answers: [], passages: [] })).toEqual({
      route: "reason",
      why: "nothing_found",
    });
    expect(routeQuestion({ question: "Tell me about the pool", answers: [], passages: [{ score: ROUTE_COMPOSE_SCORE - 0.1 }] }).route).toBe("reason");
  });

  it("reasons on a judgment, whatever was found", () => {
    expect(routeQuestion({ question: "Should we raise dues next year?", answers: [fact], passages: [strong] })).toEqual({
      route: "reason",
      why: "judgment",
    });
  });

  it("takes the full turn for a question about the record on screen", () => {
    const input = { question: "What is still open on this project?", answers: [], passages: [strong] };
    expect(routeQuestion({ ...input, focused: true })).toEqual({ route: "reason", why: "this_record" });
    expect(routeQuestion(input).route).not.toBe("reason");
  });

  describe("“Ask the assistant anyway”", () => {
    it("always reaches reason, over a fact, a passage and a cache hit", () => {
      for (const input of [
        { question: "When is the next meeting?", answers: [fact], passages: [] },
        { question: "What was Bayside paid?", answers: [], passages: [strong] },
        { question: "Summarize the bills", answers: [], passages: [weak], cacheHit: true },
      ]) {
        expect(routeQuestion({ ...input, override: "reason" })).toEqual({ route: "reason", why: "anyway" });
      }
    });

    it("cannot be used to force a cheaper route", () => {
      expect(routeQuestion({ question: "Should we raise dues?", answers: [fact], passages: [], override: "answer" }).route).toBe("reason");
    });
  });

  describe("an action verb", () => {
    it("always reaches reason, whatever guided search found", () => {
      for (const verb of ACTION_VERBS) {
        const question = `${verb} the december board meeting notice`;
        expect(routeQuestion({ question, answers: [fact], passages: [strong], cacheHit: true }), question).toEqual({
          route: "reason",
          why: "action",
        });
      }
    });

    it("is read after a polite opener", () => {
      for (const q of [
        "Please draft an email to the owners about the meeting",
        "Can you send Owen a reminder about his balance?",
        "could you please schedule a walkthrough",
        "I need you to create a task for the hallway light",
        "Go ahead and assign the gate fob request to Max",
      ]) {
        expect(isActionRequest(q), q).toBe(true);
      }
    });

    it("is not read inside a question", () => {
      for (const q of [
        "How do I file a maintenance request?",
        "Where do I update my phone number?",
        "When is the next meeting?",
        "Who should I email about parking?",
        "What are the pool open hours?",
        "Can I pay online?",
      ]) {
        expect(isActionRequest(q), q).toBe(false);
      }
    });
  });
});

describe("recordsAnswer", () => {
  it("returns a fact card's own words with its link", () => {
    const out = recordsAnswer("fact", [fact], []);
    expect(out.text).toBe(fact.text);
    expect(out.citations).toEqual([{ kind: "fact", id: "next_meeting", label: fact.title, title: fact.title, to: "/meetings", date: null }]);
  });

  it("quotes the top passage verbatim with its citation", () => {
    const passage = { kind: "ledger" as const, id: "e1", title: "Expense recorded", text: "Bayside was paid $175.00.", citation: "Ledger · Dec 1, 2026", date: "2026-12-01", to: "/ledger#entry-e1", score: 14 };
    const out = recordsAnswer("passage", [], [{ ...passage, id: "e2", score: 9 }, passage]);
    expect(out.text).toBe("“Bayside was paid $175.00.”");
    expect(out.citations[0]).toMatchObject({ kind: "ledger", id: "e1", label: "Ledger · Dec 1, 2026" });
  });
});

describe("guidedReply (the panel with no model)", () => {
  const p = (id: string) => ({ kind: "rule" as const, id, title: `Rule ${id}`, text: ` Text ${id}. `, citation: `Rules §${id}`, date: null, to: "/rules" });

  it("gives a fact card first", () => {
    expect(guidedReply([fact], [p("1")]).text).toBe(fact.text);
  });

  it("quotes up to three passages in search's order, each cited", () => {
    const out = guidedReply([], [p("1"), p("2"), p("3"), p("4")]);
    expect(out.text).toBe("“Text 1.”\n“Text 2.”\n“Text 3.”");
    expect(out.citations.map((c) => c.label)).toEqual(["Rules §1", "Rules §2", "Rules §3"]);
  });

  it("is empty when nothing matched", () => {
    expect(guidedReply([], [])).toEqual({ text: "", citations: [] });
  });
});

describe("the answer cache", () => {
  const sources = [
    { collection: "hoa_governance", id: "r1", updated: "2026-11-01T00:00:00Z" },
    { collection: "org_audit_log", id: "e1", updated: "2026-12-01T00:00:00Z" },
  ];

  it("keys questions by their words, not their punctuation or case", () => {
    expect(normalizeQuestion("What's the  pet policy??")).toBe(normalizeQuestion("what is the pet policy"));
    expect(normalizeQuestion("Who is past due?")).not.toBe(normalizeQuestion("Who isn't past due?"));
  });

  it("keys visibility the same way however the tiers arrive", () => {
    expect(tiersKey({ ledgerTiers: ["owners", "board"], governing: true, staff: true })).toBe(
      tiersKey({ ledgerTiers: ["board", "owners"], governing: true, staff: true }),
    );
    // A manager who cannot open Past Years never shares an answer with the board.
    expect(tiersKey({ ledgerTiers: ["owners", "board"], governing: true, staff: true, pastWithheld: true })).not.toBe(
      tiersKey({ ledgerTiers: ["owners", "board"], governing: true, staff: true }),
    );
    expect(tiersKey({ ledgerTiers: ["owners"], governing: false, staff: false })).not.toBe(
      tiersKey({ ledgerTiers: ["owners", "board"], governing: false, staff: false }),
    );
  });

  it("is valid while every cited source is unchanged", () => {
    expect(cacheEntryValid(sources, [...sources, { collection: "hoa_documents", id: "d", updated: null }])).toBe(true);
  });

  it("goes stale when a cited source changes, disappears or is no longer visible", () => {
    expect(cacheEntryValid(sources, [sources[0]!, { ...sources[1]!, updated: "2026-12-02T00:00:00Z" }])).toBe(false);
    expect(cacheEntryValid(sources, [sources[0]!])).toBe(false);
    expect(cacheEntryValid(sources, [])).toBe(false);
  });

  it("never serves an entry that cited nothing", () => {
    expect(cacheEntryValid([], sources)).toBe(false);
    expect(cacheEntryValid(null, sources)).toBe(false);
  });
});

describe("chat turns", () => {
  it("keeps the last turns whole and clips older ones", () => {
    const long = "x".repeat(HISTORY_CLIP_CHARS + 50);
    const turns = Array.from({ length: HISTORY_FULL_TURNS + 2 }, (_, i) => ({ role: (i % 2 ? "assistant" : "user") as "user" | "assistant", content: long }));
    const out = clipHistory(turns);
    expect(out[0]!.content).toHaveLength(HISTORY_CLIP_CHARS + 1);
    expect(out[1]!.content).toHaveLength(HISTORY_CLIP_CHARS + 1);
    expect(out.slice(2).every((t) => t.content === long)).toBe(true);
  });

  it("replays an algorithm answer as one line", () => {
    const out = clipHistory([
      { role: "user", content: "When is the next meeting?" },
      { role: "assistant", content: "Thu, Dec 24, 2026.\nLobby lounge.", model: "records" },
    ]);
    expect(out[1]!.content).toBe("[From the records] Thu, Dec 24, 2026. Lobby lounge.");
  });

  it("attaches the action tools from the first action on, and keeps them", () => {
    expect(toolsForTurn("When is the next meeting?", [])).toBe(false);
    expect(toolsForTurn("Draft a notice about it", ["When is the next meeting?"])).toBe(true);
    expect(toolsForTurn("Thanks. Who is the president?", ["When is the next meeting?", "Draft a notice about it"])).toBe(true);
  });
});

describe("memory verbs", () => {
  it("asks to remember on remember, from now on, always, never, forget", async () => {
    const { asksToRemember, memoryToolsForTurn } = await import("#core/shared/ai/route");
    for (const t of ["Remember the gate is blue", "From now on cc the manager", "Always sign as the board", "Never email on Sunday", "Forget the pool date"]) expect(asksToRemember(t)).toBe(true);
    expect(asksToRemember("When is the pool open?")).toBe(false);
    expect(memoryToolsForTurn("thanks", ["Remember this"])).toBe(true);
    expect(memoryToolsForTurn("thanks", ["hello"])).toBe(false);
  });
});
