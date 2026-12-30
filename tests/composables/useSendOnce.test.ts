/** One press of Send, one send (core/app/composables/useSendOnce.ts). */
import { describe, expect, it, vi } from "vitest";
import { useSendOnce } from "#core/app/composables/useSendOnce";

const refused = () => Promise.reject(Object.assign(new Error("no"), { statusCode: 400 }));
const lost = () => Promise.reject(new Error("Failed to fetch"));

describe("useSendOnce", () => {
  it("a second press while the first is running does nothing", async () => {
    let finish!: (v: string) => void;
    const send = vi.fn(() => new Promise<string>((r) => (finish = r)));
    const once = useSendOnce();
    const first = once.attempt(send);
    expect(await once.attempt(send)).toBeUndefined();
    finish("ok");
    expect(await first).toBe("ok");
    expect(send).toHaveBeenCalledTimes(1);
  });

  it("nor after it worked, or after a failure that may have sent", async () => {
    for (const [work, state] of [
      [() => Promise.resolve("ok"), "sent"],
      [lost, "unclear"],
    ] as const) {
      const send = vi.fn<() => Promise<string>>(work);
      const once = useSendOnce();
      await once.attempt(send).catch(() => {});
      expect(once.locked.value).toBe(state);
      await once.attempt(send);
      expect(send).toHaveBeenCalledTimes(1);
    }
  });

  it("treats a 409 already_sent as sent, not unclear, and stays off", async () => {
    const once = useSendOnce();
    const dup = vi.fn(() => Promise.reject(Object.assign(new Error("sent"), { statusCode: 409, data: { code: "already_sent" } })));
    await expect(once.attempt(dup)).rejects.toThrow("sent");
    expect(once.locked.value).toBe("sent");
    await once.attempt(dup);
    expect(dup).toHaveBeenCalledTimes(1);
  });

  it("comes back after a refusal, and after nothing was sent", async () => {
    const once = useSendOnce();
    await expect(once.attempt(refused)).rejects.toThrow("no");
    await once.attempt(async () => undefined);
    expect(once.locked.value).toBeNull();
    expect(await once.attempt(async () => "ok")).toBe("ok");
  });
});
