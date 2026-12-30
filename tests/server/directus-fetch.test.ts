/**
 * What repeats when Directus is too busy or does not answer: any request it
 * refused before doing any work, and otherwise only a read. A write that lost
 * its answer may already have been applied.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createDirectus, createItem, readItems, rest, staticToken } from "@directus/sdk";
import { DIRECTUS_REPEAT_WAITS_MS, directusFetch } from "#core/server/utils/directus-fetch";

const reset = () => Object.assign(new TypeError("fetch failed"), { cause: { code: "ECONNRESET" } });
const ok = () => new Response(JSON.stringify({ data: [{ id: "1" }] }), { headers: { "content-type": "application/json" } });
const answer = (status: number) => new Response("{}", { status });
const busy = () =>
  new Response(JSON.stringify({ errors: [{ message: 'Service "api" is unavailable. Under pressure.' }] }), { status: 503 });
const TRIES = DIRECTUS_REPEAT_WAITS_MS.length + 1;
const URL_ = "https://directus.test/items/hoa_units?filter=jane@example.com";

let fetchMock: ReturnType<typeof vi.fn>;
let logged: string[];
beforeEach(() => {
  vi.stubGlobal("fetch", (fetchMock = vi.fn()));
  // No real waiting.
  vi.stubGlobal("setTimeout", (fn: () => void) => (queueMicrotask(fn), 0));
  logged = [];
  for (const level of ["warn", "error"] as const) vi.spyOn(console, level).mockImplementation((m) => void logged.push(String(m)));
});
afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe("directusFetch", () => {
  it("repeats a read whose connection failed, and logs the code without the query", async () => {
    fetchMock.mockRejectedValueOnce(reset()).mockResolvedValueOnce(ok());
    expect((await directusFetch(URL_)).status).toBe(200);
    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(logged.join()).toContain("GET /items/hoa_units: ECONNRESET");
    expect(logged.join()).not.toContain("jane");
  });

  it.each([502, 503, 504])("repeats a read the gateway answered %i", async (status) => {
    fetchMock.mockResolvedValueOnce(answer(status)).mockResolvedValueOnce(ok());
    expect((await directusFetch(URL_)).status).toBe(200);
  });

  it.each([400, 401, 403, 404, 500])("takes a %i as the answer", async (status) => {
    fetchMock.mockResolvedValue(answer(status));
    expect((await directusFetch(URL_)).status).toBe(status);
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it("gives up after its repeats, with the last answer or error", async () => {
    fetchMock.mockRejectedValue(reset());
    await expect(directusFetch(URL_)).rejects.toThrow("fetch failed");
    expect(fetchMock).toHaveBeenCalledTimes(TRIES);
    fetchMock.mockImplementation(async () => busy());
    const last = await directusFetch(URL_);
    expect(last.status).toBe(503);
    expect(await last.text()).toContain("Under pressure");
  });

  it.each(["GET", "POST", "PATCH", "DELETE"])("repeats a %s Directus was too busy to take", async (method) => {
    fetchMock.mockResolvedValueOnce(busy()).mockResolvedValueOnce(busy()).mockResolvedValueOnce(ok());
    expect((await directusFetch(URL_, { method })).status).toBe(200);
    expect(fetchMock).toHaveBeenCalledTimes(3);
  });

  it("cannot repeat a body that is a stream", async () => {
    fetchMock.mockImplementation(async () => busy());
    expect((await directusFetch(URL_, { method: "POST", body: new ReadableStream() })).status).toBe(503);
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it.each(["POST", "PATCH", "DELETE"])("does not repeat a %s that got no answer", async (method) => {
    fetchMock.mockRejectedValue(reset());
    await expect(directusFetch(URL_, { method })).rejects.toThrow("fetch failed");
    fetchMock.mockResolvedValue(answer(503));
    expect((await directusFetch(URL_, { method })).status).toBe(503);
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it("repeats a POST the caller says only reads", async () => {
    fetchMock.mockRejectedValueOnce(reset()).mockResolvedValueOnce(ok());
    expect((await directusFetch(URL_, { method: "POST" }, { readOnly: true })).status).toBe(200);
  });

  it("does not repeat a read the caller gave up on", async () => {
    fetchMock.mockRejectedValue(reset());
    await expect(directusFetch(URL_, { signal: AbortSignal.abort() })).rejects.toThrow();
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it("works as the SDK's fetch: a read repeats, a create does not", async () => {
    const client = createDirectus<any>("https://directus.test", { globals: { fetch: (u: string, i?: RequestInit) => directusFetch(u, i) } })
      .with(staticToken("t"))
      .with(rest());
    fetchMock.mockRejectedValueOnce(reset()).mockResolvedValueOnce(ok());
    expect(await client.request(readItems("hoa_units"))).toEqual([{ id: "1" }]);
    fetchMock.mockClear();
    fetchMock.mockRejectedValue(reset());
    await expect(client.request(createItem("hoa_units", {}))).rejects.toBeTruthy();
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it.each(["application/octet-stream", ""])("never lets a gateway's page pass for a write that worked (content type %j)", async (type) => {
    const client = createDirectus<any>("https://directus.test", { globals: { fetch: (u: string, i?: RequestInit) => directusFetch(u, i) } })
      .with(staticToken("t"))
      .with(rest());
    const headers = type ? { "content-type": type } : undefined;
    fetchMock.mockImplementation(async () => new Response(new Uint8Array([60, 104]), { status: 502, headers }));
    await expect(client.request(createItem("hoa_units", {}))).rejects.toMatchObject({ errors: [{ extensions: { code: "SERVICE_UNAVAILABLE" } }] });
  });
});
