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
    expect(parseWaitingScope({ route: "/admin/requests/123" })).toMatchObject({ kind: "area", entityTypes: ["request"] });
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
