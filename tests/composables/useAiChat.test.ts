/**
 * "Start fresh" brings the last few things asked into the new conversation
 * (core/shared/ai/thread-spend.ts). It rides the page-context summary the chat
 * route already reads, on the first turn only, and the person's own message
 * is what the route sees as the question. No model is called here: fetch is a stub.
 */
import { describe, it, expect, beforeEach, vi } from "vitest";
import { ref, computed, reactive } from "vue";

let bodies: any[];

beforeEach(() => {
  vi.resetModules();
  bodies = [];
  vi.stubGlobal("ref", ref);
  vi.stubGlobal("reactive", reactive);
  vi.stubGlobal("useAiContext", () => ({
    currentContext: computed(() => ({ route: "/acme/home", scope: "home", summary: "Three requests are open." })),
  }));
  vi.stubGlobal("useAiAwareness", () => ({ excludedKeys: ref([]) }));
  vi.stubGlobal("$fetch", async () => ({ conversations: [] }));
  vi.stubGlobal("fetch", async (_url: string, init: { body: string }) => {
    bodies.push(JSON.parse(init.body));
    const frames = [
      { type: "meta", conversationId: "c1" },
      { type: "delta", text: "Hello." },
      { type: "done", credits: 3, balanceCredits: 90 },
    ];
    const text = frames.map((f) => `data: ${JSON.stringify(f)}\n\n`).join("");
    return { ok: true, body: new Response(text).body };
  });
});

const load = async () => (await import("#core/app/composables/useAiChat")).useAiChat;

describe("send, with a carried note", () => {
  it("puts the note ahead of the page's summary and leaves the question alone", async () => {
    const chat = (await load())(ref("org-1"));
    await chat.send("What is the dues date?", { carry: 'Carried from an earlier chat; the person asked: "Who is the treasurer?".' });
    expect(bodies[0].message).toBe("What is the dues date?");
    expect(bodies[0].context.summary).toBe('Carried from an earlier chat; the person asked: "Who is the treasurer?". Three requests are open.');
    expect(bodies[0].context.route).toBe("/acme/home");
  });

  it("sends the page's own context when nothing is carried", async () => {
    const chat = (await load())(ref("org-1"));
    await chat.send("What is the dues date?");
    expect(bodies[0].context.summary).toBe("Three requests are open.");
  });

  it("reports what the turn charged, so the panel can add it up", async () => {
    const chat = (await load())(ref("org-1"));
    const res = await chat.send("Hi");
    expect(res.credits).toBe(3);
  });
});
