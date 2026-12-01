import { describe, it, expect, vi, afterEach } from "vitest";
import { withTimeout, PUSH_STEP_TIMEOUT_MS } from "#core/app/composables/usePush";

afterEach(() => vi.useRealTimers());

describe("withTimeout (usePush's guard on stuck browser steps)", () => {
  it("passes a value through when the step settles in time", async () => {
    await expect(withTimeout(Promise.resolve("sub"), 1000, "subscribe")).resolves.toBe("sub");
  });

  it("passes the step's own rejection through", async () => {
    await expect(withTimeout(Promise.reject(new Error("denied")), 1000, "subscribe")).rejects.toThrow("denied");
  });

  it("rejects a step that never settles, naming it", async () => {
    vi.useFakeTimers();
    const stuck = withTimeout(new Promise<never>(() => {}), PUSH_STEP_TIMEOUT_MS, "subscribe");
    const assertion = expect(stuck).rejects.toThrow("[push] subscribe timed out after 15000ms");
    await vi.advanceTimersByTimeAsync(PUSH_STEP_TIMEOUT_MS);
    await assertion;
  });

  it("clears its timer once the step settles", async () => {
    vi.useFakeTimers();
    await withTimeout(Promise.resolve(1), PUSH_STEP_TIMEOUT_MS, "ready");
    expect(vi.getTimerCount()).toBe(0);
  });
});
