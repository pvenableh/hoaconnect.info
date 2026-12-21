/**
 * A resident's requests (docs/plan-ux-rollout.md W1.3): one grouped inset list,
 * each row a link with the type's icon, the title, one meta line and the
 * state as a status dot whose tone follows the state, not the type.
 */
import { describe, it, expect, vi } from "vitest";
import { mount } from "@vue/test-utils";
import { defineComponent, h, ref } from "vue";
import { requestStateTone } from "#core/app/config/requestWorkflows";
import RequestList from "../../app/components/requests/RequestList.vue";

vi.stubGlobal("useAppSlideOver", () => ({ open: vi.fn() }));
vi.stubGlobal("useMemberNames", () => ({ nameOf: (p: { first_name?: string }) => p.first_name ?? "" }));
vi.stubGlobal("flipPayloadFrom", () => undefined);
vi.stubGlobal("useMediaQuery", () => ref(false));

const NuxtLink = defineComponent({ props: ["to"], setup: (p, { slots, attrs }) => () => h("a", { href: p.to, ...attrs }, slots.default?.()) });
const AppGroupedList = defineComponent({ props: ["as"], setup: (p, { slots, attrs }) => () => h(p.as ?? "div", { class: "grouped-list", ...attrs }, slots.default?.()) });
const AppStatusDot = defineComponent({ props: ["tone", "label"], setup: (p) => () => h("span", { class: "dot", "data-tone": p.tone }, p.label) });
const stub = defineComponent({ setup: (_, { slots }) => () => h("div", slots.default?.()) });

const mountIt = (requests: any[], loading = false) =>
  mount(RequestList, {
    props: { requests, basePath: "/demo/requests", loading },
    global: { components: { NuxtLink, AppGroupedList, AppStatusDot, Icon: stub, AppEmptyState: stub, WidgetRowSkeleton: stub } },
  });

describe("RequestList", () => {
  it("renders one grouped list of linked rows with the state as a dot", () => {
    const w = mountIt([
      { id: "r1", title: "Leaky faucet", type: "maintenance", priority: "urgent", metadata: { workflow_state: "resolved" }, date_created: "2026-12-01T10:00:00Z", assigned_to: { first_name: "Sam" } },
      { id: "r2", title: "Fence colour", type: "arc", metadata: { workflow_state: "submitted" }, date_created: "2026-12-02T10:00:00Z" },
    ]);
    const list = w.get("[data-testid=request-list]");
    const rows = list.findAll("li > a");
    expect(rows.map((r) => r.attributes("href"))).toEqual(["/demo/requests/r1", "/demo/requests/r2"]);
    expect(rows[0]!.text()).toContain("Urgent · Maintenance / Service · Sam");
    expect(rows[0]!.get(".dot").attributes("data-tone")).toBe("good");
    expect(rows[0]!.get(".dot").text()).toBe("Resolved");
    expect(rows[1]!.get(".dot").attributes("data-tone")).toBe("info");
  });
  it("brings its own card for the empty state, no list", () => {
    const w = mountIt([]);
    expect(w.find("ul").exists()).toBe(false);
    expect(w.find(".ios-card").exists()).toBe(true);
  });
});

describe("requestStateTone", () => {
  it("reads the lifecycle status", () => {
    expect(requestStateTone("maintenance", "open")).toBe("info");
    expect(requestStateTone("maintenance", "closed")).toBe("neutral");
    expect(requestStateTone("maintenance", "resolved")).toBe("good");
    expect(requestStateTone("arc", "approved")).toBe("good");
    expect(requestStateTone("arc", "denied")).toBe("bad");
  });
});
