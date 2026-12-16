/**
 * The public organization answer and the phone line (docs/spec-phone-line.md
 * §14.10, §16 "PH.9"): the number, and only the number, and only while the line
 * is active, the add-on is on and the community chose to show it.
 */
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { H3Event } from "h3";
import { publicPhoneNumber } from "#core/server/utils/public-org";

vi.mock("@directus/sdk", () => ({
  readItems: (collection: string, query: any) => ({ op: "readItems", collection, query }),
}));
vi.stubGlobal("defineEventHandler", (fn: unknown) => fn);

const find = (await import("#core/server/api/hoa/find.get")).default as (e: H3Event) => Promise<any>;
const bySlug = (await import("#core/server/api/hoa/by-slug.get")).default as (e: H3Event) => Promise<any>;

const NUMBER = "+15105550142";
const lineRow = (over: Record<string, unknown> = {}, addons: unknown = { phone_line: true }) => ({
  state: "active",
  show_on_site: true,
  phone_number: NUMBER,
  organization: { active_addons: addons },
  ...over,
});

const h = vi.hoisted(() => ({ lines: [] as any[], lineReads: [] as any[], failLine: false }));
const orgRow = () => ({ id: "org-1", slug: "elm", name: "Elm Court", phone: "+15105550100", settings: { id: "s-1" } });

beforeEach(() => {
  h.lines = [];
  h.lineReads = [];
  h.failLine = false;
  vi.stubGlobal("getQuery", () => ({ slug: "elm" }));
  vi.stubGlobal("getUserSession", async () => ({}));
  vi.stubGlobal("isAppAdminSession", () => false);
  vi.stubGlobal("setResponseHeader", () => {});
  const batch = async (specs: Record<string, any>) => {
    const out: Record<string, any[]> = {};
    for (const [k, s] of Object.entries<any>(specs)) {
      if (s.collection === "phone_lines") {
        h.lineReads.push(s);
        if (h.failLine) throw new Error("directus down");
        out[k] = h.lines;
      } else out[k] = s.collection === "hoa_organizations" ? [orgRow()] : [];
    }
    return out;
  };
  vi.stubGlobal("readItemsBatch", batch);
  vi.stubGlobal("readItemsBatchRest", async (specs: Record<string, any>) => {
    if (h.failLine && Object.values<any>(specs)[0].collection === "phone_lines") throw new Error("directus down");
    return batch(specs);
  });
  vi.stubGlobal("getTypedDirectus", () => ({
    request: async (op: any) => {
      if (op.collection === "phone_lines") {
        h.lineReads.push(op.query);
        if (h.failLine) throw new Error("directus down");
        return h.lines;
      }
      return [orgRow()];
    },
  }));
  vi.spyOn(console, "error").mockImplementation(() => {});
});

describe("publicPhoneNumber", () => {
  it("answers the number only for an active line, with the add-on on, shown on the site", () => {
    expect(publicPhoneNumber([lineRow()])).toBe(NUMBER);
  });

  it.each([
    ["suspended", lineRow({ state: "suspended" })],
    ["pending", lineRow({ state: "pending" })],
    ["released", lineRow({ state: "released", phone_number: null })],
    ["not shown", lineRow({ show_on_site: false })],
    ["add-on off", lineRow({}, {})],
    ["no add-ons", lineRow({}, null)],
    ["voice add-on only", lineRow({}, { phone_voice: true })],
    ["no number", lineRow({ phone_number: null })],
    ["a number that is not E.164", lineRow({ phone_number: "510-555-0142" })],
    ["no community row", { ...lineRow(), organization: null }],
  ])("answers nothing when the line is %s", (_label, row) => {
    expect(publicPhoneNumber([row])).toBeNull();
  });

  it("answers nothing for no row at all", () => {
    expect(publicPhoneNumber([])).toBeNull();
    expect(publicPhoneNumber(null)).toBeNull();
  });
});

describe.each([
  ["find", () => find],
  ["by-slug", () => bySlug],
])("GET /api/hoa/%s", (_label, handler) => {
  it("carries the number when the line is on and shown", async () => {
    h.lines = [lineRow()];
    expect((await handler()({} as H3Event)).phone_line_number).toBe(NUMBER);
  });

  it("carries null when the add-on is off, the line is not active or it is not shown", async () => {
    for (const row of [lineRow({}, {}), lineRow({ state: "suspended" }), lineRow({ show_on_site: false })]) {
      h.lines = [row];
      expect((await handler()({} as H3Event)).phone_line_number).toBeNull();
    }
    h.lines = [];
    expect((await handler()({} as H3Event)).phone_line_number).toBeNull();
  });

  it("adds no other field of the line, the add-ons or the account to the answer", async () => {
    h.lines = [{ ...lineRow(), twilio_number_sid: `PN${"d".repeat(32)}`, greeting_text: "Hello", voice: "v1", audio: { items: {} }, purchased_by: "u-1", id: "line-1" }];
    const org = await handler()({} as H3Event);
    const text = JSON.stringify(org);
    expect(Object.keys(org).filter((k) => /phone|addon|twilio|voice|greeting|audio/.test(k))).toEqual(["phone", "phone_line_number"]);
    for (const secret of ["PN" + "d".repeat(32), "Hello", "active_addons", "purchased_by", "line-1"]) expect(text).not.toContain(secret);
  });

  it("asks only for the line's state, whether it is shown, its number and the add-on map, and filters to active and shown", async () => {
    await handler()({} as H3Event);
    const read = h.lineReads[0];
    expect(read.fields).toEqual(["state", "show_on_site", "phone_number", "organization.active_addons"]);
    expect(JSON.stringify(read.filter)).toContain('"state":{"_eq":"active"}');
    expect(JSON.stringify(read.filter)).toContain('"show_on_site":{"_eq":true}');
  });

  it("a failed read of the line is no number, never a failed answer", async () => {
    h.failLine = true;
    const org = await handler()({} as H3Event);
    expect(org.name).toBe("Elm Court");
    expect(org.phone_line_number).toBeNull();
  });
});
