/**
 * The sign sheet (docs/spec-meeting-papers.md, "Signing the minutes"): the statement the signer makes,
 * a name field that is never filled in for them, and a signature only with a real typed name.
 */
import { describe, it, expect, vi } from "vitest";
import { mount } from "@vue/test-utils";
import { defineComponent, h, nextTick } from "vue";
import SignSheet from "../../app/components/MeetingPaper/SignSheet.vue";
import MeetingPaperView from "../../app/components/MeetingPaperView.vue";

vi.mock("vue-sonner", () => ({ toast: { error: vi.fn() } }));
vi.stubGlobal("computed", (await import("vue")).computed);
vi.stubGlobal("ref", (await import("vue")).ref);
vi.stubGlobal("watch", (await import("vue")).watch);

const AppBottomSheet = defineComponent({ props: ["open", "title"], setup: (p, { slots }) => () => h("section", [h("h2", p.title), slots.default?.()]) });
const AppButton = defineComponent({ inheritAttrs: false, setup: (_, { slots, attrs }) => () => h("button", attrs, slots.default?.()) });
const sheet = () => mount(SignSheet, { props: { open: true, saving: false, root: () => {} } as never, global: { components: { AppBottomSheet, AppButton } } });

describe("the sign sheet", () => {
  it("says what is being signed, and does not fill in the name", () => {
    const w = sheet();
    expect(w.get("[data-testid=minutes-sign-statement]").text()).toBe("You are signing that these minutes are the true record of the meeting.");
    expect((w.get("[data-testid=minutes-sign-name]").element as HTMLInputElement).value).toBe("");
    expect(w.get("[data-testid=minutes-sign-name]").attributes("autocomplete")).toBe("off");
    expect(w.text()).not.toMatch(/bylaw|state law|legally/i);
  });

  it("signs with the typed name, cleaned, and not with nothing", async () => {
    const w = sheet();
    await w.get("form").trigger("submit");
    expect(w.emitted("confirm")).toBeUndefined();
    await w.get("[data-testid=minutes-sign-name]").setValue("  Jane   Smith ");
    await w.get("form").trigger("submit");
    expect(w.emitted("confirm")).toEqual([["Jane Smith"]]);
  });

  it("empties the name each time it opens", async () => {
    const w = sheet();
    await w.get("[data-testid=minutes-sign-name]").setValue("Jane Smith");
    await w.setProps({ open: false });
    await w.setProps({ open: true });
    await nextTick();
    expect((w.get("[data-testid=minutes-sign-name]").element as HTMLInputElement).value).toBe("");
  });
});

describe("the member's minutes", () => {
  const blocks = [{ type: "paragraph", id: "p", text: "We met." }] as never;
  it("shows the signed line on approved minutes, and nothing on unsigned or unapproved ones", () => {
    const base = { kind: "minutes", blocks, status: "approved", approvedAt: "2027-01-14" } as never;
    expect(mount(MeetingPaperView, { props: { ...(base as object), signedLine: "Signed by Jane Smith, Secretary, January 14, 2027" } as never }).get("[data-testid=paper-signature]").text()).toBe("Signed by Jane Smith, Secretary, January 14, 2027");
    expect(mount(MeetingPaperView, { props: base }).find("[data-testid=paper-signature]").exists()).toBe(false);
    expect(mount(MeetingPaperView, { props: { ...(base as object), status: "posted", signedLine: "Signed by X" } as never }).find("[data-testid=paper-signature]").exists()).toBe(false);
  });
});
