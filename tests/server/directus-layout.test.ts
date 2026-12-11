/**
 * The batch reader's layout: a new server starts from the saved copy and reads
 * the live one later, in the background, instead of in its busiest first
 * moments (directus-graphql.ts, LAYOUT_TIMING).
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { layoutOf } from "#core/server/utils/directus-layout";
import savedLayout from "#core/server/generated/directus-layout.json";

const relationRows = [
  { collection: "hoa_members", field: "organization", related_collection: "hoa_organizations", meta: { one_field: "members" } },
  { collection: "hoa_members", field: "thing", related_collection: null },
];
const fieldRows = [
  { collection: "hoa_members", field: "organization", type: "uuid" },
  { collection: "hoa_members", field: "id", type: "uuid" },
  { collection: "hoa_charges", field: "amount", type: "decimal", schema: { numeric_scale: 2 } },
];

describe("layoutOf", () => {
  it("keeps relations, aliases, decimal scales and every field, sorted", () => {
    expect(layoutOf(relationRows, fieldRows)).toEqual({
      m2o: { "hoa_members.organization": "hoa_organizations" },
      o2m: { "hoa_organizations.members": "hoa_members" },
      decimals: { "hoa_charges.amount": 2 },
      fields: { hoa_members: ["id", "organization"], hoa_charges: ["amount"] },
    });
  });
});

describe("the saved layout", () => {
  it("is a whole schema the reader can use", () => {
    const l = savedLayout as any;
    expect(Object.keys(l.fields).length).toBeGreaterThan(100);
    expect(l.fields.hoa_members).toContain("organization");
    expect(l.m2o["hoa_members.organization"]).toBe("hoa_organizations");
  });
});

describe("when the live layout is read", () => {
  let fetchMock: ReturnType<typeof vi.fn>;
  const LIVE = { data: { relations: relationRows, fields: fieldRows } };
  const BATCH = { data: { m: [{ id: "m1" }] } };
  const isLayout = (c: any[]) => String(c[0]).endsWith("/graphql/system");
  const layoutReads = () => fetchMock.mock.calls.filter(isLayout).length;
  const spec = { m: { collection: "hoa_members", fields: ["id"] } };

  async function fresh() {
    vi.resetModules();
    return import("#core/server/utils/directus-graphql");
  }

  beforeEach(() => {
    vi.useFakeTimers();
    vi.spyOn(Math, "random").mockReturnValue(0);
    vi.spyOn(console, "warn").mockImplementation(() => {});
    vi.stubGlobal("useRuntimeConfig", () => ({ directus: { url: "https://d.test", staticToken: "t" } }));
    fetchMock = vi.fn(async (url: string) =>
      new Response(JSON.stringify(String(url).endsWith("/graphql/system") ? LIVE : BATCH), { headers: { "content-type": "application/json" } })
    );
    vi.stubGlobal("fetch", fetchMock);
  });
  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it("a new server batches at once from the saved layout and reads nothing else", async () => {
    const { readItemsBatch } = await fresh();
    await Promise.all([readItemsBatch(spec), readItemsBatch(spec), readItemsBatch(spec)]);
    expect(layoutReads()).toBe(0);
    expect(fetchMock.mock.calls.map((c) => String(c[0]))).toEqual(Array(3).fill("https://d.test/graphql"));
  });

  it("reads the live layout once, a minute in, and every half hour after", async () => {
    const { readItemsBatch, LAYOUT_TIMING } = await fresh();
    await readItemsBatch(spec);
    await vi.advanceTimersByTimeAsync(LAYOUT_TIMING.firstReadMs - 1);
    expect(layoutReads()).toBe(0);
    await vi.advanceTimersByTimeAsync(1);
    expect(layoutReads()).toBe(1);

    await vi.advanceTimersByTimeAsync(LAYOUT_TIMING.refreshMs - 1);
    await readItemsBatch(spec);
    expect(layoutReads()).toBe(1);
    await vi.advanceTimersByTimeAsync(1);
    await readItemsBatch(spec);
    await vi.advanceTimersByTimeAsync(0);
    expect(layoutReads()).toBe(2);
  });

  it("after a failed read, waits before trying again rather than trying on every batch", async () => {
    const { readItemsBatch, LAYOUT_TIMING } = await fresh();
    fetchMock.mockImplementation(async (url: string) =>
      String(url).endsWith("/graphql/system")
        ? new Response('{"errors":[{"message":"Under pressure"}]}', { status: 503 })
        : new Response(JSON.stringify(BATCH), { headers: { "content-type": "application/json" } })
    );
    await readItemsBatch(spec);
    await vi.advanceTimersByTimeAsync(LAYOUT_TIMING.firstReadMs);
    expect(layoutReads()).toBe(1);
    for (let i = 0; i < 5; i++) await readItemsBatch(spec);
    expect(layoutReads()).toBe(1);
    await vi.advanceTimersByTimeAsync(LAYOUT_TIMING.retryMs);
    await readItemsBatch(spec);
    await vi.advanceTimersByTimeAsync(0);
    expect(layoutReads()).toBe(2);
  });

  it("uses the live layout once it has it", async () => {
    const { readItemsBatch, LAYOUT_TIMING } = await fresh();
    await vi.advanceTimersByTimeAsync(0);
    await readItemsBatch({ m: { collection: "hoa_members", fields: ["id", "status"] } });
    // The saved layout knows hoa_members.status; the live one above does not, so it leaves it out.
    expect(JSON.parse(fetchMock.mock.calls.at(-1)![1].body).query).toContain("id status");
    await vi.advanceTimersByTimeAsync(LAYOUT_TIMING.firstReadMs);
    await readItemsBatch({ m: { collection: "hoa_members", fields: ["id", "status"] } });
    expect(JSON.parse(fetchMock.mock.calls.at(-1)![1].body).query).toContain("m: hoa_members { id }");
  });
});
