import { describe, expect, it } from "vitest";
import { AI_TOKEN_ONLY_FIELDS, aiShutFields } from "../../core/shared/roles/ai-token-fields";

const LEARNER = ["bank_learner_ai", "bank_learner_ai_cap"];

describe("aiShutFields", () => {
  it("keeps every AI setting out of member and manager rules", () => {
    for (const role of ["HOA Member", "Property Manager", "Platform Support"]) {
      for (const action of ["create", "read", "update", "share"]) {
        expect(aiShutFields("hoa_organizations", role, action)).toEqual(["ai_access", "ai_improve_opt_in", ...LEARNER]);
        expect(aiShutFields("hoa_members", role, action)).toEqual(["ai_access"]);
      }
    }
  });

  it("lets the HOA Admin read the opt-out, and nothing else (the payee assistant's setting is by route)", () => {
    expect(aiShutFields("hoa_organizations", "HOA Admin", "read")).toEqual(["ai_access", ...LEARNER]);
    expect(aiShutFields("hoa_organizations", "HOA Admin", "update")).toEqual(["ai_access", "ai_improve_opt_in", ...LEARNER]);
    expect(aiShutFields("hoa_members", "HOA Admin", "read")).toEqual(["ai_access"]);
  });

  it("leaves other collections and delete alone", () => {
    expect(aiShutFields("hoa_units", "HOA Member", "read")).toEqual([]);
    expect(aiShutFields("hoa_organizations", "HOA Member", "delete")).toEqual([]);
  });

  it("covers both policy fields and the opt-out", () => {
    expect(Object.keys(AI_TOKEN_ONLY_FIELDS).sort()).toEqual(["hoa_members", "hoa_organizations"]);
  });
});
