/**
 * A resident's request (docs/plan-ux-rollout.md W1.4): the description's photos
 * become buttons that open the photo sheet, and the sheet steps through them
 * by button and by arrow key.
 */
import { describe, it, expect } from "vitest";
import { mount } from "@vue/test-utils";
import { defineComponent, h } from "vue";
import { photosInHtml } from "#core/shared/html-photos";
import AppPhotoSheet from "../../app/components/App/PhotoSheet.vue";

describe("photosInHtml", () => {
  it("lists the photos and marks each <img> as the button that opens it", () => {
    const { html, photos } = photosInHtml(`<p>Leak</p><img src="/a.jpg" alt="Ceiling"><p>and</p><img class="tiptap-image" src='/b.jpg' tabindex="-1" />`);
    expect(photos).toEqual([{ src: "/a.jpg", alt: "Ceiling" }, { src: "/b.jpg", alt: "" }]);
    expect(html).toContain(`<img src="/a.jpg" alt="Ceiling" data-photo-index="0" tabindex="0" role="button" aria-label="Open photo 1: Ceiling">`);
    expect(html).toContain(`data-photo-index="1" tabindex="0" role="button" aria-label="Open photo 2"`);
    expect(html).not.toContain(`tabindex="-1"`);
  });
  it("leaves text without photos alone", () => {
    expect(photosInHtml("<p>No photos</p>")).toEqual({ html: "<p>No photos</p>", photos: [] });
    expect(photosInHtml(null)).toEqual({ html: "", photos: [] });
  });
});

describe("AppPhotoSheet", () => {
  const AppBottomSheet = defineComponent({
    props: ["open", "title", "description"],
    setup: (p, { slots }) => () => (p.open ? h("div", { class: "sheet", "data-description": p.description }, [slots.default?.(), slots.footer?.()]) : null),
  });
  const AppButton = defineComponent({ setup: (_, { slots, attrs }) => () => h("button", attrs, slots.default?.()) });
  const Icon = defineComponent({ setup: () => () => h("i") });

  it("shows one photo and steps with the buttons and the arrow keys", async () => {
    const w = mount(AppPhotoSheet, {
      props: { open: true, index: 0, photos: [{ src: "/a.jpg" }, { src: "/b.jpg" }, { src: "/c.jpg" }], "onUpdate:index": (i: number) => w.setProps({ index: i }) },
      global: { components: { AppBottomSheet, AppButton, Icon } },
    });
    expect(w.get("img").attributes("src")).toBe("/a.jpg");
    expect(w.get(".sheet").attributes("data-description")).toBe("Photo 1 of 3");
    await w.get("[aria-label='Previous photo']").trigger("click");
    expect(w.get("img").attributes("src")).toBe("/c.jpg");
    await w.get("[data-testid=photo-sheet]").trigger("keydown", { key: "ArrowRight" });
    expect(w.get("img").attributes("src")).toBe("/a.jpg");
  });
});
