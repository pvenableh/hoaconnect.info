import { describe, expect, it } from "vitest";
import {
  GOVERNING_LAWS,
  LAW_KINDS,
  PICKER_STATUTES,
  US_STATES,
  developerStillInControl,
  fieldsToPicker,
  lawLabel,
  lawOf,
  lawTurnsOn,
  pickerToFields,
  rulesLawOf,
  statuteUpdate,
  type GoverningLaw,
} from "#core/shared/law/governing-law";

describe("pickerToFields", () => {
  it("maps Florida + each kind to its chapter", () => {
    expect(pickerToFields({ state: "FL", kind: "condominium" })).toEqual({
      ok: true,
      fields: { state: "FL", regime: "condominium", governing_law: "fl_718", governing_statute: "Fla. Stat. ch. 718", governing_law_detail: {} },
    });
    const hoa = pickerToFields({ state: "fl", kind: "hoa", turnedOver: false });
    expect(hoa).toEqual({
      ok: true,
      fields: { state: "FL", regime: "hoa", governing_law: "fl_720", governing_statute: "Fla. Stat. ch. 720", governing_law_detail: { turned_over: false } },
    });
    const coop = pickerToFields({ state: "FL", kind: "coop" });
    expect(coop.ok && coop.fields.governing_law).toBe("fl_719");
  });

  it("any other state is `other`, with no statute line and no turned-over answer", () => {
    expect(pickerToFields({ state: "GA", kind: "hoa", turnedOver: true })).toEqual({
      ok: true,
      fields: { state: "GA", regime: "hoa", governing_law: "other", governing_statute: null, governing_law_detail: {} },
    });
  });

  it("keeps turned-over only for Chapter 720", () => {
    const condo = pickerToFields({ state: "FL", kind: "condominium", turnedOver: false });
    expect(condo.ok && condo.fields.governing_law_detail).toEqual({});
  });

  it("refuses an unknown state or kind", () => {
    expect(pickerToFields({ state: "ZZ", kind: "hoa" })).toEqual({ ok: false, reason: "unknown_state" });
    expect(pickerToFields({ state: "Florida", kind: "hoa" })).toEqual({ ok: false, reason: "unknown_state" });
    expect(pickerToFields({ state: "FL", kind: "townhome" })).toEqual({ ok: false, reason: "unknown_kind" });
  });

  it("lists the 50 states and DC", () => {
    expect(US_STATES).toHaveLength(51);
    expect(new Set(US_STATES.map((s) => s.code)).size).toBe(51);
  });
});

describe("fieldsToPicker (both ways)", () => {
  it("round-trips every state and kind", () => {
    for (const { code } of US_STATES) {
      for (const kind of LAW_KINDS) {
        for (const turnedOver of [true, false, null]) {
          const r = pickerToFields({ state: code, kind, turnedOver });
          if (!r.ok) throw new Error("refused");
          const back = fieldsToPicker(r.fields);
          expect(back.state).toBe(code);
          expect(back.kind).toBe(kind);
          expect(back.turnedOver).toBe(r.fields.governing_law === "fl_720" ? turnedOver : null);
        }
      }
    }
  });

  it("the field wins over a stale state or regime for Florida laws", () => {
    expect(fieldsToPicker({ governing_law: "fl_718", state: "ga", regime: "hoa" })).toEqual({ state: "FL", kind: "condominium", turnedOver: null });
  });

  it("prefills from state and regime when the law is not set", () => {
    expect(fieldsToPicker({ state: "fl", regime: "condominium" })).toEqual({ state: "FL", kind: "condominium", turnedOver: null });
    expect(fieldsToPicker({})).toEqual({ state: null, kind: null, turnedOver: null });
  });
});

describe("statuteUpdate", () => {
  it("writes when empty or written by the picker before; keeps an imported line", () => {
    expect(statuteUpdate(null, "Fla. Stat. ch. 718")).toEqual({ write: true, value: "Fla. Stat. ch. 718" });
    expect(statuteUpdate("Fla. Stat. ch. 718", "Fla. Stat. ch. 720")).toEqual({ write: true, value: "Fla. Stat. ch. 720" });
    expect(statuteUpdate("Fla. Stat. ch. 720", null)).toEqual({ write: true, value: null });
    expect(statuteUpdate("Fla. Stat. ch. 718", "Fla. Stat. ch. 718")).toEqual({ write: false });
    expect(statuteUpdate("Florida Condominium Act, Ch. 718 (1977)", "Fla. Stat. ch. 718")).toEqual({ write: false });
    expect(statuteUpdate("", null)).toEqual({ write: false });
    expect(PICKER_STATUTES).toHaveLength(3);
  });
});

