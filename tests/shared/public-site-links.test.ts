import { describe, it, expect } from "vitest";
import { publicSiteLinks } from "#core/shared/landing/public-links";

const bare = { show_board: false };
const labels = (org: any, viewer?: any) => publicSiteLinks(org, "demo", viewer).map((l) => l.label);

describe("publicSiteLinks", () => {
  it("is Home then Login when the board is hidden", () => {
    expect(publicSiteLinks(bare, "demo")).toEqual([
      { label: "Home", to: "/demo" },
      { label: "Login", to: "/auth/login" },
    ]);
  });
  it("puts My portal in Login's place for a member", () => {
    expect(publicSiteLinks(bare, "demo", { signedIn: true, member: true }).at(-1)).toEqual({ label: "My portal", to: "/dashboard" });
  });
  it("offers Request access to someone signed in who is not a member", () => {
    expect(publicSiteLinks(bare, "demo", { signedIn: true }).at(-1)).toEqual({ label: "Request access", to: "/demo/request-join" });
  });
  it("lists the site-menu pages in order, by title, between Home and the way in", () => {
    const org = { ...bare, page_menu: [{ slug: "b", title: "Bee" }, { slug: "a" }, { title: "no slug" }] };
    expect(publicSiteLinks(org, "demo")).toEqual([
      { label: "Home", to: "/demo" },
      { label: "Bee", to: "/demo/p/b" },
      { label: "a", to: "/demo/p/a" },
      { label: "Login", to: "/auth/login" },
    ]);
  });
  it("shows Board by default, between Home and the pages", () => {
    expect(labels({})).toEqual(["Home", "Board", "Login"]);
  });
  it("shows Board only when the landing shows it", () => {
    const off = { settings: { landing: { blocks: [{ id: "board", type: "board", enabled: false }] } } };
    expect(labels(off)).not.toContain("Board");
    expect(labels({ ...off, show_board: false })).not.toContain("Board");
  });
  it("never links a member page", () => {
    const org = { modules: {}, page_menu: [{ slug: "x", title: "X" }] };
    for (const l of publicSiteLinks(org, "demo", { signedIn: false }))
      expect(l.to).not.toMatch(/\/(meetings|documents|projects|rules|announcements|payments|polls|directory|request-join)/);
  });
});
