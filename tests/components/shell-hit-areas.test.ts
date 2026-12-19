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
import { SegmentedStandIn } from "../helpers/stand-ins";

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
  adapt: ref(true),
  setAdapt: vi.fn(),
  setTintSwatch,
}));
vi.stubGlobal("useGlass", () => ({ glass: ref("full"), setGlass: vi.fn() }));

describe("shell hit areas", () => {
  it('the "+" trigger is a header pill, which reaches the target minimum', () => {
    const wrapper = mount(CreateMenu, { global: { stubs: { Icon: true, AppDropdownMenuContent: true } } });
    expect(wrapper.get("[data-create-menu]").classes()).toContain("header-pill");
    const css = readFileSync("core/app/assets/css/theme.css", "utf8");
    expect(css).toMatch(/\.header-pill::after\s*\{[^}]*var\(--target-min, 44px\)/);
  });

  it("each tint swatch carries a hit area that picks it", async () => {
    const wrapper = mount(AppearanceSettings, {
      global: { stubs: { Icon: true, AppSegmentedControl: SegmentedStandIn, AppSwitch: true } },
    });
    const radios = wrapper.findAll('[role="radio"]');
    expect(radios.length).toBeGreaterThan(1);
    for (const r of radios) expect(r.find(".appearance__swatch-hit").exists()).toBe(true);
    await radios[1]!.get(".appearance__swatch-hit").trigger("click");
    expect(setTintSwatch).toHaveBeenCalledOnce();
  });

  it("each rail chip's link reaches the target minimum, and magnification only scales the chip", () => {
    const css = readFileSync("core/app/assets/css/rail.css", "utf8");
    const src = readFileSync("core/app/composables/useRailMagnify.ts", "utf8");
    const item = css.match(/^\.app-rail__item\s*\{[^}]*\}/m)?.[0] ?? "";
    expect(item).toMatch(/min-width:\s*var\(--target-min/);
    expect(item).toMatch(/min-height:\s*var\(--target-min/);
    // Off for a finger and under reduced motion; the link only slides (translate).
    expect(src).toMatch(/any-pointer: fine\) and \(prefers-reduced-motion: no-preference\)/);
    const linkStyle = src.slice(src.indexOf("const linkStyle"), src.indexOf("const chipStyle"));
    expect(linkStyle).toMatch(/translateX/);
    expect(linkStyle).not.toMatch(/scale\(/);
  });

  it("the header's controls share one glass capsule box (40px, 36 on a phone) and keep the target minimum", () => {
    const nav = readFileSync("app/components/App/Nav.vue", "utf8");
    expect(nav).toMatch(/--chrome-btn:\s*40px/);
    expect(nav).toMatch(/--chrome-face:\s*32px/);
    expect(nav).toMatch(/--chrome-btn:\s*36px/);
    // P8: search, "+" and the avatar each sit in a regular-glass capsule that adapts over photos.
    expect(nav).toMatch(/<AppGlassCapsule>/);
    const capsule = readFileSync("app/components/App/GlassCapsule.vue", "utf8");
    expect(capsule).toMatch(/class="app-glass-capsule lg lg-press"/);
    expect(capsule).toMatch(/useGlassTone\(el\)/);
    expect(nav).toMatch(/min-height:\s*calc\(56px \+ var\(--safe-top\)\)/);
    // Centred at every width: equal side tracks, the centre capped between them.
    expect(nav).toMatch(/grid-template-columns:\s*1fr auto 1fr/);
    expect(nav).not.toMatch(/sm:py-4/);
    // Search: one button at every width, a header pill (whose ::after reaches
    // --target-min) sized to the box, with the shortcut in its tooltip only.
    expect(nav.match(/@click="spotlight\.open\(\)"/g)).toHaveLength(1);
    expect(nav).toMatch(/class="[^"]*header-pill[^"]*app-nav__search/);
    expect(nav).toMatch(/\.header-pill\.app-nav__search\s*\{[^}]*width:\s*var\(--chrome-btn\)/);
    expect(nav).toMatch(/aria-keyshortcuts="Meta\+K/);
    expect(nav).not.toMatch(/header-pill--wide/);
    // Messages is in the app pill at every width, never a header button.
    expect(nav).not.toMatch(/data-messages-trigger|useChannelsPanel|useChannelUnread/);

    const create = readFileSync("app/components/App/CreateMenu.vue", "utf8");
    expect(create).toMatch(/\.header-pill\.create-menu\s*\{[^}]*width:\s*var\(--chrome-btn/);

    const account = readFileSync("app/components/App/AccountMenu.vue", "utf8");
    expect(account).toMatch(/\.account-trigger\s*\{[^}]*width:\s*var\(--chrome-btn/);
    expect(account).toMatch(/\.account-trigger::after\s*\{[^}]*var\(--target-min, 44px\)/);
    expect(account).toMatch(/\.account-trigger__face\s*\{[^}]*var\(--chrome-face/);

    // The org switcher: 34px tall (over a mouse's 28px floor) and app-hit for a finger.
    const org = readFileSync("app/components/OrgSelector.vue", "utf8");
    expect(org).toMatch(/class="org-switch app-hit/);
    expect(org).toMatch(/\.org-switch\s*\{[^}]*height:\s*var\(--chrome-btn/);
    expect(org).toMatch(/\.org-switch__face\s*\{[^}]*var\(--chrome-face/);
    for (const src of [create, account, org]) expect(src).not.toMatch(/@media \(min-width: 1024px\)/);
  });
});
