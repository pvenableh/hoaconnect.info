import { describe, expect, it, vi } from "vitest";
import { readMany } from "#core/server/utils/ledger-writer";
import { loadLocked } from "#core/server/utils/month-close";

describe("readMany (S15: Directus answers each request in turn, so reads go together)", () => {
  it("makes ONE batch call when the client can batch", async () => {
    const batch = vi.fn(async (specs: Record<string, any>) => Object.fromEntries(Object.keys(specs).map((k) => [k, [{ k }]])));
    const request = vi.fn();
    const out = await readMany({ request, batch }, { a: ["x", ["id"], {}], b: ["y", ["id"], { z: 1 }, { sort: ["id"], limit: 1 }] });
    expect(batch).toHaveBeenCalledTimes(1);
    expect(request).not.toHaveBeenCalled();
    expect(batch.mock.calls[0]![0].b).toMatchObject({ collection: "y", filter: { z: 1 }, sort: ["id"], limit: 1 });
    expect(batch.mock.calls[0]![0].a.limit).toBe(-1);
    expect(out.a).toEqual([{ k: "a" }]);
  });
  it("reads one collection at a time with a plain client, as before", async () => {
    const request = vi.fn(async () => [{ id: 1 }]);
    const out = await readMany({ request }, { a: ["x", ["id"], {}], b: ["y", ["id"], {}] });
    expect(request).toHaveBeenCalledTimes(2);
    expect(out).toEqual({ a: [{ id: 1 }], b: [{ id: 1 }] });
  });
  it("loadLocked is one request on a batching client", async () => {
    const batch = vi.fn(async () => ({ orgs: [{ id: "o", modules: {}, payment_setup: {} }], periods: [], years: [] }));
    await loadLocked({ request: vi.fn(), batch }, "o", { flag: "1" }).catch(() => null);
    expect(batch).toHaveBeenCalledTimes(1);
  });
});
