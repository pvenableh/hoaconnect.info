/**
 * What a person reads when a save is refused or the connection drops
 * (core/shared/failure-reason.ts). Settings > General showed
 * `[POST] "/api/directus/items": 422` in its toast, and the charge form showed
 * the same line under its button. Each case fails on the code before.
 */
import { beforeEach, describe, expect, it, vi } from "vitest";
import { flushPromises } from "@vue/test-utils";
import { nextTick, onMounted, ref } from "vue";
import { openScreen } from "../helpers/saving-page";
import { droppedRequest, refusedRequest } from "../helpers/request-errors";

const toast = vi.hoisted(() => Object.assign(vi.fn(), { success: vi.fn(), error: vi.fn(), warning: vi.fn(), info: vi.fn() }));
vi.mock("vue-sonner", () => ({ toast }));

const route = vi.fn();
const update = vi.fn();
vi.stubGlobal("useLockNotice", () => ({ value: "" }));
vi.stubGlobal("$fetch", route);
vi.stubGlobal("onMounted", onMounted);
vi.stubGlobal("useRoute", () => ({ params: { slug: "acme" }, query: {}, path: "/acme" }));
vi.stubGlobal("useOrgNavigation", () => ({ buildOrgPath: (p: string) => p, navigateToOrg: vi.fn() }));
vi.stubGlobal("usePhoneLayout", () => ref(false));
vi.stubGlobal("useUnsavedWork", () => ({ guardUnsaved: () => {} }));
vi.stubGlobal("useRuntimeConfig", () => ({ public: { mainDomain: "app.test" } }));
vi.stubGlobal("useDirectusItems", () => ({ update }));
vi.stubGlobal("useConfirm", () => ({ confirm: async () => true, alert: async () => {} }));

beforeEach(() => {
  vi.clearAllMocks();
  route.mockResolvedValue({ units: [] });
  vi.spyOn(console, "error").mockImplementation(() => {});
});

describe("Settings > General", () => {
  const ITEMS = "/api/directus/items";
  const saveSwitch = async (error: unknown) => {
    const { default: Form } = await import("../../app/components/Settings/OrganizationInfoForm.vue");
    update.mockRejectedValueOnce(error);
    const { w, state } = await openScreen(Form, { organization: { id: "org1", name: "Acme", show_board: false } });
    await state.saveSwitch("show_board", true);
    w.unmount();
    expect(toast.error).toHaveBeenCalledTimes(1);
    return toast.error.mock.calls[0]![0];
  };

  it("says why the server refused", async () => {
    expect(await saveSwitch(refusedRequest(ITEMS, 422, "That name is taken."))).toBe("That name is taken.");
  });
  it("says it did not save when the connection drops", async () => {
    expect(await saveSwitch(droppedRequest(ITEMS))).toBe("Failed to save changes");
  });
  it("does not show what broke inside the server", async () => {
    expect(await saveSwitch(refusedRequest(ITEMS, 500, "relation hoa_organizations does not exist"))).toBe("Failed to save changes");
  });
});

describe("Charges for several homes", () => {
  const review = async (error: unknown) => {
    const { default: Form } = await import("../../app/components/Payment/ChargeForm.vue");
    const { w, state } = await openScreen(Form, { orgId: "org1", members: [], canOne: true, canSeveral: true });
    state.who = "several";
    await flushPromises();
    Object.assign(state.form, { title: "Roof", amount: 50 });
    await nextTick();
    route.mockRejectedValueOnce(error);
    await state.review();
    const said = state.previewError;
    w.unmount();
    return said;
  };

  it("shows the server's reason", async () => {
    expect(await review(refusedRequest("/api/org/money/charges/bulk", 409, "Pick a fund first."))).toBe("Pick a fund first.");
  });
  it("shows its own sentence when the connection drops", async () => {
    expect(await review(droppedRequest("/api/org/money/charges/bulk"))).toBe("Could not work out the charges.");
  });
});

describe("What a refused space or page request says", () => {
  it("reads the sentence, not the stock status line, and keeps the reason", async () => {
    const { spaceErrorOf } = await import("../../core/app/composables/useSpaces");
    const { pageErrorOf } = await import("../../core/app/composables/usePages");
    const refused = refusedRequest("/api/org/spaces", 409, "P-1 is already a space.", { reason: "duplicate", labels: ["P-1"] });
    expect(spaceErrorOf(refused, "x")).toEqual({ message: "P-1 is already a space.", reason: "duplicate", labels: ["P-1"] });
    expect(pageErrorOf(refused, "x").message).toBe("P-1 is already a space.");
    expect(pageErrorOf(droppedRequest(), "The page could not be saved.").message).toBe("The page could not be saved.");
  });
});
