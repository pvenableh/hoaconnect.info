// The avatar menu's Setup row: an admin's way into the community's settings
// and admin pages, shown only to an admin of the community being viewed.
import { describe, it, expect } from "vitest";
import { readFileSync } from "node:fs";

const nav = readFileSync("app/components/App/Nav.vue", "utf8");
const body = readFileSync("app/components/App/AccountMenuBody.vue", "utf8");

describe("account menu Setup row", () => {
  it("is given a path only for an admin of the community being viewed", () => {
    expect(nav).toMatch(/isOnOrgPage\.value && isAdminOfCurrentDomain\.value \? buildOrgPath\("\/admin\/settings"\) : null/);
    expect(nav).toContain(':setup-path="setupPath"');
  });

  it("renders only when that path is set, and closes the menu on the way", () => {
    expect(body).toMatch(/<nav v-if="setupPath"[^>]*aria-label="Community admin"/);
    expect(body).toMatch(/<NuxtLink :to="setupPath"[^>]*@click="emit\('close'\)"/);
  });
});
