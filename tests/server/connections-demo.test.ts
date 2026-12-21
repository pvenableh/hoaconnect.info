/**
 * The demo adapter (docs/spec-connections.md, "Adapters"): both categories,
 * fixed sample data, no network.
 */
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { inflateSync } from "node:zlib";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  DEMO_CAMERAS,
  DEMO_DEFAULT_PER_PAGE,
  DEMO_DOORS,
  DEMO_EVENT_COUNT,
  DEMO_IMAGE_HEIGHT,
  DEMO_IMAGE_WIDTH,
  DEMO_MAX_PER_PAGE,
  DEMO_PEOPLE,
  demoAccessAdapter,
  demoAccountingAdapter,
  demoCameraAdapter,
  demoImagePng,
} from "#core/server/connections/demo";
import type { AccessEvent } from "#core/shared/connections/categories";
import { DEMO_QBO_COMPANY_NAME, DEMO_QBO_REALM, DEMO_QBO_ROWS } from "#core/shared/demo/quickbooks-sample";
import { PROVIDER_CATEGORIES } from "#core/shared/connections/records";

const NOW = new Date("2026-12-04T12:00:00.000Z");
const now = () => NOW;

// No network: any fetch fails the test.
beforeEach(() => {
  vi.stubGlobal("fetch", () => {
    throw new Error("the demo adapter must not use the network");
  });
});
afterEach(() => vi.unstubAllGlobals());

async function allEvents(adapter = demoAccessAdapter({ now })): Promise<AccessEvent[]> {
  const out: AccessEvent[] = [];
  let cursor: string | null = null;
  do {
    const page = await adapter.listEvents({ cursor, perPage: 17 });
    out.push(...page.events);
    cursor = page.next;
  } while (cursor);
  return out;
}

function pngSize(bytes: Uint8Array): { w: number; h: number } {
  const b = Buffer.from(bytes);
  expect(b.subarray(0, 8)).toEqual(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]));
  expect(b.subarray(12, 16).toString("ascii")).toBe("IHDR");
  return { w: b.readUInt32BE(16), h: b.readUInt32BE(20) };
}

describe("the demo serves both categories", () => {
  it("is the provider the records say it is", () => {
    expect(demoAccessAdapter().provider).toBe("demo");
    expect(demoAccessAdapter().category).toBe("access_control");
    expect(demoCameraAdapter().category).toBe("cameras");
    expect(PROVIDER_CATEGORIES.demo).toEqual(["access_control", "cameras", "bank_feed", "accounting"]);
  });

  it("always tests ok", async () => {
    expect(await demoAccessAdapter().test()).toEqual({ ok: true });
    expect(await demoCameraAdapter().test()).toEqual({ ok: true });
  });
});

describe("door events", () => {
  it("are the same every time, newest first, laid back from now", async () => {
    const a = await allEvents();
    const b = await allEvents();
    expect(a).toEqual(b);
    expect(a).toHaveLength(DEMO_EVENT_COUNT);
    for (let i = 1; i < a.length; i++) expect(a[i - 1]!.at >= a[i]!.at).toBe(true);
    expect(Date.parse(a[0]!.at)).toBeLessThan(NOW.getTime());
    expect(Date.parse(a.at(-1)!.at)).toBeGreaterThan(NOW.getTime() - 8 * 24 * 3600 * 1000);
  });

  it("move with the clock, keeping their ids", async () => {
    const later = new Date(NOW.getTime() + 3600_000);
    const a = await allEvents();
    const b = await allEvents(demoAccessAdapter({ now: () => later }));
    expect(b.map((e) => e.id)).toEqual(a.map((e) => e.id));
    expect(Date.parse(b[0]!.at) - Date.parse(a[0]!.at)).toBe(3600_000);
  });

  it("name known doors and people, or no person", async () => {
    const doors = new Set(DEMO_DOORS.map((d) => d.name));
    const people = new Map(DEMO_PEOPLE.map((p) => [p.id, p.name]));
    const events = await allEvents();
    for (const e of events) {
      expect(doors.has(e.door)).toBe(true);
      if (e.person) expect(people.get(e.person.id)).toBe(e.person.name);
      expect(["granted", "denied"]).toContain(e.result);
    }
    expect(events.some((e) => e.result === "denied")).toBe(true);
    expect(events.some((e) => e.person === null)).toBe(true);
    expect(events.some((e) => e.hasPhoto)).toBe(true);
    expect(events.some((e) => !e.hasPhoto)).toBe(true);
  });

  it("page by cursor, with a default and a cap", async () => {
    const adapter = demoAccessAdapter({ now });
    const first = await adapter.listEvents({});
    expect(first.events).toHaveLength(DEMO_DEFAULT_PER_PAGE);
    expect(first.next).toBe(String(DEMO_DEFAULT_PER_PAGE));
    const big = await adapter.listEvents({ perPage: 10_000 });
    expect(big.events.length).toBeLessThanOrEqual(DEMO_MAX_PER_PAGE);
    expect(big.next).toBeNull();
    const second = await adapter.listEvents({ cursor: first.next });
    expect(second.events[0]!.id).not.toBe(first.events[0]!.id);
    // A cursor that is not ours starts from the top.
    expect((await adapter.listEvents({ cursor: "garbage" })).events[0]).toEqual(first.events[0]);
  });

  it("filter by since", async () => {
    const all = await allEvents();
    const since = all[9]!.at;
    const recent = await demoAccessAdapter({ now }).listEvents({ since, perPage: 100 });
    expect(recent.events.map((e) => e.id)).toEqual(all.slice(0, 10).map((e) => e.id));
  });
});

