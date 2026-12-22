/** Changing setup offers B and C only while QUICKBOOKS_PUSH=1 (docs/plan-fund-ledger.md §3.4, F.1). */
import { describe, it, expect, vi, beforeEach } from "vitest";
import { mount } from "@vue/test-utils";
import { defineComponent, h, ref, watch } from "vue";

vi.mock("vue-sonner", () => ({ toast: Object.assign(vi.fn(), { success: vi.fn(), error: vi.fn() }) }));
vi.stubGlobal("watch", watch);
vi.stubGlobal("ref", ref);
vi.stubGlobal("failureReason", (_e: unknown, fallback: string) => fallback);
vi.stubGlobal("$fetch", vi.fn(async () => ({})));
const qbFlag = { on: false };
vi.stubGlobal("useQuickbooksPush", () => qbFlag.on);

const ChangeSetup = (await import("../../app/components/WaysToPay/ChangeSetup.vue")).default;
const Pass = defineComponent({ setup: (_, { slots }) => () => h("div", slots.default?.()) });
const global = { components: { AppBottomSheet: Pass, AppButton: Pass } };
const mountIt = () => mount(ChangeSetup, { props: { open: true, orgId: "o", current: "hoa_connect", next: null }, global });
const values = (w: ReturnType<typeof mountIt>) => w.findAll('input[name="setup"]').map((i) => (i.element as HTMLInputElement).value);

beforeEach(() => (qbFlag.on = false));

describe("ChangeSetup", () => {
  it("flag off: only Another system", () => {
    expect(values(mountIt())).toEqual(["other_system"]);
  });
  it("flag on: the QuickBooks setups too", () => {
    qbFlag.on = true;
    expect(values(mountIt())).toEqual(["quickbooks_app_bills", "quickbooks_bookkeeper_bills", "other_system"]);
  });
});
