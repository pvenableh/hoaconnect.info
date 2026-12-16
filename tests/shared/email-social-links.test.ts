import { existsSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { SOCIAL_SITES, emailSocialLinks, readSocialLinks, socialLinksToStore, socialUrl } from "#core/shared/email/social-links";

describe("social links", () => {
  it("takes an address, one without https, or an @name", () => {
    expect(socialUrl("facebook", "facebook.com/elm")).toBe("https://facebook.com/elm");
    expect(socialUrl("facebook", "http://m.facebook.com/elm")).toBe("https://m.facebook.com/elm");
    expect(socialUrl("instagram", " @elm.court ")).toBe("https://www.instagram.com/elm.court");
    expect(socialUrl("youtube", "@elm")).toBe("https://www.youtube.com/@elm");
    expect(socialUrl("x", "https://twitter.com/elm")).toBe("https://twitter.com/elm");
    expect(socialUrl("linkedin", "linkedin.com/company/elm")).toBe("https://linkedin.com/company/elm");
  });
  it("refuses anything that is not that site's page", () => {
    for (const bad of ["", "javascript:alert(1)", "https://evil.test/facebook.com", "https://facebook.com.evil.test/a", "https://notfacebook.com/a", "https://a@facebook.com/b", "https://facebook.com:8443/b", "facebook.com", "elm", null, 4]) expect(socialUrl("facebook", bad)).toBeNull();
    expect(socialUrl("linkedin", "@elm")).toBeNull();
  });
  it("stores what is right and names what is wrong", () => {
    expect(socialLinksToStore({ x: "@elm", facebook: "nope", youtube: " " })).toEqual({ links: { x: "https://x.com/elm" }, wrong: ["facebook"] });
    expect(socialLinksToStore({})).toEqual({ links: null, wrong: [] });
    expect(readSocialLinks("text")).toEqual({});
  });
  it("draws an icon that exists for every site", () => {
    const all = Object.fromEntries(SOCIAL_SITES.map((s) => [s.key, `https://${s.hosts[0]}/elm`]));
    const links = emailSocialLinks(all, "https://app.test/");
    expect(links.map((l) => l.label)).toEqual(["Facebook", "Instagram", "X", "LinkedIn", "YouTube"]);
    for (const l of links) expect(existsSync(`public${new URL(l.iconUrl).pathname}`)).toBe(true);
  });
});
