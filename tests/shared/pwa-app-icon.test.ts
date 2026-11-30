import { describe, expect, it } from "vitest";
import {
  APP_ICON_SIZES,
  appIconSource,
  appIconUrl,
  communityManifestIcons,
  homeScreenName,
  installedAppName,
  parseAppIconFile,
  staticAppIcon,
} from "#core/shared/pwa/app-icon";
import { buildManifest } from "#core/shared/pwa/manifest";

describe("homeScreenName", () => {
  it("is the org's name before a settings title, which is a page title", () => {
    expect(homeScreenName({ orgName: "605 Lincoln Road", title: "605 Lincoln Road - Premiere Office Space" })).toBe(
      "605 Lincoln Road"
    );
  });

  it("an App name set on Branding wins, trimmed; blank falls through to the org's name", () => {
    expect(homeScreenName({ appName: " 605 Lincoln ", orgName: "605 Lincoln Road" })).toBe("605 Lincoln");
    expect(homeScreenName({ appName: "", orgName: "605 Lincoln Road" })).toBe("605 Lincoln Road");
  });

  it("falls back through the title, the company name, then HOA Connect; blanks skip", () => {
    expect(homeScreenName({ orgName: " ", title: "Oak Court" })).toBe("Oak Court");
    expect(homeScreenName({ title: "", fallback: "Acme" })).toBe("Acme");
    expect(homeScreenName({})).toBe("HOA Connect");
  });
});

describe("installedAppName", () => {
  it("an App name names the installed app too; the Site Title does not override it", () => {
    expect(installedAppName({ appName: "1033", title: "Welcome to 1033 Lenox", orgName: "1033 Lenox" })).toBe("1033");
  });

  it("without one, the Site Title, then the org's name", () => {
    expect(installedAppName({ appName: " ", title: "Welcome to 1033 Lenox", orgName: "1033 Lenox" })).toBe(
      "Welcome to 1033 Lenox"
    );
    expect(installedAppName({ title: "", orgName: "1033 Lenox" })).toBe("1033 Lenox");
    expect(installedAppName({})).toBeUndefined();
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
