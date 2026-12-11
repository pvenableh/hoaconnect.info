/**
 * What a resident may read of other people (scripts/lib/member-privacy-perms.ts,
 * applied by scripts/setup-directus-permissions.ts).
 */
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";
import { DIRECTORY_FIELDS, MY_HOUSEHOLD_ROWS, MY_UNIT_ROWS, OWN_MEMBER_ROWS, PUBLISHED_DOCUMENTS } from "../../scripts/lib/member-privacy-perms";

const script = readFileSync(resolve(process.cwd(), "scripts/setup-directus-permissions.ts"), "utf8");

describe("the resident privacy rules", () => {
  it("the directory carries no contact details, balances or household records", () => {
    for (const f of ["email", "phone", "mailing_address", "outstanding_balance", "total_payments", "payment_status", "vehicles", "pets", "*"]) {
      expect(DIRECTORY_FIELDS, f).not.toContain(f);
    }
    expect(DIRECTORY_FIELDS).toEqual(expect.arrayContaining(["id", "user", "organization", "first_name", "last_name", "units"]));
  });

  it("own rows are the caller's own, units, vehicles and pets their household's, documents published only", () => {
    expect(OWN_MEMBER_ROWS).toEqual({ user: { _eq: "$CURRENT_USER" } });
    expect(MY_HOUSEHOLD_ROWS._or).toHaveLength(2);
    expect(MY_HOUSEHOLD_ROWS._or[1]).toEqual({ unit_id: MY_UNIT_ROWS });
    expect(JSON.stringify(MY_HOUSEHOLD_ROWS)).not.toContain("organization");
    expect(JSON.stringify(PUBLISHED_DOCUMENTS)).toContain('"status":{"_eq":"published"}');
  });

  it("the setup script writes the own-record rule before it narrows the directory", () => {
    const own = script.indexOf("await ownRecordPolicy(auditMode)");
    expect(own).toBeGreaterThan(-1);
    expect(own).toBeLessThan(script.indexOf("for (const role of rolesToProcess) {\n      console.log"));
  });
});
