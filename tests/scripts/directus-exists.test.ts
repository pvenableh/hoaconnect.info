/**
 * The schema scripts' existence probe: absent only when Directus says so.
 */
import { describe, expect, it } from "vitest";
import { DirectusProbeError, directusExists } from "../../scripts/lib/directus-exists";

type Step = number | Error;

function fakeFetch(steps: Step[]) {
  const calls: string[] = [];
  const impl = (async (url: string) => {
    calls.push(url);
    const step = steps.shift();
    if (step === undefined) throw new Error("unexpected extra call");
    if (step instanceof Error) throw step;
    return new Response(step === 204 ? null : "{}", { status: step });
  }) as unknown as typeof fetch;
  return { impl, calls };
}

function run(steps: Step[], attempts = 4) {
  const f = fakeFetch(steps);
  const waits: number[] = [];
  const promise = directusExists("/fields/hoa_connections/secret", {
    baseUrl: "https://d.test",
    token: "t",
    attempts,
    baseDelayMs: 100,
    fetchImpl: f.impl,
    sleep: async (ms) => {
      waits.push(ms);
    },
  });
  return { promise, calls: f.calls, waits };
}

describe("directusExists", () => {
  it("exists on 2xx", async () => {
    expect(await run([200]).promise).toBe(true);
  });

  it("is absent on 403 and 404", async () => {
    expect(await run([403]).promise).toBe(false);
    expect(await run([404]).promise).toBe(false);
  });

  it("retries 503 'under pressure' with backoff, then answers", async () => {
    const r = run([503, 503, 200]);
    expect(await r.promise).toBe(true);
    expect(r.waits).toEqual([100, 200]);
    expect(r.calls).toHaveLength(3);
    expect(r.calls[0]).toBe("https://d.test/fields/hoa_connections/secret");
  });

  it("retries 429, other 5xx and network errors", async () => {
    expect(await run([429, 500, 502, 504, 404], 5).promise).toBe(false);
    expect(await run([new Error("ECONNRESET"), 200]).promise).toBe(true);
  });

  it("never reads a 503 that does not clear as absent", async () => {
    const r = run([503, 503, 503, 503]);
    await expect(r.promise).rejects.toBeInstanceOf(DirectusProbeError);
    await expect(run([503, 503, 503, 503]).promise).rejects.toThrow(/HTTP 503 after 4 tries/);
    expect(r.waits).toEqual([100, 200, 400]);
  });

  it("stops at once on a status that is neither present, absent nor transient", async () => {
    const r = run([401]);
    await expect(r.promise).rejects.toThrow(/HTTP 401/);
    expect(r.calls).toHaveLength(1);
    await expect(run([400]).promise).rejects.toBeInstanceOf(DirectusProbeError);
  });

  it("does not put the token in its error", async () => {
    const f = fakeFetch([401]);
    const err = await directusExists("/collections/x", { baseUrl: "https://d.test", token: "secret-admin-token", fetchImpl: f.impl }).catch((e) => e);
    expect(String(err.message)).not.toContain("secret-admin-token");
  });
});