describe("entry photos", () => {
  it("are PNGs for events that have one, and null otherwise", async () => {
    const adapter = demoAccessAdapter({ now });
    const events = await allEvents();
    const withPhoto = events.find((e) => e.hasPhoto)!;
    const without = events.find((e) => !e.hasPhoto)!;
    const photo = await adapter.eventPhoto(withPhoto.id);
    expect(photo?.contentType).toBe("image/png");
    expect(pngSize(photo!.bytes)).toEqual({ w: DEMO_IMAGE_WIDTH, h: DEMO_IMAGE_HEIGHT });
    expect(await adapter.eventPhoto(without.id)).toBeNull();
    expect(await adapter.eventPhoto("evt-999")).toBeNull();
  });
});

describe("people and doors", () => {
  it("lists the demo community's invented residents, at invented domains only, and the doors", async () => {
    const adapter = demoAccessAdapter();
    const page = await adapter.listPeople({});
    expect(page.items.length).toBe(DEMO_PEOPLE.length);
    expect(page.next).toBeNull();
    for (const p of page.items) if (p.email) expect(p.email).toMatch(/@(example\.com|harborviewlofts\.demo|hoaconnect\.info)$/);
    // personUnits names the same units as the people.
    expect(await adapter.personUnits!()).toEqual(Object.fromEntries(DEMO_PEOPLE.filter((p) => p.unit).map((p) => [p.id, p.unit])));
    expect(await adapter.listDoors()).toEqual(DEMO_DOORS);
  });

  it("hands out copies, so a caller cannot change the sample data", async () => {
    const adapter = demoAccessAdapter();
    const doors = (await adapter.listDoors()) as { name: string }[];
    doors[0]!.name = "changed";
    expect((await adapter.listDoors())[0]!.name).toBe(DEMO_DOORS[0]!.name);
  });
});

describe("sync (designed now, Decided 2)", () => {
  it("finds by email, then by name, and suspends and restores per adapter", async () => {
    const adapter = demoAccessAdapter();
    const sync = adapter.sync!;
    const byEmail = await sync.findPerson({ email: "  PRIYA.nair@harborviewlofts.demo " });
    expect(byEmail?.id).toBe("p-03");
    expect((await sync.findPerson({ name: "cleaning crew" }))?.id).toBe("p-11");
    expect(await sync.findPerson({ email: "nobody@example.com" })).toBeNull();

    await sync.suspendPerson("p-03");
    expect((await adapter.listPeople({})).items.find((p) => p.id === "p-03")?.active).toBe(false);
    // Another adapter's sample data is untouched.
    expect((await demoAccessAdapter().listPeople({})).items.find((p) => p.id === "p-03")?.active).toBe(true);
    await sync.restorePerson("p-03");
    expect((await adapter.listPeople({})).items.find((p) => p.id === "p-03")?.active).toBe(true);
    await expect(sync.suspendPerson("p-404")).rejects.toThrow();
  });
});

describe("cameras", () => {
  it("lists the cameras, one offline", async () => {
    const cams = await demoCameraAdapter().listCameras();
    expect(cams).toEqual(DEMO_CAMERAS);
    expect(cams.some((c) => !c.online)).toBe(true);
  });

  it("gives a PNG snapshot for an online camera, null for an offline or unknown one", async () => {
    const adapter = demoCameraAdapter();
    const online = DEMO_CAMERAS.find((c) => c.online)!;
    const offline = DEMO_CAMERAS.find((c) => !c.online)!;
    const snap = await adapter.snapshot(online.id);
    expect(snap?.contentType).toBe("image/png");
    expect(pngSize(snap!.bytes)).toEqual({ w: DEMO_IMAGE_WIDTH, h: DEMO_IMAGE_HEIGHT });
    expect(await adapter.snapshot(offline.id)).toBeNull();
    expect(await adapter.snapshot("cam-x")).toBeNull();
  });

  it("offers no live player", async () => {
    expect(await demoCameraAdapter().liveUrl(DEMO_CAMERAS[0]!.id)).toBeNull();
  });
});

