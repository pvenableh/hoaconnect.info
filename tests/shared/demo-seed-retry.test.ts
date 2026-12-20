import { afterEach, describe, expect, it, vi } from "vitest";
import { makeClient, seedRetryDelayMs, SEED_RETRIES } from "#core/shared/demo/seed";

const reply = (status: number, body = "", headers: Record<string, string> = {}) => new Response(body, { status, headers });

describe("demo seed client under load", () => {
  afterEach(() => vi.unstubAllGlobals());

  it("waits 1, 2, 4… seconds, or what Retry-After says", () => {
    expect([1, 2, 3, 4, 5].map((n) => seedRetryDelayMs(n))).toEqual([1000, 2000, 4000, 8000, 16000]);
    expect(seedRetryDelayMs(1, "3")).toBe(3000);
    expect(seedRetryDelayMs(1, "600")).toBe(60000);
  });

  it("retries an 'Under pressure' 503 and returns the answer", async () => {
    const fetchMock = vi.fn()
      .mockResolvedValueOnce(reply(503, '{"errors":[{"message":"Under pressure"}]}'))
      .mockResolvedValueOnce(reply(503))
      .mockResolvedValueOnce(reply(200, '{"data":[1]}'));
    vi.stubGlobal("fetch", fetchMock);
    const waits: number[] = [];
    const dx = makeClient({ baseUrl: "https://x", token: "t", sleep: async (ms) => void waits.push(ms) });
    await expect(dx("/items/a")).resolves.toEqual({ data: [1] });
    expect(fetchMock).toHaveBeenCalledTimes(3);
    expect(waits).toEqual([1000, 2000]);
  });

  it("gives up after the last retry, and never retries a 400", async () => {
    const busy = vi.fn().mockImplementation(async () => reply(503, "busy"));
    vi.stubGlobal("fetch", busy);
    const dx = makeClient({ baseUrl: "https://x", token: "t", sleep: async () => {} });
    await expect(dx("/items/a")).rejects.toThrow("HTTP 503");
    expect(busy).toHaveBeenCalledTimes(SEED_RETRIES + 1);

    const bad = vi.fn().mockImplementation(async () => reply(400, "nope"));
    vi.stubGlobal("fetch", bad);
    await expect(makeClient({ baseUrl: "https://x", token: "t", sleep: async () => {} })("/items/a")).rejects.toThrow("HTTP 400");
    expect(bad).toHaveBeenCalledTimes(1);
  });
});
