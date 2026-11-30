import { describe, expect, it } from "vitest";
import { LANDING_FALLBACK_DESCRIPTION, PLATFORM_OG_IMAGE, landingSeo } from "#core/shared/seo/landing";

const D = "https://admin.example";
const lincoln = {
  name: "605 Lincoln Road",
  settings: {
    title: "605 Lincoln Road - Premiere Office Space",
    description: "A Streamline Moderne building.",
    logo: "logo-id",
  },
};

describe("landingSeo", () => {
  it("no community, no tags", () => {
    expect(landingSeo(null, D)).toBeNull();
  });

  it("without an SEO tab, the branding: site title, description, logo fitted on white", () => {
    expect(landingSeo(lincoln, D)).toEqual({
      title: "605 Lincoln Road - Premiere Office Space",
      description: "A Streamline Moderne building.",
      ogTitle: "605 Lincoln Road - Premiere Office Space",
      ogImage: `${D}/assets/logo-id?width=1200&height=630&fit=contain&background=ffffff&format=jpg`,
      robots: null,
    });
  });

  it("the SEO tab wins: title, meta description, share image cropped to the card", () => {
    const seo = landingSeo(
      { ...lincoln, settings: { ...lincoln.settings, seo: { title: "Offices on Lincoln Road", meta_description: "Lease now.", og_image: { id: "og" } } } },
      D
    )!;
    expect(seo.title).toBe("Offices on Lincoln Road");
    expect(seo.description).toBe("Lease now.");
    expect(seo.ogImage).toBe(`${D}/assets/og?width=1200&height=630&fit=cover&format=jpg`);
  });

  it("falls back to the org's name, the platform description and image; blanks skip", () => {
    const seo = landingSeo({ name: "Oak Court", settings: { title: " ", seo: { title: "" } } }, D)!;
    expect(seo.title).toBe("Oak Court");
    expect(seo.description).toBe(LANDING_FALLBACK_DESCRIPTION);
    expect(seo.ogImage).toBe(PLATFORM_OG_IMAGE);
  });

  it("the org-level logo is the last logo tried", () => {
    expect(landingSeo({ name: "Oak", logo: { id: "org-logo" } }, D)!.ogImage).toContain("/assets/org-logo?");
  });

  it("hide from search and no follow become the robots rule", () => {
    const r = (seo: object) => landingSeo({ name: "Oak", settings: { seo } }, D)!.robots;
    expect(r({ no_index: true })).toBe("noindex");
    expect(r({ no_follow: true })).toBe("nofollow");
    expect(r({ no_index: true, no_follow: true })).toBe("noindex, nofollow");
    expect(r({ no_index: false })).toBeNull();
  });
});
