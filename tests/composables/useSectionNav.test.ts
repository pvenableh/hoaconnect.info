import { describe, it, expect } from "vitest";
import {
  sectionHomeFor,
  SECTION_ROOT_ROUTES,
} from "#core/app/composables/useSectionNav";

// sectionHomeFor is what stops a dock click from landing on a menu: it answers
// "where does this section actually open?". These tests pin the two ways that
// can go wrong — sending someone to a module they've switched off, and sending
// them back to the section root they just came from (a redirect loop).

const allOn = () => true;
const off = (...keys: string[]) => (m: string) => !keys.includes(m);

describe("sectionHomeFor", () => {
  it("opens each hub on its first child, not on the hub root", () => {
    expect(sectionHomeFor("requests", allOn)).toBe("/admin/requests"); // Work
    expect(sectionHomeFor("payments", allOn)).toBe("/admin/payments"); // Money
    expect(sectionHomeFor("community", allOn)).toBe("/admin/communications");
    expect(sectionHomeFor("people", allOn)).toBe("/admin/members"); // Homes
    // The Board hub opens on /board (package 2.4); the Board Room is part of Meetings now (2.5).
    expect(sectionHomeFor("board-hub", allOn)).toBe("/board");
  });

  it("skips a child whose module is off", () => {
    // Directory off takes Members AND Units with it; Spaces is next, then Vendors.
    expect(sectionHomeFor("people", off("directory"))).toBe("/admin/spaces");
    expect(sectionHomeFor("people", off("directory", "spaces"))).toBe("/security");
    expect(sectionHomeFor("people", off("directory", "spaces", "security"))).toBe("/admin/vendors");
    // Channels left Community for the Messages app, so Polls is next.
    expect(sectionHomeFor("community", off("email"))).toBe("/polls");
    expect(sectionHomeFor("requests", off("requests"))).toBe("/admin/projects");
  });

  it("falls through to an ungated child when every gated one is off", () => {
    // With Directory, Spaces and Vendors off Homes has nowhere to land and its
    // slot hides (docs/spec-capability-nav.md), rather than landing on a refused page.
    expect(sectionHomeFor("people", off("directory", "spaces", "security", "vendors"))).toBeNull();
    // Tasks, Approvals and Leads have no module: Work survives every toggle.
    expect(sectionHomeFor("requests", off("requests", "projects"))).toBe("/tasks");
    // So does Board: it opens on /board, its own landing page, whatever is switched off.
    expect(sectionHomeFor("board-hub", off("board", "responsibilities", "rules", "governing"))).toBe("/board");
    // Community with every module in it off: nowhere to land.
    expect(
      sectionHomeFor("community", off("email", "channels", "polls", "ideas", "pages", "meetings", "documents", "files", "moderation"))
    ).toBeNull();
  });

  it("opens the retired Records root on Community, where its meetings and documents went", () => {
    expect(SECTION_ROOT_ROUTES["/admin/reporting"]).toBe("community");
    expect(sectionHomeFor(SECTION_ROOT_ROUTES["/admin/reporting"], allOn)).toBe("/admin/communications");
    expect(sectionHomeFor("records", allOn)).toBeNull();
    expect(sectionHomeFor("comms", allOn)).toBeNull();
  });

  it("leaves the two sections that own a real landing page alone", () => {
    expect(sectionHomeFor("settings", allOn)).toBe("/admin/settings");
    expect(sectionHomeFor("dashboard", allOn)).toBe("/");
  });

  it("returns null for an unknown or absent key rather than guessing", () => {
    expect(sectionHomeFor("nope", allOn)).toBeNull();
    expect(sectionHomeFor(null, allOn)).toBeNull();
    expect(sectionHomeFor(undefined, allOn)).toBeNull();
  });

  it("never resolves a section root back onto itself", () => {
    // The `section-home` middleware redirects a root to sectionHomeFor(key). If
    // that ever answered with the root, the redirect would loop.
    for (const [root, key] of Object.entries(SECTION_ROOT_ROUTES)) {
      expect(sectionHomeFor(key, allOn)).not.toBe(root);
      expect(sectionHomeFor(key, allOn)).toBeTruthy();
    }
  });
});
