// W8.3: a member's record on a phone is shaped once, on the server.
import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { memberRecordFrom } from "#core/shared/members/record";

const member = {
  id: "m1",
  first_name: "Owen",
  last_name: "Owner",
  email: "owen@example.test",
  phone: "555-0142",
  status: "active",
  user: { id: "u1" },
  units: [
    { id: "l2", is_primary_unit: false, unit_id: { id: "u-110", unit_number: "110" } },
    { id: "l1", is_primary_unit: true, unit_id: { id: "u-104", unit_number: "104" } },
    { id: "l3", is_primary_unit: false, unit_id: null },
  ],
};

describe("memberRecordFrom", () => {
  it("names the member, puts the primary unit first and drops broken links", () => {
    const r = memberRecordFrom({ member, terms: [], charges: [], requests: [] }, "Owner");
    expect(r.name).toBe("Owen Owner");
    expect(r.userId).toBe("u1");
    expect(r.residency).toBe("Owner");
    expect(r.units.map((u) => u.number)).toEqual(["104", "110"]);
    expect(r.units[0]).toMatchObject({ id: "l1", unitId: "u-104", primary: true });
  });

  it("sums what is still owed on open charges, to the cent", () => {
    const charges = [{ amount_remaining: "500.10" }, { amount_remaining: 249.9 }, { amount_remaining: null }];
    expect(memberRecordFrom({ member, terms: [], charges, requests: [] }, null).balance).toBe(750);
  });

  it("marks only a published term in office today as current", () => {
    const terms = [
      { id: "t1", status: "published", term_start: "2026-02-01", term_end: null },
      { id: "t2", status: "published", term_start: "2024-01-01", term_end: "2025-12-31" },
      { id: "t3", status: "draft", term_start: "2026-01-01", term_end: null },
    ];
    const r = memberRecordFrom({ member, terms, charges: [], requests: [] }, null, "2026-12-11");
    expect(r.terms.map((t) => t.current)).toEqual([true, false, false]);
  });

  it("falls back to the email, then 'Member', for a name; untitled requests read 'Request'", () => {
    const bare = { id: "m2", email: "x@example.test", units: [] };
    const r = memberRecordFrom({ member: bare, terms: [], charges: [], requests: [{ id: 9, title: "" }] }, null);
    expect(r.name).toBe("x@example.test");
    expect(r.phone).toBeNull();
    expect(r.requests[0]).toMatchObject({ id: "9", title: "Request" });
    expect(memberRecordFrom({ member: { id: "m3" }, terms: [], charges: [], requests: [] }, null).name).toBe("Member");
  });
});

describe("the member record's route and panel", () => {
  const route = readFileSync("core/server/api/org/members/[id]/record.get.ts", "utf8");
  const panel = readFileSync("app/components/panels/MemberPanel.vue", "utf8");

  it("gates on the community's admins before returning anything", () => {
    expect(route).toMatch(/readBeforeGate/);
    expect(route.indexOf("requireAdminAccess")).toBeGreaterThan(route.indexOf("readBeforeGate"));
    expect(route.indexOf("requireAdminAccess")).toBeLessThan(route.indexOf("memberRecordFrom("));
  });

  it("shows the balance only to someone who can read money", () => {
    expect(panel).toMatch(/can\(["']money:read["']\)/);
  });

  it("leads with the ways to reach them", () => {
    expect(panel).toMatch(/AppContactActions/);
  });
});
