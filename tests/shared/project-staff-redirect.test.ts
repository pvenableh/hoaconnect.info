/**
 * The residents' project page sends whoever works projects to the staff page in
 * a middleware. In the page's setup the staff page came up blank.
 */
import { readFileSync } from "node:fs";
import { beforeEach, describe, expect, it, vi } from "vitest";

const h = vi.hoisted(() => ({ staff: true, loggedIn: true }));
vi.mock("#core/shared/nav/registry", () => ({ routeAllowed: (p: string) => h.staff && p === "/admin/projects/p1" }));
vi.stubGlobal("defineNuxtRouteMiddleware", (f: any) => f);
vi.stubGlobal("useUserSession", () => ({ loggedIn: { value: h.loggedIn } }));
vi.stubGlobal("useSelectedOrg", async () => ({}));
vi.stubGlobal("useRoleContext", () => ({ load: async () => {} }));
vi.stubGlobal("useNavContext", () => ({ ctx: { value: {} } }));
vi.stubGlobal("navigateTo", (to: any, o: any) => ({ to, o }));
const run = (await import("../../core/app/middleware/project-staff")).default as any;
const to = { params: { slug: "demo", id: "p1" }, query: { slide: "task:1" }, hash: "#comments" };

describe("project-staff", () => {
  beforeEach(() => Object.assign(h, { staff: true, loggedIn: true }));

  it("sends staff on, keeping the comments link", async () => {
    expect(await run(to)).toEqual({ to: { path: "/demo/admin/projects/p1", query: { slide: "task:1" }, hash: "#comments" }, o: { replace: true } });
  });
  it("leaves residents and the signed out where they are", async () => {
    h.staff = false;
    expect(await run(to)).toBeUndefined();
    Object.assign(h, { staff: true, loggedIn: false });
    expect(await run(to)).toBeUndefined();
  });
  it("is on the page, which no longer redirects while it sets up", () => {
    const page = readFileSync("app/pages/[slug]/projects/[id].vue", "utf8");
    expect(page).toContain('middleware: ["project-staff"]');
    expect(page).not.toContain("await navigateTo(");
  });
});
