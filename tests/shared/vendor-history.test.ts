/** Where a vendor stands, what it was paid, and how it is found (core/shared/vendors/history.ts). */
import { describe, expect, it } from "vitest";
import { searchVendors } from "#core/shared/finance/vendors";
import { standingOf, totalsOf, vendorMatches } from "#core/shared/vendors/history";

describe("standingOf", () => {
  const ref = { status: "reference" };
  it("is never hired, or a price given, until a payment or a yes", () => {
    expect(standingOf(ref)).toBe("contact");
    expect(standingOf({ ...ref, records: [{ kind: "proposal", outcome: "declined" }] })).toBe("quoted");
    expect(standingOf({ ...ref, records: [{ kind: "proposal", outcome: "accepted" }] })).toBe("hired");
    expect(standingOf({ ...ref, paid: true })).toBe("hired");
    expect(standingOf({ status: "active" })).toBe("hired");
  });
});

it("totals what was paid apart from what came from them, in cents", () => {
  expect(totalsOf([{ amount: 0.1 }, { amount: 0.2 }, { amount: -459.12 }])).toEqual({ paid: 0.3, received: 459.12 });
});

it("finds a vendor by its work, who suggested it or a person there", () => {
  const v = { company: "Acme", services: "Cameras, Gates", referred_by: "Pat", people: ["Jo Lee"] };
  for (const q of ["cam", "acme gate", "pat", "jo lee", ""]) expect(vendorMatches(v, q)).toBe(true);
  expect(vendorMatches(v, "acme roof")).toBe(false);
});

it("offers a never-hired vendor on an expense only once its name is typed", () => {
  const vendors = [{ id: "a", company: "Acme", status: "active" }, { id: "b", company: "Acme Gates", status: "reference" }];
  expect(searchVendors(vendors, [], "").map((v) => v.id)).toEqual(["a"]);
  expect(searchVendors(vendors, [], "acme").map((v) => v.id)).toEqual(["a", "b"]);
});
