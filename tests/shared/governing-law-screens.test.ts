/**
 * What 6.1b shows (docs/spec-fund-routing.md §3.2): the transfer sheet's reserve
 * line, the one-time preset suggestion, and the import's `governing_law`.
 */
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { lawLabel, presetSuggestionFor, reserveTransferLine } from "#core/shared/law/governing-law";
import { governingLawFill } from "../../scripts/lib/governing-import";

describe("Reserve → Operating transfer line", () => {
  it("cites § 718.112(2)(f)3 for a Chapter 718 community such as 1033", () => {
    const note = reserveTransferLine("fl_718", "reserve", "operating");
    expect(note?.citation).toBe("§ 718.112(2)(f)3");
    expect(note?.line).toContain("§ 718.112(2)(f)3");
    expect(lawLabel("fl_718")).toBe("Florida · Condominium (Chapter 718)");
  });
  it("is mounted in the propose sheet with the two funds' kinds", () => {
    const sheet = readFileSync("app/components/Funds/FundTransfers.vue", "utf8");
    expect(sheet).toContain('<LawReserveTransferNote :org-id="orgId" :from-kind="kindOf(draft.from)" :to-kind="kindOf(draft.to)" />');
  });
  it("cites § 720.303(6)(h) for Chapter 720, and says nothing otherwise", () => {
    expect(reserveTransferLine("fl_720", "reserve", "operating")?.citation).toBe("§ 720.303(6)(h)");
    expect(reserveTransferLine("fl_718", "operating", "reserve")).toBeNull();
    expect(reserveTransferLine("fl_718", "reserve", "special_assessment")).toBeNull();
    for (const law of ["fl_719", "other", null] as const) expect(reserveTransferLine(law, "reserve", "operating")).toBeNull();
  });
});

describe("presetSuggestionFor", () => {
  it("offers nothing when the preset is already in use, or the law is only derived", () => {
    expect(presetSuggestionFor({ governing_law: "fl_718", collection_rules_preset: "fl_condo" })).toBeNull();
    expect(presetSuggestionFor({ state: "FL", regime: "condominium" })).toBeNull();
    expect(presetSuggestionFor({ governing_law: "fl_718" })).toBe("fl_condo");
  });
});

describe("the governing-documents import's governing_law", () => {
  const planned = { state: "FL", regime: "condominium" };
  it("sets it for a Florida condominium or HOA only while it is empty", () => {
    expect(governingLawFill({ governing_law: null }, planned)).toEqual({ governing_law: "fl_718" });
    expect(governingLawFill({ governing_law: null }, { state: "FL", regime: "hoa" })).toEqual({ governing_law: "fl_720" });
    expect(governingLawFill({ governing_law: "fl_720" }, planned)).toBeNull();
  });
  it("leaves it alone for a co-op, another state, or before the field exists", () => {
    expect(governingLawFill({ governing_law: null }, { state: "FL", regime: "coop" })).toBeNull();
    expect(governingLawFill({ governing_law: null, state: "GA" }, planned)).toBeNull();
    expect(governingLawFill({}, planned)).toBeNull();
  });
});
