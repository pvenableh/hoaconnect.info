import { describe, expect, it } from "vitest";
import { ASSET_IMAGE, assetImageUrl, orgMarkFileId } from "../../core/shared/asset-url";

describe("assetImageUrl", () => {
  it("spells the size out as transform parameters", () => {
    expect(assetImageUrl("https://cms.test", "abc", "avatar")).toBe(
      "https://cms.test/assets/abc?width=96&height=96&fit=cover",
    );
  });

  it("never asks for a named preset", () => {
    for (const query of Object.values(ASSET_IMAGE)) {
      expect(new URLSearchParams(query).has("key")).toBe(false);
    }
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
