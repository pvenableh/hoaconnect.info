/**
 * Features and Pricing are the marketing site's links. Signed in, a page with
 * no community in its address (settings, billing, account) showed them too, and
 * from md they took the community mark's place.
 */
import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";

const nav = readFileSync("app/components/App/Nav.vue", "utf8");

describe("the header's marketing links", () => {
  it("are for visitors only", () => {
    expect(nav).toMatch(/isMainMarketingDomain = computed\(\s*\(\) => !isOnOrgPage\.value && !user\.value\s*\)/);
    expect(nav).toMatch(/<div v-if="isMainMarketingDomain"[^>]*>\s*<a\s+v-for="item in marketingNavItems"/);
  });

  it("never cost a signed-in person the community mark, or the way home", () => {
    // The wrapper's own tag: the capsule inside it holds the switcher or a page's back.
    const start = nav.lastIndexOf("<div", nav.indexOf("<OrgSelector"));
    const mark = nav.slice(start, nav.indexOf(">", start));
    expect(mark).toContain('v-if="user"');
    expect(mark).not.toContain("hidden");
    // The capsule itself shows whenever there is a community to switch.
    expect(nav).toMatch(/<AppGlassCapsule\s+v-if="shownBack \|\| currentOrg \|\| savedOrg"/);
    expect(nav).toContain("user ? '/dashboard' : '/'");
  });
});
