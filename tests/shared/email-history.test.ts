import { describe, expect, it } from "vitest";
import { createHistory } from "#core/shared/email/history";

describe("email history", () => {
  it("undoes and redoes in order", () => {
    const h = createHistory<string>();
    h.reset("a");
    h.push("b");
    h.push("c");
    expect(h.undo()).toBe("b");
    expect(h.undo()).toBe("a");
    expect(h.undo()).toBeNull();
    expect(h.canUndo).toBe(false);
    expect(h.redo()).toBe("b");
    expect(h.redo()).toBe("c");
    expect(h.redo()).toBeNull();
  });

  it("a new edit clears the redo branch", () => {
    const h = createHistory<string>();
    h.reset("a");
    h.push("b");
    h.undo();
    h.push("x");
    expect(h.canRedo).toBe(false);
    expect(h.undo()).toBe("a");
  });

  it("ignores a push equal to the current snapshot", () => {
    const h = createHistory<{ n: number }>({ equals: (a, b) => a.n === b.n });
    h.reset({ n: 1 });
    expect(h.push({ n: 1 })).toBe(false);
    expect(h.canUndo).toBe(false);
  });

  it("is bounded: the oldest snapshots fall off", () => {
    const h = createHistory<number>({ limit: 3 });
    h.reset(0);
    for (let i = 1; i <= 5; i++) h.push(i);
    expect(h.undoDepth).toBe(2);
    expect(h.undo()).toBe(4);
    expect(h.undo()).toBe(3);
    expect(h.undo()).toBeNull();
  });

  it("merges a burst of pushes with the same key into one step", () => {
    let t = 0;
    const h = createHistory<string>({ now: () => t });
    h.reset("");
    h.push("h", { coalesceKey: "f" });
    t = 100;
    h.push("he", { coalesceKey: "f" });
    t = 200;
    h.push("hey", { coalesceKey: "f" });
    expect(h.undoDepth).toBe(1);
    expect(h.current).toBe("hey");
    expect(h.undo()).toBe("");
  });

  it("does not merge across keys, across the window, or after an undo", () => {
    let t = 0;
    const h = createHistory<string>({ now: () => t });
    h.reset("0");
    h.push("1", { coalesceKey: "a" });
    t = 10;
    h.push("2", { coalesceKey: "b" });
    t = 5000;
    h.push("3", { coalesceKey: "b" });
    expect(h.undoDepth).toBe(3);
    h.undo();
    t = 5001;
    h.push("4", { coalesceKey: "b" });
    expect(h.undoDepth).toBe(3);
    expect(h.undo()).toBe("2");
  });

  it("push before reset starts the history", () => {
    const h = createHistory<string>();
    h.push("a");
    expect(h.current).toBe("a");
    expect(h.canUndo).toBe(false);
  });

  it("reset drops everything", () => {
    const h = createHistory<string>();
    h.reset("a");
    h.push("b");
    h.reset("z");
    expect(h.canUndo).toBe(false);
    expect(h.canRedo).toBe(false);
    expect(h.current).toBe("z");
  });
});