describe("the drawn images", () => {
  it("are valid PNGs whose pixel data inflates to the declared size", () => {
    const png = demoImagePng("cam-front", false);
    // IDAT starts after the signature (8) and IHDR chunk (25).
    const idatLen = png.readUInt32BE(33);
    expect(png.subarray(37, 41).toString("ascii")).toBe("IDAT");
    const raw = inflateSync(png.subarray(41, 41 + idatLen));
    expect(raw.length).toBe((DEMO_IMAGE_WIDTH * 3 + 1) * DEMO_IMAGE_HEIGHT);
  });

  it("differ by subject and are stable", () => {
    expect(demoImagePng("cam-front", false).equals(demoImagePng("cam-front", false))).toBe(true);
    expect(demoImagePng("cam-front", false).equals(demoImagePng("cam-garage", false))).toBe(false);
    expect(demoImagePng("door-front", true).equals(demoImagePng("door-front", false))).toBe(false);
  });
});

describe("the demo accounting adapter (the sample QuickBooks company)", () => {
  const fixture = (name: string) => JSON.parse(readFileSync(resolve(__dirname, "../fixtures/quickbooks", `${name}.json`), "utf8"));

  it("can write to the sample company, and it always tests ok", async () => {
    const a = demoAccountingAdapter();
    expect(a).toMatchObject({ provider: "demo", category: "accounting" });
    expect(a.push).toBeDefined();
    expect(await a.test()).toEqual({ ok: true });
  });

  it("names the sample company", async () => {
    expect(await demoAccountingAdapter().companyInfo()).toEqual({ realmId: DEMO_QBO_REALM, companyName: DEMO_QBO_COMPANY_NAME });
  });

  it("serves the same rows as the hand-written fixtures", async () => {
    const a = demoAccountingAdapter();
    const files = { Class: "classes", Item: "items", Customer: "customers", Invoice: "invoices", Payment: "payments", CreditMemo: "credit-memos" } as const;
    for (const [entity, file] of Object.entries(files)) {
      const page = await a.query(entity as keyof typeof files, { startPosition: 1, maxResults: 1000 });
      expect(page.items).toEqual(fixture(file).QueryResponse[entity]);
      expect(page.total).toBe(page.items.length);
    }
    expect(fixture("company-info").CompanyInfo.Id).toBe(DEMO_QBO_REALM);
  });

  it("pages by 1-based position like Intuit's query language", async () => {
    const a = demoAccountingAdapter();
    const all = DEMO_QBO_ROWS.Customer;
    const p1 = await a.query("Customer", { startPosition: 1, maxResults: 2 });
    const p2 = await a.query("Customer", { startPosition: 3, maxResults: 2 });
    const end = await a.query("Customer", { startPosition: all.length + 1, maxResults: 2 });
    expect(p1.items.map((c) => c.Id)).toEqual(all.slice(0, 2).map((c) => c.Id));
    expect(p2.items.map((c) => c.Id)).toEqual(all.slice(2, 4).map((c) => c.Id));
    expect(p1.total).toBe(all.length);
    expect(end.items).toEqual([]);
  });

  it("honours the cutover filter on dated entities, and gives copies", async () => {
    const a = demoAccountingAdapter();
    const after = await a.query("Invoice", { where: "TxnDate >= '2026-11-05'", startPosition: 1, maxResults: 1000 });
    expect(after.items.map((i) => i.Id)).toEqual(["inv-4"]);
    expect(after.total).toBe(1);
    after.items[0]!.TotalAmt = 1;
    expect((await a.query("Invoice", { startPosition: 1, maxResults: 1000 })).items.find((i) => i.Id === "inv-4")!.TotalAmt).toBe(600);
  });

  it("reports no changes, for any entity, since any time", async () => {
    expect(await demoAccountingAdapter().changedSince(["Invoice", "Payment"], "2026-11-01T00:00:00.000Z")).toEqual({ Invoice: [], Payment: [] });
  });

  it("every sample invoice's lines add up to its total, in cents", () => {
    for (const inv of DEMO_QBO_ROWS.Invoice) {
      const lines = (inv.Line ?? []).reduce((n, l) => n + Math.round((l.Amount ?? 0) * 100), 0);
      expect(lines).toBe(Math.round((inv.TotalAmt ?? 0) * 100));
    }
  });
});
