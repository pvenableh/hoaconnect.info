import { describe, expect, it } from "vitest";
import { STRONG_SCORE, connectErrorText, isNotConnected, matchLabel, qboOff, reasonOf, runSummary, triggerLabel } from "~/components/QuickBooks/quickbooks";

const err = (statusCode: number, reason?: string) => ({ statusCode, data: reason ? { reason } : undefined });

describe("qboOff", () => {
  it("reads the missing schema as a calm state", () => {
    expect(qboOff(err(409, "quickbooks_not_available"))).toBe("schema");
  });
  it("reads a 404 as below Track or not for this person", () => {
    expect(qboOff(err(404))).toBe("level");
  });
  it("leaves real failures and other 409s alone", () => {
    expect(qboOff(err(409, "sync_running"))).toBeNull();
    expect(qboOff(err(500))).toBeNull();
    expect(qboOff(err(503, "not_configured"))).toBeNull();
    expect(qboOff(new Error("boom"))).toBeNull();
  });
  it("finds the reason one level down, as $fetch nests it", () => {
    expect(reasonOf({ status: 503, data: { data: { reason: "not_configured" } } })).toBe("not_configured");
  });
});

describe("isNotConnected", () => {
  it("is the 409 not_connected only", () => {
    expect(isNotConnected(err(409, "not_connected"))).toBe(true);
    expect(isNotConnected(err(404, "not_connected"))).toBe(false);
    expect(isNotConnected(err(409, "already_connected"))).toBe(false);
  });
});

describe("connectErrorText", () => {
  it("says every callback reason in our words, never Intuit's", () => {
    for (const r of ["access_denied", "forbidden", "missing_code", "exchange_failed", "company_unreadable", "not_saved", "quickbooks_not_available"]) {
      expect(connectErrorText(r)).toMatch(/^[A-Z]/);
    }
    expect(connectErrorText("access_denied")).toContain("cancelled");
  });
  it("falls back for a reason it does not know, without echoing it", () => {
    const t = connectErrorText("<script>x</script>");
    expect(t).not.toContain("script");
  });
});

describe("summaries", () => {
  it("names what a pass did", () => {
    expect(runSummary({ created: 3, updated: 1, voided: 0, held: 2 })).toBe("3 added, 1 updated, 2 waiting on matching");
    expect(runSummary(null)).toBe("Nothing changed");
  });
  it("labels a match and a trigger", () => {
    expect(matchLabel("4B", "Pat Lee")).toBe("Unit 4B, Pat Lee");
    expect(matchLabel(null, null)).toBe("Not matched");
    expect(triggerLabel("manual")).toBe("Sync now");
    expect(triggerLabel(null)).toBe("Sync");
  });
  it("calls a unit-number or address match strong (the matcher's 90 and 80), a name match not", () => {
    expect(STRONG_SCORE).toBe(80);
  });
});
