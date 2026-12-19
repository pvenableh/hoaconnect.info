/**
 * The staff request queue (docs/plan-ux-rollout.md W7.1): `Open · Mine ·
 * Waiting`, what waits longest past its SLA first, the row's swipe twins
 * (Assign opens the person sheet, Close is instant with Undo, both also in
 * the row's ⋯), Close written only after the Undo window, selection's verbs,
 * and the board with its drag-to-person strip at 1024 px and up only.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { mount } from "@vue/test-utils";
import { defineComponent, h, ref } from "vue";
import { inTab, initialsOf, initialsOfName, orderQueue, pastSla, queueAge, tabCounts } from "#core/shared/requests/queue";
import { closeTargetOf, planClose } from "#core/shared/requests/managed";
import { assigneesFrom } from "#core/server/utils/request-assignees";
import { EmptyStandIn } from "../helpers/stand-ins";

const toastCalls: { msg: string; opts: any }[] = [];
const success = vi.fn();
const error = vi.fn();
vi.mock("vue-sonner", () => ({
  toast: Object.assign((msg: string, opts: any) => toastCalls.push({ msg, opts }), {
    error: (...a: unknown[]) => error(...a),
    success: (...a: unknown[]) => success(...a),
    dismiss: vi.fn(),
  }),
}));
const fetchMock = vi.fn(async (..._a: unknown[]): Promise<any> => ({ commentId: "c1", announce: true }));
vi.stubGlobal("$fetch", fetchMock);
const announce = vi.fn();
vi.stubGlobal("useNotifyEvent", () => ({ announce }));

const { useRequestQueueActions } = await import("../../core/app/composables/useRequestQueueActions");

const NOW = new Date("2026-12-11T12:00:00Z");
const row = (id: string, o: Record<string, any> = {}) => ({ id, title: `R ${id}`, type: "maintenance", status: "open", metadata: { workflow_state: "open" }, ...o });

beforeEach(() => {
  vi.useFakeTimers();
  fetchMock.mockClear();
  success.mockClear();
  error.mockClear();
  announce.mockClear();
  toastCalls.length = 0;
});
afterEach(() => vi.useRealTimers());

describe("the queue's order and tabs", () => {
  it("puts what is past its SLA first, oldest first within each", () => {
    const rows = [
      row("new", { date_created: "2026-12-10T00:00:00Z" }),
      row("old", { date_created: "2026-11-01T00:00:00Z" }),
      row("due-past", { date_created: "2026-12-09T00:00:00Z", due_date: "2026-12-10" }),
      row("due-later", { date_created: "2026-11-20T00:00:00Z", due_date: "2026-12-20" }),
    ];
    expect(orderQueue(rows, NOW).map((r) => r.id)).toEqual(["old", "due-past", "due-later", "new"]);
    expect(pastSla(row("x", { due_date: "2026-12-11" }), NOW)).toBe(false);
    expect(pastSla(row("x", { status: "closed", date_created: "2025-01-01T00:00:00Z" }), NOW)).toBe(false);
    expect(queueAge(row("x", { date_created: "2026-12-08T12:00:00Z" }), NOW)).toBe("3 d");
  });

  it("counts Open, Mine and Waiting over what the filters leave", () => {
    const rows = [row("a", { assigned_to: { id: "me" } }), row("b", { status: "waiting" }), row("c", { assigned_to: "you" })];
    expect(tabCounts(rows, "me")).toEqual({ open: 3, mine: 1, waiting: 1 });
    expect(rows.filter((r) => inTab(r, "mine", null))).toEqual([]);
  });

  it("names the assignee by initials", () => {
    expect(initialsOf({ first_name: "Sam", last_name: "Lee" })).toBe("SL");
    expect(initialsOf("uuid")).toBe("");
    expect(initialsOfName("Ada  Min")).toBe("AM");
  });
});

describe("Close", () => {
  it("goes to the workflow's closed state from anywhere, or its terminal one", () => {
    expect(closeTargetOf(row("m"))).toBe("closed");
    expect(closeTargetOf({ type: "violation", metadata: { workflow_state: "notice_sent" } })).toBe("resolved");
    expect(closeTargetOf({ type: "arc", metadata: { workflow_state: "under_review" } })).toBe("completed");
    expect(closeTargetOf(row("m", { metadata: { workflow_state: "closed" } }))).toBeNull();
    const plan = planClose(row("m", { metadata: { workflow_state: "open", location: "3B" } }) as any, NOW);
    expect(plan).toMatchObject({ ok: true, label: "Closed", patch: { status: "closed", metadata: { workflow_state: "closed", location: "3B" } } });
  });

  it("writes nothing inside the Undo window, and nothing at all after Undo", async () => {
    const committed = vi.fn();
    const q = useRequestQueueActions({ orgId: "org", onCommitted: committed });
    const r = row("r1");
    q.close(r);
    expect(q.view([r, row("r2")]).map((x) => x.id)).toEqual(["r2"]);
    expect(fetchMock).not.toHaveBeenCalled();
    toastCalls.at(-1)!.opts.action.onClick();
    await vi.advanceTimersByTimeAsync(7000);
    expect(fetchMock).not.toHaveBeenCalled();
    expect(q.view([r]).map((x) => x.id)).toEqual(["r1"]);
    expect(committed).not.toHaveBeenCalled();
  });

  it("writes once the window passes, through the inquiries route", async () => {
    const committed = vi.fn();
    const q = useRequestQueueActions({ orgId: "org", onCommitted: committed });
    q.close(row("r1"));
    await vi.advanceTimersByTimeAsync(6000);
    expect(fetchMock).toHaveBeenCalledWith("/api/org/inquiries/r1/transition", { method: "POST", body: { orgId: "org", close: true } });
    expect(announce).toHaveBeenCalledWith("hoa_comments", "c1");
    expect(committed).toHaveBeenCalledTimes(1);
  });

  it("closes a selection at once, after the bar's confirm", async () => {
    const q = useRequestQueueActions({ orgId: "org" });
    expect(await q.closeMany([row("a"), row("b")])).toBe(2);
    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(success).toHaveBeenCalledWith("Closed 2 requests");
  });
});

describe("Assign", () => {
  it("writes each row to the person picked, or unassigns", async () => {
    const q = useRequestQueueActions({ orgId: "org" });
    await q.assign([row("a"), row("b")], { id: "u1", name: "Ada Min", role: "Admin" });
    expect(fetchMock).toHaveBeenNthCalledWith(1, "/api/org/inquiries/a/assign", { method: "POST", body: { orgId: "org", userId: "u1" } });
    expect(success).toHaveBeenCalledWith("Assigned to Ada Min", { description: "2 requests" });
    await q.assign([row("c")], null);
    expect(fetchMock).toHaveBeenLastCalledWith("/api/org/inquiries/c/assign", { method: "POST", body: { orgId: "org", userId: null } });
  });

  it("offers admins, managers and the seated board, once each", () => {
    const roles = { admin: "ra", manager: "rm" };
    const people = assigneesFrom(
      {
        as_staff: [
          { user: "u1", role: "ra", first_name: "Ada", last_name: "Min" },
          { user: "u2", role: "rm", first_name: "Max", last_name: "Pm" },
        ],
        as_board: [
          { hoa_member: { user: "u1", first_name: "Ada" }, term_start: "2026-01-01" },
          { hoa_member: { user: "u3", first_name: "Bo", last_name: "Ard" }, term_start: "2026-01-01" },
          { hoa_member: { user: "u4", first_name: "Ex" }, term_end: "2025-01-01" },
          { hoa_member: { user: "u5", first_name: "Fu" }, term_start: "2027-01-01" },
        ],
      },
      roles,
      NOW,
    );
    expect(people).toEqual([
      { id: "u1", name: "Ada Min", role: "Admin" },
      { id: "u3", name: "Bo Ard", role: "Board" },
      { id: "u2", name: "Max Pm", role: "Manager" },
    ]);
  });
});

describe("RequestList as the staff queue", () => {
  vi.stubGlobal("useAppSlideOver", () => ({ open: vi.fn() }));
  vi.stubGlobal("useMemberNames", () => ({ nameOf: (p: { first_name?: string }) => p.first_name ?? "" }));
  vi.stubGlobal("flipPayloadFrom", () => undefined);
  vi.stubGlobal("useMediaQuery", () => ref(true));

  const NuxtLink = defineComponent({ props: ["to"], setup: (p, { slots, attrs }) => () => h("a", { href: p.to, ...attrs }, slots.default?.()) });
  const AppSwipeRow = defineComponent({
    props: ["leading", "trailing", "label", "as", "disabled"],
    setup: (p, { slots, attrs }) => () =>
      h("li", { ...attrs, "data-leading": p.leading.map((a: any) => a.label).join(","), "data-trailing": p.trailing.map((a: any) => a.label).join(",") }, slots.default?.()),
  });
  const pass = (tag: string) => defineComponent({ setup: (_, { slots, attrs }) => () => h(tag, attrs, slots.default?.()) });
  const AppStatusDot = defineComponent({ props: ["tone", "label"], setup: (p) => () => h("span", { class: "dot" }, p.label) });

  it("hands each row its Assign and Close (Close only where it can close), with the assignee's initials", async () => {
    const RequestList = (await import("../../app/components/requests/RequestList.vue")).default;
    const swipe = (r: any) => ({
      leading: [{ label: "Assign", opensSheet: true, run: () => {} }],
      trailing: closeTargetOf(r) ? [{ label: "Close", run: () => {} }] : [],
    });
    const w = mount(RequestList, {
      props: {
        requests: [
          row("r1", { assigned_to: { id: "u1", first_name: "Sam", last_name: "Lee" }, submitted_by: { first_name: "Ann" }, date_created: "2026-12-01T00:00:00Z" }),
          row("r2", { status: "closed", metadata: { workflow_state: "closed" } }),
        ],
        basePath: "/demo/admin/requests",
        queue: true,
        swipe,
        selecting: true,
        selected: new Set(["r1"]),
      },
      global: { components: { NuxtLink, AppSwipeRow, AppSwipeList: pass("ul"), AppStatusDot, Icon: pass("i"), Checkbox: pass("input"), AppEmptyState: EmptyStandIn, WidgetRowSkeleton: pass("div") } },
    });
    const rows = w.findAll("li");
    expect(rows.map((r) => [r.attributes("data-leading"), r.attributes("data-trailing")])).toEqual([
      ["Assign", "Close"],
      ["Assign", ""],
    ]);
    expect(rows[0]!.text()).toContain("SL");
    expect(rows[0]!.text()).toContain("Ann");
    // On a phone in selection, a tap toggles instead of opening.
    await rows[0]!.get("a").trigger("click");
    expect(w.emitted("toggle")?.[0]?.[0]).toMatchObject({ id: "r1" });
    expect(rows[0]!.get("a").attributes("aria-pressed")).toBe("true");
  });
});

describe("the shared queue (RequestsRequestQueue)", () => {
  const src = readFileSync(join(__dirname, "../../app/components/requests/RequestQueue.vue"), "utf8");
  const page = readFileSync(join(__dirname, "../../app/pages/[slug]/admin/requests/index.vue"), "utf8");
  it("shows the board and its drag-to-person strip at 1024 px and up only, on admin/requests", () => {
    expect(src).toMatch(/const wide = useMediaQuery\("\(min-width: 1024px\)"\)/);
    expect(src).toMatch(/const showBoard = computed\(\(\) => props\.board && wide\.value && view\.value === "board"\)/);
    expect(src).toMatch(/<div v-if="board" class="hidden lg:block">\s+<AppTabLine\s+v-model="view"/);
    expect(src).toMatch(/<RequestsRequestBoard\s+v-if="showBoard/);
    expect(page).toMatch(/<RequestsRequestQueue[^>]*\bpanel\s+board\b/);
  });
  it("confirms a bulk Close with the count", () => {
    expect(src).toContain("title: `Close ${n === 1 ? \"1 request\" : `${n} requests`}?`");
  });
});
