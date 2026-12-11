/**
 * 44px finger targets on shell controls that are drawn smaller. The "+" is
 * only there for people who can create, so it is checked here.
 */
import { describe, it, expect, vi } from "vitest";
import { mount } from "@vue/test-utils";
import { readFileSync } from "node:fs";
import { computed, ref } from "vue";
import CreateMenu from "../../app/components/App/CreateMenu.vue";
import AppearanceSettings from "../../app/components/App/AppearanceSettings.vue";

const setTintSwatch = vi.fn();
vi.stubGlobal("computed", computed);
vi.stubGlobal("ref", ref);
vi.stubGlobal("useCreateVerbs", () => ({
  verbs: ref([{ id: "request", label: "Request", icon: "lucide:wrench" }]),
  run: vi.fn(),
}));
vi.stubGlobal("useAppearance", () => ({
  mode: ref("light"),
  isDark: ref(false),
  setMode: vi.fn(),
  tintOn: ref(true),
  tintSwatch: ref("community"),
  communityColor: ref("#2563eb"),
  setTintOn: vi.fn(),
  setTintSwatch,
}));
vi.stubGlobal("useSolidSurfaces", () => ({ solidSurfaces: ref(false), setSolidSurfaces: vi.fn() }));

describe("shell hit areas", () => {
  it('the "+" trigger is a header pill, which reaches the target minimum', () => {
    const wrapper = mount(CreateMenu, { global: { stubs: { Icon: true, AppDropdownMenuContent: true } } });
    expect(wrapper.get("[data-create-menu]").classes()).toContain("header-pill");
    const css = readFileSync("core/app/assets/css/theme.css", "utf8");
    expect(css).toMatch(/\.header-pill::after\s*\{[^}]*var\(--target-min, 44px\)/);
  });

  it("each tint swatch carries a hit area that picks it", async () => {
    const wrapper = mount(AppearanceSettings, {
      global: { stubs: { Icon: true, AppSegmentedControl: true, AppSwitch: true } },
    });
    const radios = wrapper.findAll('[role="radio"]');
    expect(radios.length).toBeGreaterThan(1);
    for (const r of radios) expect(r.find(".appearance__swatch-hit").exists()).toBe(true);
    await radios[1]!.get(".appearance__swatch-hit").trigger("click");
    expect(setTintSwatch).toHaveBeenCalledOnce();
  });

  it("each rail chip's link reaches the target minimum, and magnification only scales the chip", () => {
    const src = readFileSync("app/components/App/Rail.vue", "utf8");
    const item = src.match(/\.app-rail__item\s*\{[^}]*\}/)?.[0] ?? "";
    expect(item).toMatch(/min-width:\s*var\(--target-min/);
    expect(item).toMatch(/min-height:\s*var\(--target-min/);
    // Off for a finger and under reduced motion; the link only slides (translate).
    expect(src).toMatch(/any-pointer: fine\) and \(prefers-reduced-motion: no-preference\)/);
    const linkStyle = src.slice(src.indexOf("const linkStyle"), src.indexOf("const chipStyle"));
    expect(linkStyle).toMatch(/translateX/);
    expect(linkStyle).not.toMatch(/scale\(/);
  });
});
