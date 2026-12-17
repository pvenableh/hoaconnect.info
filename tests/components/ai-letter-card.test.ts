/**
 * The letter card: laid out as a letter, with Copy; no Send and no mail-app
 * button; the body drawn as text; a refused clipboard said out loud.
 */
import { afterEach, describe, expect, it, vi } from "vitest";
import { mount, flushPromises } from "@vue/test-utils";
import { defineComponent, h, onBeforeUnmount } from "vue";
import LetterCard from "../../app/components/ai/LetterCard.vue";

const Icon = defineComponent({ props: ["name"], setup: () => () => h("i") });
const AppButton = defineComponent({ props: ["disabled"], emits: ["click"], setup: (p, { slots, emit }) => () => h("button", { disabled: p.disabled, onClick: () => emit("click") }, slots.default?.()) });
const mountIt = (action: any) => mount(LetterCard, { props: { action }, global: { stubs: { Icon, AppButton } } });

const email = {
  action_type: "send_email",
  payload: { subject: "Pool opens", body_html: '<p>Hello <b>all</b>.</p><script>alert(1)</script><img src=x onerror="alert(2)">', audience: "owners" },
  preview: null,
};

vi.stubGlobal("onBeforeUnmount", onBeforeUnmount);
const realNavigator = globalThis.navigator;
// Not unstubAllGlobals: the suite's setup stubs the Vue auto-imports the same way.
afterEach(() => vi.stubGlobal("navigator", realNavigator));

describe("LetterCard", () => {
  it("reads as a letter: to, subject, body, and says approving only makes a draft", () => {
    const w = mountIt(email);
    expect(w.get("[data-letter-to]").text()).toBe("Owners");
    expect(w.get("[data-letter-subject]").text()).toBe("Pool opens");
    expect(w.get("[data-letter-body]").text()).toBe("Hello all.");
    expect(w.get("[data-letter-draft-note]").text()).toMatch(/only saves this as a draft email/);
  });

  it("draws the body as text: no script, image or handler reaches the page", () => {
    const html = mountIt(email).html();
    expect(html).not.toMatch(/<script|<img|onerror|<b>/i);
  });

  it("offers Copy and nothing that sends", () => {
    const w = mountIt(email);
    const labels = w.findAll("button").map((b) => b.text());
    expect(labels).toEqual(["Copy"]);
    expect(w.text()).not.toMatch(/Send\b|mail app/i);
  });

  it("copies plain text and says so", async () => {
    const writeText = vi.fn(async () => {});
    vi.stubGlobal("navigator", { clipboard: { writeText } });
    const w = mountIt(email);
    await w.get("button").trigger("click");
    await flushPromises();
    expect(writeText).toHaveBeenCalledWith("Subject: Pool opens\n\nHello all.");
    expect(w.get("[data-letter-copy-status]").text()).toBe("Copied as plain text.");
  });

  it("says so if the clipboard is refused, or missing", async () => {
    vi.stubGlobal("navigator", { clipboard: { writeText: vi.fn(async () => { throw new Error("denied"); }) } });
    const w = mountIt(email);
    await w.get("button").trigger("click");
    await flushPromises();
    expect(w.get("[data-letter-copy-status]").text()).toMatch(/wouldn't copy it/);
    vi.stubGlobal("navigator", {});
    const w2 = mountIt(email);
    await w2.get("button").trigger("click");
    await flushPromises();
    expect(w2.get("[data-letter-copy-status]").text()).toMatch(/wouldn't copy it/);
  });

  it("renders nothing for an action that is not outbound", () => {
    expect(mountIt({ action_type: "create_task", payload: { title: "x" } }).find("[data-letter-card]").exists()).toBe(false);
  });
});
