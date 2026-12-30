import { describe, expect, it } from "vitest";
import {
  ASSET_PRESETS,
  WIDTH_PRESETS,
  assetImageUrl,
  emailImagePreset,
  orgMarkFileId,
  widthPreset,
  withPreset,
} from "../../core/shared/asset-url";

describe("assetImageUrl / withPreset", () => {
  it("asks Directus for a named preset", () => {
    expect(assetImageUrl("https://cms.test", "abc", "thumb-sm")).toBe("https://cms.test/assets/abc?key=thumb-sm");
  });

  it("adds the preset after any query already there", () => {
    expect(withPreset("/api/directus/assets/abc", "w960")).toBe("/api/directus/assets/abc?key=w960");
    expect(withPreset("/api/x?org=1", "w960")).toBe("/api/x?org=1&key=w960");
  });

  it("lists each preset once, the 25 defined on Directus", () => {
    expect(new Set(ASSET_PRESETS).size).toBe(ASSET_PRESETS.length);
    expect(ASSET_PRESETS).toHaveLength(25);
    for (const w of WIDTH_PRESETS) expect(ASSET_PRESETS).toContain(`w${w}`);
  });
});

describe("widthPreset", () => {
  it("is the smallest full-width preset that covers the width, else the largest", () => {
    expect(widthPreset(1)).toBe("w480");
    expect(widthPreset(400)).toBe("w480");
    expect(widthPreset(1400)).toBe("w1600");
    expect(widthPreset(1600)).toBe("w1600");
    expect(widthPreset(9999)).toBe("w2560");
  });
});

describe("emailImagePreset", () => {
  it("keeps a JPEG a JPEG and makes everything else a PNG", () => {
    expect(emailImagePreset("logo", "image/jpeg")).toBe("email-logo-jpg");
    expect(emailImagePreset("footer", "image/jpeg")).toBe("email-footer-jpg");
    expect(emailImagePreset("logo", "image/png")).toBe("email-logo");
    expect(emailImagePreset("logo", "image/webp")).toBe("email-logo");
    expect(emailImagePreset("footer", "image/svg+xml")).toBe("email-footer");
    expect(emailImagePreset("logo", null)).toBe("email-logo");
  });
});

describe("orgMarkFileId", () => {
  it("prefers the square icon to the logo", () => {
    expect(orgMarkFileId({ icon: "icon-1", logo: "logo-1" })).toBe("icon-1");
  });

  it("falls back to the logo, expanded or not", () => {
    expect(orgMarkFileId({ icon: null, logo: "logo-1" })).toBe("logo-1");
    expect(orgMarkFileId({ logo: { id: "logo-2" } })).toBe("logo-2");
    expect(orgMarkFileId({ icon: { id: "icon-2" } })).toBe("icon-2");
  });

  it("is null with no mark or no settings", () => {
    expect(orgMarkFileId({})).toBeNull();
    expect(orgMarkFileId(null)).toBeNull();
    expect(orgMarkFileId({ logo: { id: null } })).toBeNull();
  });
});
