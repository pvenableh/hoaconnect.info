import { describe, expect, it } from "vitest";
import {
  DEFAULT_CHANGE_FREQUENCY,
  DEFAULT_PRIORITY,
  communitySitemapEntries,
  sitemapChangeFrequency,
  sitemapPriority,
} from "#core/shared/seo/sitemap";

describe("communitySitemapEntries", () => {
  it("lists the landing with the SEO tab's frequency and priority", () => {
    expect(communitySitemapEntries({ sitemap: { change_frequency: "daily", priority: "0.8" } })).toEqual([
      { loc: "/", changefreq: "daily", priority: 0.8 },
    ]);
  });

  it("a community that never opened the SEO tab gets the landing with the defaults", () => {
    const expected = [{ loc: "/", changefreq: DEFAULT_CHANGE_FREQUENCY, priority: DEFAULT_PRIORITY }];
    expect(communitySitemapEntries(null)).toEqual(expected);
    expect(communitySitemapEntries(undefined)).toEqual(expected);
    expect(communitySitemapEntries({ sitemap: null })).toEqual(expected);
  });

  it("no_index lists nothing, whatever the sitemap settings say", () => {
    expect(communitySitemapEntries({ no_index: true, sitemap: { change_frequency: "daily", priority: "1.0" } })).toEqual([]);
    expect(communitySitemapEntries({ no_index: false })).toHaveLength(1);
  });
});

describe("sitemapPriority", () => {
  it("reads the tab's string or a number, to one decimal", () => {
    expect(sitemapPriority("0.5")).toBe(0.5);
    expect(sitemapPriority("1.0")).toBe(1);
    expect(sitemapPriority("0")).toBe(0);
    expect(sitemapPriority(0.25)).toBe(0.3);
  });

  it("blank, junk or out of range falls back to the default", () => {
    for (const v of [null, undefined, "", "high", "1.5", -0.1, Number.NaN]) {
      expect(sitemapPriority(v)).toBe(DEFAULT_PRIORITY);
    }
  });
});

describe("sitemapChangeFrequency", () => {
  it("keeps a valid value and replaces anything else with the default", () => {
    expect(sitemapChangeFrequency("monthly")).toBe("monthly");
    expect(sitemapChangeFrequency("never")).toBe("never");
    expect(sitemapChangeFrequency("fortnightly")).toBe(DEFAULT_CHANGE_FREQUENCY);
    expect(sitemapChangeFrequency(null)).toBe(DEFAULT_CHANGE_FREQUENCY);
  });
});
