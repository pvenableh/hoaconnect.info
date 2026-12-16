/**
 * `requirePhoneAdmin` and `loadLine` (docs/spec-phone-line.md §6.1, §10.1).
 */
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { H3Event } from "h3";
import { LINE, ORG, OTHER, db, events, seedOrg, stubPhoneGlobals } from "./__fixtures__/phone-db";

vi.mock("@directus/sdk", async () => (await import("./__fixtures__/phone-db")).sdkMock);
vi.mock("#core/server/utils/directus-graphql", async () => ({ readItemsBatch: (await import("./__fixtures__/phone-db")).fakeBatch }));

const { requirePhoneAdmin, loadLine } = await import("#core/server/utils/phone-line");
const { requireAddon } = await import("#core/server/utils/addons");

let admin: boolean;
let active: boolean;
let sawExtra: Record<string, any> | null;

beforeEach(() => {
  stubPhoneGlobals();
  admin = true;
  active = true;
  sawExtra = null;
  vi.stubGlobal("getRoleContextWith", async (_e: unknown, _org: string, extra: Record<string, any>) => {
    sawExtra = extra;
    return {
      context: { hats: { admin }, active },
      allowed: true,
      rows: { org_gate: [{ id: ORG, active_addons: { phone_line: true }, modules: null, is_demo: false }], mine: [{ id: "x" }] },
    };
  });
});

describe("requirePhoneAdmin", () => {
  it("lets an active admin through and hands back the route's rows", async () => {
    const out = await requirePhoneAdmin({} as H3Event, ORG, { mine: { collection: "phone_lines", fields: ["id"] } as any });
    expect(out.context.hats.admin).toBe(true);
    expect(out.rows.mine).toEqual([{ id: "x" }]);
    expect(Object.keys(out.rows)).toEqual(["mine"]);
    expect(Object.keys(sawExtra!)).toEqual(["org_gate", "mine"]);
  });

  it("is 404 Not found for everyone else, with no hint the feature exists", async () => {
    for (const [a, act] of [
      [false, true], // member, board member, manager: not an admin hat
      [true, false], // an inactive admin
      [false, false], // signed out
    ] as const) {
      admin = a;
      active = act;
      await expect(requirePhoneAdmin({} as H3Event, ORG)).rejects.toMatchObject({ statusCode: 404, statusMessage: "Not found" });
    }
  });

  it("remembers the community's add-on row, so requireAddon needs no read, and only after the role", async () => {
    const event = {} as H3Event;
    db.failReads = true; // a read now would throw
    await requirePhoneAdmin(event, ORG);
    await expect(requireAddon(event, ORG, "phone_line")).resolves.toBeUndefined();
    await expect(requireAddon(event, ORG, "phone_voice")).rejects.toMatchObject({ statusCode: 402, data: { reason: "addon_required", addon: "phone_voice" } });
  });
});

describe("loadLine", () => {
  const seedLine = () => {
    seedOrg();
    seedOrg({ id: OTHER, name: "Other Place", slug: "other", timezone: null, active_addons: {} });
    db.rows("phone_lines").push({ id: LINE, organization: ORG, state: "active", phone_number: "+15105550142", voice: "standard" });
    db.rows("phone_accounts").push({ id: "pa-1", organization: ORG, twilio_subaccount_sid: "x", blocked_month: null }, { id: "pa-2", organization: OTHER });
    db.rows("phone_directory_entries").push(
      { id: "e1", line: LINE, menu_key: 1, label: "the president", target_kind: "board_seat", active: true },
      { id: "e2", line: LINE, menu_key: 2, label: "the office", target_kind: "number", active: false }
    );
  };

  it("reads the line, community, account and active choices in one batch", async () => {
    seedLine();
    events.length = 0;
    const account = { id: "pa-1", organization: ORG };
    const out = await loadLine(LINE, { account });
    expect(events).toEqual(["batch:line,entries"]);
    expect(out!.line).toMatchObject({ id: LINE, organization: ORG, state: "active" });
    expect(out!.org).toMatchObject({ id: ORG, name: "Elm Court", slug: "elm", is_demo: false });
    expect(out!.account).toBe(account);
    expect(out!.entries.map((e) => e.id)).toEqual(["e1"]);
    expect(out!.addons).toEqual({ phone_line: true, phone_voice: false });
    expect(out!.timeZone).toBe("America/New_York");
    expect(out!.today).toMatch(/^\d{4}-\d{2}-\d{2}$/);
  });

  it("with an org id, reads the account in the same batch", async () => {
    seedLine();
    events.length = 0;
    const out = await loadLine(LINE, { orgId: ORG });
    expect(events).toEqual(["batch:line,entries,account"]);
    expect(out!.account!.id).toBe("pa-1");
  });

  it("with nothing, reads the account once the line is known", async () => {
    seedLine();
    events.length = 0;
    const out = await loadLine(LINE);
    expect(events).toEqual(["batch:line,entries", "batch:account"]);
    expect(out!.account!.id).toBe("pa-1");
  });

  it("includes switched-off choices when asked", async () => {
    seedLine();
    expect((await loadLine(LINE, { orgId: ORG, includeInactive: true }))!.entries).toHaveLength(2);
  });

  it("is null for another community's line, whichever way it is asked", async () => {
    seedLine();
    expect(await loadLine(LINE, { account: { id: "pa-2", organization: OTHER } as any })).toBeNull();
    expect(await loadLine(LINE, { orgId: OTHER })).toBeNull();
  });

  it("is null for an unknown line or an empty id, and falls back to the default time zone", async () => {
    seedLine();
    expect(await loadLine("nope", { orgId: ORG })).toBeNull();
    expect(await loadLine("")).toBeNull();
    db.rows("phone_lines").push({ id: "line-2", organization: OTHER, state: "active", voice: "standard" });
    expect((await loadLine("line-2", { orgId: OTHER }))!.timeZone).toBe("America/New_York");
  });

  it("throws when Directus fails; that is not 'no line'", async () => {
    seedLine();
    db.failReads = true;
    await expect(loadLine(LINE, { orgId: ORG })).rejects.toThrow("directus down");
  });
});
