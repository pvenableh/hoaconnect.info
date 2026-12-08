import { describe, expect, it } from "vitest";
import { ASSET_IMAGE, assetImageUrl } from "../../core/shared/asset-url";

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
