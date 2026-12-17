/**
 * What "Start fresh" brought goes only to a fresh conversation, and is let go
 * only after a turn succeeded: a failed send keeps it for the retry.
 */
import { describe, it, expect, beforeEach, vi } from "vitest";
import { ref } from "vue";

const NOTE = { note: "Carried.", label: "your last question", count: 1 };

beforeEach(() => {
  vi.resetModules();
  vi.stubGlobal("ref", ref);
});

const load = async () => (await import("#core/app/composables/useCarriedNote")).useCarriedNote();

describe("useCarriedNote", () => {
  it("offers the note to a conversation with no id, and to none that has one", async () => {
    const c = await load();
    c.bring(NOTE);
    expect(c.noteFor(null)).toBe("Carried.");
    expect(c.noteFor("c-1")).toBeNull();
  });

  it("keeps the note through a failed send and lets it go when told the turn succeeded", async () => {
    const c = await load();
    c.bring(NOTE);
    const send = async (ok: boolean) => {
      const brought = c.noteFor(null);
      if (!ok) throw new Error("402");
      if (brought) c.drop();
    };
    await expect(send(false)).rejects.toThrow();
    expect(c.carried.value).toEqual(NOTE);
    await send(true);
    expect(c.carried.value).toBeNull();
    expect(c.noteFor(null)).toBeNull();
  });

  it("brings nothing when there was nothing to bring", async () => {
    const c = await load();
    c.bring(null);
    expect(c.noteFor(null)).toBeNull();
  });
});
