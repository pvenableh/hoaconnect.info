/**
 * A record on a phone (docs/plan-ux-rollout.md W5.4, 2.9 "Records"): the one
 * verb pinned in a bar with the record's ⋯, the same verb in the header at the
 * desk, and Call · Text · Email for a person.
 */
import { describe, it, expect, vi, afterEach } from "vitest";
import { flushPromises, mount } from "@vue/test-utils";
import { computed, defineComponent, getCurrentInstance, h, onBeforeUnmount, onMounted, ref, useTemplateRef, watch } from "vue";
import RealButton from "~/components/App/Button.vue";
import { contactLinks, dialable } from "~/components/App/contact-actions";

vi.stubGlobal("onMounted", onMounted);
vi.stubGlobal("getCurrentInstance", getCurrentInstance);
vi.stubGlobal("useTemplateRef", useTemplateRef);
vi.stubGlobal("computed", computed);
vi.stubGlobal("ref", ref);
vi.stubGlobal("watch", watch);
vi.stubGlobal("onBeforeUnmount", onBeforeUnmount);
vi.stubGlobal("useAppSlideOverStack", () => ({ depth: { value: 0 } }));
vi.stubGlobal("useSlideOverFullscreenPanels", () => ({ value: {} }));

const AppButton = defineComponent({
  inheritAttrs: false,
  props: ["as"],
  setup: (p, { slots, attrs }) => () => h(p.as ?? "button", { type: p.as ? undefined : "button", ...attrs }, slots.default?.()),
});
const AppHeaderMore = defineComponent({
  props: { items: Array },
  setup: (props) => () => h("div", { "data-testid": "more" }, (props.items as { label: string }[]).map((i) => i.label).join(",")),
});
const AppPageHeader = defineComponent({
  props: ["title", "backTo"],
  setup: (p, { slots }) => () => h("header", { "data-back": p.backTo }, [h("h1", p.title), slots.actions?.()]),
});
const Icon = defineComponent({ setup: () => () => h("i") });

const wrappers: ReturnType<typeof mount>[] = [];
afterEach(() => {
  while (wrappers.length) wrappers.pop()!.unmount();
});

async function shell(props: Record<string, unknown>, real: Record<string, unknown> = {}) {
  const Shell = (await import("~/components/App/SlideOverShell.vue")).default;
  const RecordVerbBar = (await import("~/components/App/RecordVerbBar.vue")).default;
  const w = mount(Shell as any, {
    props: { title: "Dues — December", ...props },
    slots: { default: "<p>fields</p>" },
    global: { components: { AppButton, AppHeaderMore, AppPageHeader, AppRecordVerbBar: RecordVerbBar, Icon, ...real } as any },
  });
  wrappers.push(w);
  await flushPromises();
  return w;
}

describe("the record's verb", () => {
  it("on a page: pinned in the phone bar with the ⋯, and in the header for the desk", async () => {
    const onSelect = vi.fn();
    const w = await shell({
      page: "/demo/admin/payments",
      verb: { label: "Mark Paid", onSelect },
      more: [{ label: "Edit Charge", onSelect: () => {} }],
    });
    const bar = w.get("[data-testid=record-verb-bar]");
    expect(bar.text()).toContain("Mark Paid");
    expect(bar.get("[data-testid=more]").text()).toBe("Edit Charge");
    await bar.get("[data-testid=record-verb]").trigger("click");
    expect(onSelect).toHaveBeenCalledTimes(1);
    // The desk copy sits in the header (hidden below 768 px by CSS).
    expect(w.get("header .app-slide-over-shell__desk-verbs").text()).toContain("Mark Paid");
  });

  it("busy or disabled: the verb cannot be pressed", async () => {
    const w = await shell({ page: "/x", verb: { label: "Mark Paid", onSelect: () => {}, busy: true } }, { AppButton: RealButton });
    const btn = w.get("[data-testid=record-verb-bar] [data-testid=record-verb]");
    expect(btn.text()).toBe("Saving…");
    expect(btn.attributes("aria-disabled")).toBe("true");
    expect(btn.attributes("aria-busy")).toBe("true");
  });

  it("no verb and no ⋯: no bar", async () => {
    const w = await shell({ page: "/x" });
    expect(w.find("[data-testid=record-verb-bar]").exists()).toBe(false);
  });

  it("in a slide-over the verb leads the header's actions, and there is no pinned bar", async () => {
    const w = await shell({ verb: { label: "Mark Paid", onSelect: () => {} } });
    expect(w.get(".app-slide-over-shell__actions").text()).toContain("Mark Paid");
    expect(w.find("[data-testid=record-verb-bar]").exists()).toBe(false);
  });

  it("the header's actions reach the page header even when they arrive after the data", async () => {
    const w = await shell({ page: "/x" });
    expect(w.find("header").exists()).toBe(true);
    await w.setProps({ verb: { label: "Reply", onSelect: () => {} } });
    expect(w.get("header").text()).toContain("Reply");
  });
});

describe("AppContactActions", () => {
  it.each([
    ["(305) 555-0100", "3055550100"],
    ["+1 305 555 0100", "+13055550100"],
    ["  ", ""],
    [null, ""],
  ])("dialable(%s)", (input, out) => {
    expect(dialable(input)).toBe(out);
  });

  it("Call and Text from a phone, Email from an address, each named for the person", () => {
    expect(contactLinks({ name: "Dana Whitfield", phone: "305-555-0100", email: "dana@example.test" })).toEqual([
      expect.objectContaining({ label: "Call", href: "tel:3055550100", aria: "Call Dana Whitfield" }),
      expect.objectContaining({ label: "Text", href: "sms:3055550100", aria: "Text Dana Whitfield" }),
      expect.objectContaining({ label: "Email", href: "mailto:dana@example.test", aria: "Email Dana Whitfield" }),
    ]);
  });

  it("a verb with nothing to reach is left out, and with none nothing renders", async () => {
    expect(contactLinks({ email: "dana@example.test" }).map((l) => l.label)).toEqual(["Email"]);
    expect(contactLinks({ phone: "n/a", email: "nope" })).toEqual([]);
    const ContactActions = (await import("~/components/App/ContactActions.vue")).default;
    const w = mount(ContactActions as any, { props: { phone: "" }, global: { components: { AppButton, Icon } } });
    wrappers.push(w);
    expect(w.find("[data-testid=contact-actions]").exists()).toBe(false);
    await w.setProps({ name: "Dana", phone: "3055550100" });
    expect(w.findAll("a").map((a) => a.attributes("href"))).toEqual(["tel:3055550100", "sms:3055550100"]);
  });
});
