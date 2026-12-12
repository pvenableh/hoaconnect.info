import { beforeEach, describe, expect, it, vi } from "vitest";

const calls: { msg: string; opts: any; id: number }[] = [];
const dismiss = vi.fn();
let n = 0;
vi.mock("vue-sonner", () => ({
  toast: Object.assign((msg: string, opts: any) => (calls.push({ msg, opts, id: ++n }), n), { dismiss: (id: unknown) => dismiss(id) }),
}));

import { createDeferredQueue, UNDO_WINDOW_MS } from "../../core/shared/undo/deferred-commit";
import { showUndoToast, TOO_LATE_TITLE } from "../../core/app/utils/undo-toast";

function fakeTimers() {
  let k = 0;
  const live = new Map<number, () => void>();
  return {
    timers: { set: (fn: () => void) => (live.set(++k, fn), k), clear: (id: unknown) => void live.delete(id as number) },
    fire: () => [...live.entries()].forEach(([id, fn]) => (live.delete(id), fn())),
  };
}

beforeEach(() => {
  calls.length = 0;
  dismiss.mockClear();
});

describe("showUndoToast", () => {
  it("lasts the queue's window and undoes inside it with no write", async () => {
    const t = fakeTimers();
    const q = createDeferredQueue({ timers: t.timers });
    const write = vi.fn();
    const back = vi.fn();
    const handle = q.defer("close:1", write);
    showUndoToast("Closed", { handle, description: "Gate fob", onUndone: back });
    expect(calls[0]!.opts.duration).toBe(UNDO_WINDOW_MS);
    expect(calls[0]!.opts.description).toBe("Gate fob");
    calls[0]!.opts.action.onClick();
    expect(back).toHaveBeenCalledOnce();
    t.fire();
    await q.flush();
    expect(write).not.toHaveBeenCalled();
  });

  it("is dismissed before the write is sent, even if Sonner's own timer was paused", async () => {
    const t = fakeTimers();
    const q = createDeferredQueue({ timers: t.timers });
    const order: string[] = [];
    dismiss.mockImplementation(() => order.push("dismiss"));
    const handle = q.defer("close:1", () => void order.push("write"));
    const id = showUndoToast("Closed", { handle });
    t.fire();
    await Promise.resolve();
    expect(order).toEqual(["dismiss", "write"]);
    expect(dismiss).toHaveBeenCalledWith(id);
    dismiss.mockReset();
  });

  it("is dismissed when the page flushes on hide", async () => {
    const q = createDeferredQueue({ timers: fakeTimers().timers });
    const id = showUndoToast("Muted: #general", { handle: q.defer("mute:1", vi.fn()) });
    await q.flush();
    expect(dismiss).toHaveBeenCalledWith(id);
  });

  it("a late Undo says it was too late instead of doing nothing", async () => {
    const t = fakeTimers();
    const q = createDeferredQueue({ timers: t.timers });
    const back = vi.fn();
    const handle = q.defer("close:1", vi.fn());
    showUndoToast("Closed", { handle, onUndone: back, tooLate: "The request was already closed." });
    t.fire();
    await Promise.resolve();
    calls[0]!.opts.action.onClick(); // a tap that raced the dismiss
    expect(back).not.toHaveBeenCalled();
    expect(calls[1]).toMatchObject({ msg: TOO_LATE_TITLE, opts: { description: "The request was already closed." } });
  });

  it("takes a custom undo (the home stack's) and reports its failure", () => {
    const q = createDeferredQueue({ timers: fakeTimers().timers });
    const handle = q.defer("need:1", vi.fn());
    showUndoToast("Acknowledge: Pool notice", { handle, undo: () => false });
    calls[0]!.opts.action.onClick();
    expect(calls[1]!.msg).toBe(TOO_LATE_TITLE);
  });

  it("an undo from elsewhere (⌘Z) takes the toast with it", () => {
    const q = createDeferredQueue({ timers: fakeTimers().timers });
    const handle = q.defer("done:1", vi.fn());
    const id = showUndoToast("Done: Paint", { handle });
    expect(handle.undo()).toBe(true);
    expect(dismiss).toHaveBeenCalledWith(id);
  });
});
