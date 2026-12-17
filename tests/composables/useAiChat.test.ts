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
  const NOTE = 'Carried from an earlier chat; the person asked: "Who is the treasurer?".';

  it("sends the note as its own field and leaves the question and the page's context alone", async () => {
    const chat = (await load())(ref("org-1"));
    await chat.send("What is the dues date?", { carry: NOTE });
    expect(bodies[0].message).toBe("What is the dues date?");
    expect(bodies[0].carry).toBe(NOTE);
    expect(bodies[0].context.summary).toBe("Three requests are open.");
  });

  it("sends no note field when nothing is carried", async () => {
    const chat = (await load())(ref("org-1"));
    await chat.send("What is the dues date?");
    expect("carry" in bodies[0]).toBe(false);
  });

  it("sends no note once the conversation has an id (it is not a fresh one)", async () => {
    const chat = (await load())(ref("org-1"));
    await chat.send("First");
    await chat.send("Second", { carry: NOTE });
    expect("carry" in bodies[1]).toBe(false);
  });

  it("hangs a memory receipt on the reply it came in, and the awareness sources ride the body", async () => {
    const receipt = { op: "remembered", id: "9", scope: "board", text: "Cc the manager.", kind: "instruction", aboutLabel: null, replacedId: null };
    vi.stubGlobal("useAiAwareness", () => ({ excludedKeys: ref(["memory"]) }));
    vi.stubGlobal("fetch", async (_url: string, init: { body: string }) => {
      bodies.push(JSON.parse(init.body));
      const frames = [{ type: "meta", conversationId: "c1" }, { type: "delta", text: "Noted." }, { type: "memory", memory: receipt }, { type: "done", credits: 1, balanceCredits: 9 }];
      return { ok: true, body: new Response(frames.map((f) => `data: ${JSON.stringify(f)}\n\n`).join("")).body };
    });
    const chat = (await load())(ref("org-1"));
    await chat.send("Remember to cc the manager");
    expect(bodies[0].excludedContext).toEqual(["memory"]);
    expect(chat.messages.value.at(-1)!.memories).toEqual([receipt]);
  });

  it("reports what the turn charged, so the panel can add it up", async () => {
    const chat = (await load())(ref("org-1"));
    const res = await chat.send("Hi");
    expect(res.credits).toBe(3);
  });
});