describe("lawOf and rulesLawOf", () => {
  it("reads the field", () => {
    expect(lawOf({ governing_law: "fl_720" })).toEqual({ law: "fl_720", derived: false });
    expect(rulesLawOf({ governing_law: "fl_720" })).toBe("fl_720");
  });

  it("derives from state + regime for display only, never for rules", () => {
    expect(lawOf({ state: "FL", regime: "condominium" })).toEqual({ law: "fl_718", derived: true });
    expect(lawOf({ state: "TX", regime: "hoa" })).toEqual({ law: "other", derived: true });
    expect(rulesLawOf({ state: "FL", regime: "condominium" })).toBeNull();
    expect(lawOf({ state: "FL" })).toEqual({ law: null, derived: false });
    expect(rulesLawOf({ governing_law: "bogus" })).toBeNull();
  });
});

describe("lawLabel", () => {
  it("names each law", () => {
    expect(lawLabel("fl_718")).toBe("Florida · Condominium (Chapter 718)");
    expect(lawLabel("fl_720")).toBe("Florida · Homeowners' association (Chapter 720)");
    expect(lawLabel("fl_719")).toBe("Florida · Cooperative (Chapter 719)");
    expect(lawLabel("other", { state: "GA", regime: "hoa" })).toBe("Georgia · Homeowners' association");
    expect(lawLabel("other")).toBe("Another state");
    expect(lawLabel(null)).toBe("Not set");
  });
});

describe("lawTurnsOn (§3.2)", () => {
  it("A for every law, never the two-payment switch, restricted first always on", () => {
    for (const law of [...GOVERNING_LAWS, null] as Array<GoverningLaw | null>) {
      const r = lawTurnsOn(law);
      expect(r.fundRoutingDefault).toBe("routed_or_sweep");
      expect(r.twoPaymentSwitch).toBe(false);
      expect(r.restrictedFirst.on).toBe(true);
    }
  });

  it("Chapter 718: reserve vote line, reserve expected hint, fl_condo suggestion, cited", () => {
    const r = lawTurnsOn("fl_718");
    expect(r.rulesApplied).toBe(true);
    expect(r.restrictedFirst.citation).toBe("§ 718.111(14)");
    expect(r.reserveToOperating).toMatchObject({ citation: "§ 718.112(2)(f)3", needsDocument: true });
    expect(r.reserveToOperating?.line).toContain("majority of all voting interests");
    expect(r.reserveExpected?.line).toBe("Chapter 718 budgets must include reserve accounts (§ 718.112(2)(f)2.a).");
    expect(r.lateFeePreset).toBe("fl_condo");
    expect(r.asksTurnedOver).toBe(false);
  });

  it("Chapter 720: quorum vote line, no reserve hint, fl_hoa suggestion, asks about turnover", () => {
    const r = lawTurnsOn("fl_720");
    expect(r.reserveToOperating).toMatchObject({ citation: "§ 720.303(6)(h)", needsDocument: true });
    expect(r.reserveToOperating?.line).toContain("a majority vote at a meeting with a quorum");
    expect(r.reserveExpected).toBeNull();
    expect(r.lateFeePreset).toBe("fl_hoa");
    expect(r.asksTurnedOver).toBe(true);
    expect(r.notTurnedOverLine?.citation).toBe("§ 720.303(8)(a)");
  });

  it("Chapter 719, other and unset apply no state rules", () => {
    for (const law of ["fl_719", "other", null] as const) {
      const r = lawTurnsOn(law);
      expect(r.rulesApplied).toBe(false);
      expect(r.reserveToOperating).toBeNull();
      expect(r.reserveExpected).toBeNull();
      expect(r.lateFeePreset).toBeNull();
      expect(r.asksTurnedOver).toBe(false);
    }
    expect(lawTurnsOn("fl_719").noRulesLine).toBe("We don't apply Chapter 719's rules yet.");
    expect(lawTurnsOn("other").noRulesLine).toBeTruthy();
    expect(lawTurnsOn(null).noRulesLine).toBeNull();
  });
});

describe("developerStillInControl (N-3)", () => {
  it("only a 720 community that answered No", () => {
    expect(developerStillInControl({ governing_law: "fl_720", governing_law_detail: { turned_over: false } })).toBe(true);
    expect(developerStillInControl({ governing_law: "fl_720", governing_law_detail: { turned_over: true } })).toBe(false);
    expect(developerStillInControl({ governing_law: "fl_720", governing_law_detail: null })).toBe(false);
    expect(developerStillInControl({ governing_law: "fl_718", governing_law_detail: { turned_over: false } })).toBe(false);
  });
});

