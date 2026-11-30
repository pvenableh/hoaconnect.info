import { describe, expect, it } from "vitest";
import {
  APP_ICON_SIZES,
  appIconSource,
  appIconUrl,
  communityManifestIcons,
  homeScreenName,
  parseAppIconFile,
  staticAppIcon,
} from "#core/shared/pwa/app-icon";
import { buildManifest } from "#core/shared/pwa/manifest";

describe("homeScreenName", () => {
  it("an App name set on Branding wins, trimmed", () => {
    expect(homeScreenName({ appName: " 1033 ", orgName: "1033 Lenox" })).toBe("1033");
  });

  it("without one, the org's name, then the company name, then HOA Connect; blanks skip", () => {
    expect(homeScreenName({ appName: "", orgName: "605 Lincoln Road" })).toBe("605 Lincoln Road");
    expect(homeScreenName({ orgName: " ", fallback: "Acme" })).toBe("Acme");
    expect(homeScreenName({})).toBe("HOA Connect");
  });

  it("never takes the Site Title: that is SEO's", () => {
    // @ts-expect-error title is not an input
    expect(homeScreenName({ orgName: "1033 Lenox", title: "Welcome to 1033 Lenox" })).toBe("1033 Lenox");
  });
});

describe("app icon", () => {
  it("one URL per community, size and slot", () => {
    expect(appIconUrl("605-lincoln", 180)).toBe("/api/app-icon/605-lincoln/180.png");
    expect(appIconUrl("605-lincoln", 512, true)).toBe("/api/app-icon/605-lincoln/maskable-512.png");
  });

  it("parses only the sizes it renders", () => {
    expect(parseAppIconFile("180.png")).toEqual({ size: 180, maskable: false });
    expect(parseAppIconFile("maskable-512.png")).toEqual({ size: 512, maskable: true });
    for (const bad of ["181.png", "180.jpg", "180", "../180.png", "maskable-.png", "9999.png"]) {
      expect(parseAppIconFile(bad)).toBeNull();
    }
  });

  it("draws from the icon, else the logo, else nothing", () => {
    expect(appIconSource({ icon: "i", logo: "l" })).toEqual({ fileId: "i", kind: "icon" });
    expect(appIconSource({ icon: { id: "i" } })).toEqual({ fileId: "i", kind: "icon" });
    expect(appIconSource({ icon: null, logo: "l" })).toEqual({ fileId: "l", kind: "logo" });
    expect(appIconSource({ icon: null, logo: null })).toBeNull();
    expect(appIconSource(null)).toBeNull();
  });

  it("falls back to a platform file that exists for every size", () => {
    expect(staticAppIcon(180, false)).toBe("/apple-touch-icon.png");
    expect(staticAppIcon(512, true)).toBe("/maskable-icon-512x512.png");
    expect(staticAppIcon(192, false)).toBe("/icon-192x192.png");
  });

  it("the manifest lists every size but iOS's 180, plus one maskable", () => {
    const icons = communityManifestIcons("oak");
    expect(icons.map((i) => i.sizes)).toEqual(
      [...APP_ICON_SIZES.filter((s) => s !== 180).map((s) => `${s}x${s}`), "512x512"]
    );
    expect(icons.at(-1)).toMatchObject({ purpose: "maskable", src: "/api/app-icon/oak/maskable-512.png" });
  });
});

describe("launch_handler", () => {
  it("a shortcut reuses the open window", () => {
    const m = buildManifest({ name: "n", shortName: "n", description: "d", themeColor: "#000", backgroundColor: "#fff", icons: [] });
    expect(m.launch_handler).toEqual({ client_mode: ["navigate-existing", "auto"] });
  });
});
