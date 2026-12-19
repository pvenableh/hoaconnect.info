/**
 * Organization › General in the settings shape (docs/plan-ux-rollout.md W12.1):
 * each row's summary, and a group's sheet writes only its own changed fields.
 */
import { describe, it, expect } from "vitest";
import { readFileSync } from "node:fs";
import {
  addressLine,
  orgGeneralForm,
  orgGeneralPatch,
  orgGeneralSummary,
  ORG_GENERAL_FIELDS,
} from "../../core/shared/settings/org-general";

const org = {
  id: "o1",
  name: "Harborview Lofts",
  legal_name: "Harborview Lofts Condominium Association",
  type: "residential",
  email: "board@harborview.test",
  phone: "",
  street_address: "12 Elm St",
  city: "Springfield",
  state: "IL",
  zip: "62704",
  fiscal_year_start_month: 7,
};

describe("orgGeneralSummary", () => {
  const f = orgGeneralForm(org);
  it("says what is on file", () => {
    expect(orgGeneralSummary("identity", f)).toBe("Harborview Lofts Condominium Association · Residential");
    expect(orgGeneralSummary("contact", f)).toBe("board@harborview.test");
    expect(orgGeneralSummary("address", f)).toBe("12 Elm St, Springfield, IL 62704");
    expect(orgGeneralSummary("fiscal", f)).toBe("Starts in July");
  });
  it("says what is missing", () => {
    const blank = orgGeneralForm({});
    expect(orgGeneralSummary("identity", blank)).toBe("No legal name · No property type");
    expect(orgGeneralSummary("contact", blank)).toBe("No email or phone");
    expect(orgGeneralSummary("address", blank)).toBe("No address");
    expect(orgGeneralSummary("fiscal", blank)).toBe("Starts in January");
  });
  it("joins a partial address without stray commas", () => {
    expect(addressLine({ street_address: "", city: "Springfield", state: "", zip: "62704" })).toBe("Springfield, 62704");
  });
});

describe("orgGeneralPatch", () => {
  it("is empty when nothing in the group changed", () => {
    expect(orgGeneralPatch("contact", orgGeneralForm(org), org)).toEqual({});
  });
  it("writes only the changed fields of its own group", () => {
    const f = { ...orgGeneralForm(org), phone: "555-0100", city: "Elsewhere" };
    expect(orgGeneralPatch("contact", f, org)).toEqual({ phone: "555-0100" });
    expect(orgGeneralPatch("address", f, org)).toEqual({ city: "Elsewhere" });
    expect(orgGeneralPatch("identity", f, org)).toEqual({});
  });
  it("a cleared property type is null", () => {
    expect(orgGeneralPatch("identity", { ...orgGeneralForm(org), type: "" }, org)).toEqual({ type: null });
  });
  it("no field belongs to two groups", () => {
    const all = Object.values(ORG_GENERAL_FIELDS).flat();
    expect(new Set(all).size).toBe(all.length);
  });
});

describe("the settings shape in the source", () => {
  it("the hub draws grouped rows, not a grid of cards", () => {
    const hub = readFileSync("app/components/Admin/SectionHub.vue", "utf8");
    expect(hub).toContain("<AppGroupedList");
    expect(hub).toContain("<AppGroupedRow");
    expect(hub).not.toMatch(/class="ios-card stagger-item/);
  });
  it("General opens a sheet per group and keeps its switches inline", () => {
    const src = readFileSync("app/components/Settings/OrganizationInfoForm.vue", "utf8");
    for (const g of ["identity", "contact", "address", "fiscal"]) expect(src).toContain(`open('${g}')`);
    expect(src).toContain("<AppBottomSheet");
    expect(src.match(/<AppSwitch/g)?.length).toBe(2);
  });
  it("on a phone Organization shows one section with Settings to go back", () => {
    const src = readFileSync("app/components/pages/SettingsOrganizationPage.vue", "utf8");
    // Also hidden on Features, Payment setup and Billing, which open as pages of their own.
    expect(src).toMatch(/<AppTabLine\s+v-if="!phone && !standalone"/);
    expect(src).toContain("back-label=\"phone ? 'Settings' : undefined\"");
  });
});
