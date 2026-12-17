import { describe, expect, it } from "vitest";
import {
  inWaitingScope,
  isOutboundType,
  parseWaitingScope,
  summonLabel,
  waitingFirst,
  waitingScopeFilter,
} from "#core/shared/ai/waiting";

describe("the Summon mark's words", () => {
  it("asks about the page when nothing waits", () => {
    expect(summonLabel("Roof Repair", 0)).toBe("Ask about Roof Repair");
    expect(summonLabel("", 0)).toBe("Ask about this page");
  });
  it("counts and says Review when cards wait", () => {
    expect(summonLabel("Roof Repair", 3)).toBe("3 waiting. Review");
  });
});

describe("parseWaitingScope", () => {
  it("is the whole community with nothing given", () => {
    expect(parseWaitingScope({})).toEqual({ kind: "all" });
  });
  it("is one record, with a page's word for a request grounded", () => {
    expect(parseWaitingScope({ entityType: "ticket", entityId: "abc-123" })).toEqual({
      kind: "entity",
      entityType: "request",
      entityId: "abc-123",
    });
  });
  it("lets a record win over a route", () => {
    expect(parseWaitingScope({ entityType: "project", entityId: "p1", route: "/admin/requests" })).toMatchObject({ kind: "entity" });
  });
  it("is an area from the route", () => {
    expect(parseWaitingScope({ route: "/admin/requests/123" })).toMatchObject({ kind: "area", entityTypes: expect.arrayContaining(["request"]) });
    expect(parseWaitingScope({ route: "/admin/communications" })).toMatchObject({ kind: "area", actionTypes: expect.arrayContaining(["send_email"]) });
    expect(parseWaitingScope({ route: "/admin/settings" })).toEqual({ kind: "none" });
    expect(parseWaitingScope({ route: "/admin" })).toEqual({ kind: "all" });
  });
  it("is not valid for half a record, odd characters or a route that is not a path", () => {
    for (const input of [
      { entityType: "request" },
      { entityId: "r1" },
      { entityType: "re quest", entityId: "r1" },
      { entityType: "request", entityId: "x".repeat(65) },
      { route: "admin/requests" },
      { route: "//host/x" },
      { route: 42 },
    ]) {
      expect(parseWaitingScope(input)).toBeNull();
    }
  });
});

/** A small reading of the Directus filter forms the scope uses, over a card. */
function passes(row: Record<string, any>, filter: any): boolean {
  return Object.entries(filter).every(([k, c]: [string, any]) => {
    if (k === "_and") return c.every((f: any) => passes(row, f));
    if (k === "_or") return c.some((f: any) => passes(row, f));
    const v = row[k];
    if (c._null !== undefined) return (v === null || v === undefined) === c._null;
    if (c._eq !== undefined) return String(v) === String(c._eq);
    if (c._in !== undefined) return c._in.includes(v);
    throw new Error(`unread filter ${k}`);
  });
}

describe("an area's filter and its test agree, null-entity cards included", () => {
  const types = ["create_task", "assign_vendor", "set_due_date", "schedule_meeting", "create_request", "log_violation", "update_request_status", "assign_request", "update_member_field", "add_comment", "send_email", "post_announcement", "notify_board"];
  const entities = [null, "request", "violation", "project", "task", "meeting", "member", "vendor", "channel"];
  const routes = ["/admin/requests", "/admin/projects", "/admin/meetings", "/admin/members", "/admin/vendors", "/admin/communications"];
  it.each(routes)("%s", (route) => {
    const scope = parseWaitingScope({ route })!;
    const base = { organization: "o", status: "pending" };
    for (const action_type of types) {
      for (const entity_type of entities) {
        const card = { ...base, action_type, entity_type };
        expect(passes(card, { organization: { _eq: "o" }, status: { _eq: "pending" }, ...waitingScopeFilter(scope) }), `${action_type}/${entity_type}`).toBe(
          inWaitingScope(card, scope),
        );
      }
    }
  });
  it("puts a card made from general chat on the page it belongs to", () => {
    const here = (route: string, action_type: string) => inWaitingScope({ action_type, entity_type: null }, parseWaitingScope({ route })!);
    expect(here("/admin/projects", "create_task")).toBe(true);
    expect(here("/admin/tasks", "create_task")).toBe(true);
    expect(here("/admin/meetings", "schedule_meeting")).toBe(true);
    expect(here("/admin/requests", "create_request")).toBe(true);
    expect(here("/admin/requests", "log_violation")).toBe(true);
    expect(here("/admin/members", "update_member_field")).toBe(true);
    expect(here("/admin/meetings", "create_task")).toBe(false);
  });
  it("keeps a card about a record on that record's area, whatever its action", () => {
    expect(inWaitingScope({ action_type: "create_task", entity_type: "request" }, parseWaitingScope({ route: "/admin/requests" })!)).toBe(true);
    expect(inWaitingScope({ action_type: "create_task", entity_type: "request" }, parseWaitingScope({ route: "/admin/projects" })!)).toBe(false);
  });
  it("has no cards for money, documents or settings", () => {
    for (const route of ["/admin/payments", "/admin/documents", "/admin/settings"]) expect(parseWaitingScope({ route })).toEqual({ kind: "none" });
  });
});

describe("a scope as a filter and as a test", () => {
  const cards = [
    { id: "1", action_type: "create_task", entity_type: "request", entity_id: "r1" },
    { id: "2", action_type: "create_task", entity_type: "project", entity_id: "p1" },
    { id: "3", action_type: "send_email", entity_type: null, entity_id: null },
  ];
  it("agrees with itself: what the filter counts is what the test keeps", () => {
    const entity = parseWaitingScope({ entityType: "request", entityId: "r1" })!;
    expect(waitingScopeFilter(entity)).toEqual({ entity_type: { _eq: "request" }, entity_id: { _eq: "r1" } });
    expect(cards.filter((c) => inWaitingScope(c, entity)).map((c) => c.id)).toEqual(["1"]);
    const comms = parseWaitingScope({ route: "/admin/communications" })!;
    expect(cards.filter((c) => inWaitingScope(c, comms)).map((c) => c.id)).toEqual(["3"]);
  });
  it("puts this page's cards first and keeps the order within each group", () => {
    const scope = parseWaitingScope({ route: "/admin/projects" })!;
    expect(waitingFirst(cards, scope).map((c) => c.id)).toEqual(["2", "1", "3"]);
    expect(waitingFirst(cards, { kind: "all" }).map((c) => c.id)).toEqual(["1", "2", "3"]);
  });
  it("knows which kinds reach people", () => {
    expect(["send_email", "post_announcement", "notify_board"].every(isOutboundType)).toBe(true);
    expect(isOutboundType("create_task")).toBe(false);
  });
});
