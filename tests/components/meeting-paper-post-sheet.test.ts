/**
 * The Post confirm of an agenda or minutes (docs/spec-meeting-papers.md): nothing is
 * posted before the count is in (a post made while counting told nobody, and the same
 * version cannot be posted again), and the paper's own CSS names variables the theme has.
 */
import { readFileSync, readdirSync } from "node:fs";
import { describe, it, expect } from "vitest";
import { mount } from "@vue/test-utils";
import { defineComponent, h } from "vue";
import PostSheet from "../../app/components/MeetingPaper/PostSheet.vue";

const AppBottomSheet = defineComponent({ props: ["open", "title"], setup: (p, { slots }) => () => h("section", [h("h2", p.title), slots.default?.()]) });
const AppButton = defineComponent({ inheritAttrs: false, setup: (_, { slots, attrs }) => () => h("button", attrs, slots.default?.()) });
const plan = { recipients: 4, audience: "owners", demo: false, emailBlocked: null, alreadyTold: 0, notified: 5 };
const sheet = (props: Record<string, unknown>) =>
  mount(PostSheet, { props: { open: true, revising: false, word: "agenda", saving: false, root: () => {}, send: true, ...props } as never, global: { components: { AppBottomSheet, AppButton } } });

describe("the Post confirm", () => {
  it("cannot be confirmed while the count is being read, by the button or by Enter", async () => {
    const w = sheet({ notice: null });
    expect(w.get("[data-testid=paper-post-confirm]").attributes("disabled")).toBeDefined();
    await w.get("form").trigger("submit");
    expect(w.emitted("confirm")).toBeUndefined();
  });

  it("names the count, then posts", async () => {
    const w = sheet({ notice: plan });
    expect(w.get("h2").text()).toBe("Post the agenda and email 4 owners?");
    expect(w.get("[data-testid=paper-post-confirm]").attributes("disabled")).toBeUndefined();
    await w.get("form").trigger("submit");
    expect(w.emitted("confirm")).toHaveLength(1);
  });

  it("can still post when nobody could be counted", async () => {
    const w = sheet({ notice: { ...plan, recipients: 0, notified: 0, emailBlocked: "unavailable" } });
    expect(w.get("h2").text()).toBe("Post the agenda?");
    await w.get("form").trigger("submit");
    expect(w.emitted("confirm")).toHaveLength(1);
  });
});

describe("the paper components' theme variables", () => {
  it("all exist in the theme (an unknown one drew black borders and no tint)", () => {
    const css = readdirSync("core/app/assets/css").filter((f) => f.endsWith(".css")).map((f) => readFileSync(`core/app/assets/css/${f}`, "utf8")).join("\n");
    const files = ["app/components/MeetingPaperView.vue", "app/components/MeetingPaperItems.vue", ...readdirSync("app/components/MeetingPaper").map((f) => `app/components/MeetingPaper/${f}`)];
    const used = new Set(files.flatMap((f) => readFileSync(f, "utf8").match(/--theme-[a-z-]+/g) ?? []));
    expect(used.size).toBeGreaterThan(0);
    expect([...used].filter((v) => !css.includes(`${v}:`))).toEqual([]);
  });
});
