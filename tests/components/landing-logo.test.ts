/** The landing header's logo: an SVG is put inline rebuilt, or shown as an image. */
import { beforeEach, expect, it, vi } from "vitest";
import { ref } from "vue";
import { openScreen } from "../helpers/saving-page";

for (const part of ["LandingAvatar", "LandingDrawer", "LandingDock"]) vi.doMock(`../../app/components/Org/Landing/${part}.vue`, () => ({ default: { template: "<i />" } }));

let file = "";
vi.stubGlobal("useTheme", () => ({ themeStyle: ref("classic") }));
vi.stubGlobal("useScrollDirection", () => ({ isScrollingDown: ref(false), isScrolled: ref(false) }));
vi.stubGlobal("useRuntimeConfig", () => ({ public: { directus: { url: "https://files.example" } } }));
vi.stubGlobal("$fetch", vi.fn(async () => file));
vi.stubGlobal("useAsyncData", (_key: string, read: () => Promise<string>) => {
  const data = ref("");
  void read().then((v) => (data.value = v));
  return { data };
});
const { default: LandingNav } = await import("../../app/components/Org/Landing/LandingNav.vue");
const header = async () =>
  (await openScreen(LandingNav, { slug: "x", organization: { name: "X", settings: { logo: { id: "l1", type: "image/svg+xml" } } } }, { NuxtLink: { template: "<a><slot /></a>" } })).w;

beforeEach(() => {
  document.body.innerHTML = "";
});

it("puts the drawing inline and nothing that runs", async () => {
  file = "<svg viewBox=\"0 0 1 1\" onload='x()'><script>x()</script><path d=\"M0 0\" onclick=x() /></svg>";
  const w = await header();
  expect(w.find(".landing-header__logo-svg path").exists()).toBe(true);
  expect(w.element.querySelector("script, [onload], [onclick]")).toBeNull();
});

it("shows a file it can't rebuild as an image", async () => {
  file = '<svg><foreignObject><img src="x" onerror="x()"></foreignObject></svg>';
  const w = await header();
  expect(w.find(".landing-header__logo-svg").exists()).toBe(false);
  expect(w.get("img.landing-header__logo").attributes("src")).toContain("l1");
});
