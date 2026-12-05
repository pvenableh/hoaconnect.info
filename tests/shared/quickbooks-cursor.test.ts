import { describe, expect, it } from "vitest";
import { advance, BACKFILL_ORDER, changePlan, nextBackfillQuery, startCursor } from "#core/shared/quickbooks/cursor";

describe("backfill order and paging", () => {
  it("starts at CompanyInfo and walks the spec order", () => {
    let c = startCursor();
    const seen: string[] = [];
    while (c) {
      seen.push(c.entity);
      c = advance(c, 3) as typeof c; // short pages: one per entity
    }
    expect(seen).toEqual([...BACKFILL_ORDER]);
  });
  it("a full page stays on the entity and moves the start position", () => {
    const c = advance({ entity: "Customer", startPosition: 1 }, 1000);
    expect(c).toEqual({ entity: "Customer", startPosition: 1001 });
    expect(advance(c!, 40)).toEqual({ entity: "Invoice", startPosition: 1 });
  });
  it("CompanyInfo is one page whatever it returns", () => {
    expect(advance({ entity: "CompanyInfo", startPosition: 1 }, 1000)).toEqual({ entity: "Class", startPosition: 1 });
  });
  it("finishing the last entity ends the backfill; a done cursor yields no query", () => {
    expect(advance({ entity: "Payment", startPosition: 2001 }, 12)).toBeNull();
    expect(nextBackfillQuery(null, null)).toBeNull();
  });
  it("resume: the query comes from the saved cursor", () => {
    expect(nextBackfillQuery({ entity: "Customer", startPosition: 1001 }, null)).toEqual({
      entity: "Customer",
      query: "select * from Customer where Active IN (true, false) order by Id startposition 1001 maxresults 1000",
      startPosition: 1001,
    });
  });
  it("the cutover filters dated entities only", () => {
    expect(nextBackfillQuery({ entity: "Invoice", startPosition: 1 }, "2026-12-04")!.query).toBe(
      "select * from Invoice where TxnDate >= '2026-12-04' order by Id startposition 1 maxresults 1000",
    );
    expect(nextBackfillQuery({ entity: "Invoice", startPosition: 1 }, null)!.query).not.toContain("TxnDate");
    expect(nextBackfillQuery({ entity: "Class", startPosition: 1 }, "2026-12-04")!.query).not.toContain("TxnDate");
    expect(nextBackfillQuery({ entity: "CompanyInfo", startPosition: 1 }, null)!.query).toBe("select * from CompanyInfo startposition 1 maxresults 1000");
  });
});

describe("changePlan", () => {
  const now = new Date("2026-12-05T00:00:00.000Z");
  it("CDC within 29 days", () => {
    expect(changePlan("2026-11-06T00:00:00.000Z", now)).toEqual({ kind: "cdc", since: "2026-11-06T00:00:00.000Z" });
    expect(changePlan(new Date("2026-12-04T00:00:00.000Z"), now).kind).toBe("cdc");
  });
  it("reconcile past 29 days, or with no cursor", () => {
    expect(changePlan("2026-11-05T23:59:59.000Z", now)).toEqual({ kind: "reconcile" });
    expect(changePlan(null, now)).toEqual({ kind: "reconcile" });
    expect(changePlan("not a date", now)).toEqual({ kind: "reconcile" });
  });
});
