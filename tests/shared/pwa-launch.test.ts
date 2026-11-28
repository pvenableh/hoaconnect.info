import { describe, it, expect } from "vitest";
import { consumeLaunchParam } from "#core/shared/pwa/launch";
import { buildManifest } from "#core/shared/pwa/manifest";

describe("consumeLaunchParam", () => {
  it("reads and drops a shortcut launch, keeping the rest of the query", () => {
    expect(consumeLaunchParam({ source: "shortcut", tab: "open" })).toEqual({ source: "shortcut", query: { tab: "open" } });
  });

  it("reads and drops a Home Screen launch", () => {
    expect(consumeLaunchParam({ source: "pwa" })).toEqual({ source: "pwa", query: {} });
  });

  it("leaves a source that is not a launch alone", () => {
    const query = { source: "email" };
    expect(consumeLaunchParam(query)).toEqual({ source: null, query });
    expect(consumeLaunchParam({ source: ["pwa"] }).source).toBeNull();
    expect(consumeLaunchParam({}).source).toBeNull();
  });

  it("consumes the param every manifest shortcut and start_url carries", () => {
    const m = buildManifest({
      name: "Harborview Lofts",
      shortName: "Harborview",
      description: "",
      themeColor: "#000",
      backgroundColor: "#fff",
      icons: [],
      slug: "demo",
      pathScoped: true,
    });
    const urls = [m.start_url, ...(m.shortcuts ?? []).map((s) => s.url)];
    expect(urls.length).toBe(5);
    for (const url of urls) {
      const u = new URL(url, "https://x.test");
      const { source, query } = consumeLaunchParam(Object.fromEntries(u.searchParams));
      expect(source).not.toBeNull();
      expect(query).toEqual({});
    }
  });
});
