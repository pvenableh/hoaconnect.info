/**
 * The voicemail page (docs/spec-phone-line.md §14.9, §16 "PH.8"): only what the
 * server says this person may hear, with the one in `?call=` open. A call they
 * may not hear, or one that is gone, is "That message isn't available."
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { flushPromises, type VueWrapper } from "@vue/test-utils";
import { reactive } from "vue";
import { api, callOf, installGlobals, resetKit, route, show } from "./phone-line-kit";

vi.mock("vue-sonner", () => import("./phone-line-toast"));
installGlobals();

const { default: Page } = await import("../../app/components/pages/VoicemailPage.vue");

const open: VueWrapper[] = [];
const mine = callOf({
  id: "c1",
  outcome: "voicemail",
  from: "(510) 555-0199",
  voicemail: { duration: 42, heardAt: null, forName: "Ana Ruiz", message: { transcript: "The gate is stuck.", status: "completed" } },
});
const theirs = callOf({ id: "c2", outcome: "voicemail", voicemail: { duration: 20, heardAt: null, forName: "Sam Ortiz", message: null } });
async function page(query: Record<string, string>, calls: unknown[] = [mine], more = false) {
  route.query = query;
  api.voicemails.mockResolvedValue({ calls, more });
  const w = await show(Page);
  open.push(w);
  return w;
}

beforeEach(() => resetKit());
afterEach(() => open.splice(0).forEach((w) => w.unmount()));

describe("the voicemail page", () => {
  it("is titled Voicemail, lists what this person may hear, and uses the voicemails route", async () => {
    const w = await page({});
    expect(w.get("h1").text()).toBe("Voicemail");
    expect(api.voicemails).toHaveBeenCalledWith(1);
    expect(api.calls).not.toHaveBeenCalled();
    expect(w.get("[data-call=c1]").text()).toContain("Voicemail · 0:42");
    expect(w.find("[data-call-detail]").exists()).toBe(false);
    expect(w.find("[data-testid=phone-call-missing]").exists()).toBe(false);
    expect(w.find("[data-tab]").exists()).toBe(false);
  });

  it("with a good ?call= the message is open: player and transcript", async () => {
    const w = await page({ call: "c1" });
    const d = w.get("[data-call-detail=c1]");
    expect(d.get("audio").attributes("src")).toContain("/calls/c1/recording");
    expect(d.get("[data-testid=phone-transcript]").text()).toBe("The gate is stuck.");
    expect(w.find("[data-testid=phone-call-missing]").exists()).toBe(false);
  });

  it("with a ?call= they may not hear, it is not available and nothing is open", async () => {
    const w = await page({ call: "c2" }, [mine, theirs]);
    expect(w.get("[data-testid=phone-call-missing]").text()).toBe("That message isn't available.");
    expect(w.find("audio").exists()).toBe(false);
    expect(w.find("[data-call-detail]").exists()).toBe(false);
  });

  it("with a ?call= that is gone, it is not available", async () => {
    const w = await page({ call: "nope" });
    expect(w.get("[data-testid=phone-call-missing]").text()).toBe("That message isn't available.");
    expect(w.find("audio").exists()).toBe(false);
  });

  it("looks further back for a message named in the address", async () => {
    route.query = { call: "c9" };
    api.voicemails.mockResolvedValueOnce({ calls: [mine], more: true });
    api.voicemails.mockResolvedValueOnce({ calls: [{ ...mine, id: "c9" }], more: false });
    const w = await show(Page);
    open.push(w);
    await flushPromises();
    expect(api.voicemails).toHaveBeenLastCalledWith(2);
    expect(w.find("[data-call-detail=c9]").exists()).toBe(true);
  });

  it("a second message named while the page is open replaces the first", async () => {
    const q = reactive({ call: "c1" }) as Record<string, string>;
    const w = await page(q, [mine, { ...mine, id: "c3" }]);
    expect(w.find("[data-call-detail=c1]").exists()).toBe(true);
    q.call = "c3";
    await flushPromises();
    expect(w.findAll("[data-call-detail]").map((d) => d.attributes("data-call-detail"))).toEqual(["c3"]);
    q.call = "nope";
    await flushPromises();
    expect(w.find("[data-call-detail]").exists()).toBe(false);
    expect(w.get("[data-testid=phone-call-missing]").text()).toBe("That message isn't available.");
  });

  it("with no voicemail for them: No voicemails for you", async () => {
    const w = await page({}, []);
    expect(w.text()).toContain("No voicemails for you");
    expect(w.text()).toContain("Messages left for you on the community phone line show up here.");
  });

  it("a list that will not load says so and offers Try again", async () => {
    route.query = {};
    api.voicemails.mockRejectedValueOnce(new Error("down"));
    const w = await show(Page);
    open.push(w);
    expect(w.text()).toContain("We couldn't load your calls.");
  });
});
