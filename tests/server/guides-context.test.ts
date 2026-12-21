/** GET /api/org/guides/context: members only, and silent until the flag is on. */
import { afterEach, describe, expect, it, vi } from "vitest";

vi.mock("@directus/sdk", () => ({ readItems: (c: string, q: unknown) => ({ c, q }) }));

const request = vi.fn(async () => [
  { name: "Palm Court", governing_law: "fl_720", payment_setup: "other_system", payment_options: { v: 1, external: { label: "Coastal" } } },
]);
let allowed = true;
vi.stubGlobal("defineEventHandler", (fn: unknown) => fn);
vi.stubGlobal("getQuery", () => ({ orgId: "o1" }));
vi.stubGlobal("createError", (e: { statusCode: number }) => Object.assign(new Error(), e));
vi.stubGlobal("getRoleContextWith", async () => ({ allowed }));
vi.stubGlobal("getTypedDirectus", () => ({ request }));

const handler = (await import("../../core/server/api/org/guides/context.get")).default as unknown as (e: unknown) => Promise<Record<string, unknown>>;

afterEach(() => {
  delete process.env.PAYMENT_OPTIONS;
  allowed = true;
  request.mockClear();
});

describe("guides context", () => {
  it("refuses a stranger", async () => {
    allowed = false;
    await expect(handler({})).rejects.toMatchObject({ statusCode: 403 });
  });
  it("names no new field while the flag is off", async () => {
    expect(await handler({})).toMatchObject({ on: false });
    expect(request).not.toHaveBeenCalled();
  });
  it("answers the setup, the law and the other system's name", async () => {
    process.env.PAYMENT_OPTIONS = "1";
    expect(await handler({})).toMatchObject({ on: true, setup: "other_system", law: "fl_720", community: "Palm Court", system: "Coastal" });
  });
});
