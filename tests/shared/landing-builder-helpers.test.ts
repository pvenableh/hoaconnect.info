import { describe, it, expect } from "vitest";
import { LANDING_ICONS, iconLabel, iconSrc, searchIcons, suggestIcons } from "#core/shared/landing/icons";
import { isBulletLine, linesToItems, listingFromUrl, pullBullets, splitLead } from "#core/shared/landing/paste";

describe("the icon list", () => {
  it("names each icon once, in words", () => {
    expect(new Set(LANDING_ICONS.map((x) => x.name)).size).toBe(LANDING_ICONS.length);
    expect(new Set(LANDING_ICONS.map((x) => x.label)).size).toBe(LANDING_ICONS.length);
  });
  it.each([
    ["pool", "waves"],
    ["gate", "fence"],
    ["dog", "dog"],
    ["parking", "car"],
    ["cameras", "cctv"],
    ["wi-fi", "wifi"],
    ["café", "coffee"],
    ["park", "car"],
    ["the roof", "hard-hat"],
  ])("finds %s", (q, name) => {
    expect(searchIcons(q).slice(0, 3).map((x) => x.name)).toContain(name);
  });
  it("finds nothing for nonsense or an empty box", () => {
    expect(searchIcons("zzxq")).toEqual([]);
    expect(searchIcons("  ")).toEqual([]);
  });
  it("suggests up to three from an item's own words, and none from filler", () => {
    expect(suggestIcons("New roof and security cameras in the parking garage")).toHaveLength(3);
    expect(suggestIcons("24-hour security cameras").map((x) => x.name)).toContain("cctv");
    expect(suggestIcons("for all of you")).toEqual([]);
  });
  it("reads every stored spelling", () => {
    expect(iconSrc("lucide:sun")).toBe("lucide:sun");
    expect(iconSrc("sun")).toBe("lucide:sun");
    expect(iconSrc("i-lucide-sun")).toBe("lucide:sun");
    expect(iconSrc("i-heroicons-home-modern")).toBe("heroicons:home-modern");
    expect(iconSrc("i-heroicons-outline-home")).toBe("heroicons-outline:home");
    expect(iconSrc(null)).toBe("");
    expect(iconLabel("lucide:waves")).toBe("Water");
    expect(iconLabel("i-heroicons-home-modern")).toBe("Current icon");
  });
});

describe("pasted lines", () => {
  it("knows a bullet from a word", () => {
    expect(["• a", "•a", "- a", "* a", "  - a"].every(isBulletLine)).toBe(true);
    expect(["-5 degrees", "**bold**", "a - b", "-", ""].some(isBulletLine)).toBe(false);
  });
  it("makes one item per line", () => {
    expect(linesToItems("• New roof\r\n\n- Lobby\n* Gate\nPlain\n-")).toEqual(["New roof", "Lobby", "Gate", "Plain"]);
  });
  it("takes a body's bullets out and keeps the rest", () => {
    expect(pullBullets("Intro.\n\n• One\n• Two\n\nOutro.")).toEqual({ body: "Intro.\n\nOutro.", items: ["One", "Two"] });
    expect(pullBullets("Intro\n- only one")).toBeNull();
    expect(pullBullets(undefined)).toBeNull();
  });
  it("splits a lead from its text", () => {
    expect(splitLead("Rooftop pool: heated all year")).toEqual({ title: "Rooftop pool", text: "heated all year" });
    expect(splitLead("Gym — open 24 hours")).toEqual({ title: "Gym", text: "open 24 hours" });
    expect(splitLead("Well-kept lobby")).toBeNull();
  });
});

describe("a pasted listing", () => {
  it.each([
    ["https://www.zillow.com/b/lenox-plaza", "Zillow"],
    ["redfin.com/FL/Miami-Beach", "Redfin"],
    ["https://www.trulia.com/home/x", "Trulia"],
    ["https://www.realtor.com/x", "Realtor.com"],
    ["https://www.apartments.com/x", "Apartments.com"],
    ["https://streeteasy.com/building/x", "StreetEasy"],
  ])("names %s", (url, title) => {
    const l = listingFromUrl(url)!;
    expect(l).toMatchObject({ title, known: true });
    expect(l.description).not.toBe("");
    expect(LANDING_ICONS.map((x) => `lucide:${x.name}`)).toContain(l.icon);
  });
  it("tells rent from sale", () => {
    expect(listingFromUrl("https://www.apartments.com/x")!.type).toBe("rent");
    expect(listingFromUrl("https://www.zillow.com/miami/rentals/")!.type).toBe("rent");
    expect(listingFromUrl("https://www.zillow.com/brentwood/")!.type).toBe("sale");
  });
  it("is not fooled by a lookalike, and keeps an unknown site by its address", () => {
    expect(listingFromUrl("https://notzillow.com/x")).toMatchObject({ title: "notzillow.com", known: false });
    expect(listingFromUrl("https://zillow.com.evil.io/")!.known).toBe(false);
  });
  it("refuses what is not a web address", () => {
    for (const bad of ["", "hello", "two words.com", "javascript:alert(1)", "mailto:a@b.co", "ftp://a.com"]) expect(listingFromUrl(bad)).toBeNull();
  });
});
