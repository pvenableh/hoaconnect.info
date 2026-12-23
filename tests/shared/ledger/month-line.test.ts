import { describe, expect, it } from "vitest";
import { monthLine } from "../../../core/shared/ledger/close/month-line";

const base = { today: "2026-12-05", booksStartPeriod: "2026-01", viewerCanCheck: true };
const m = (period: string, state: "open" | "checked" | "signed_off", toLookAt = 0) => ({ period, state, toLookAt });

describe("monthLine", () => {
  it("says November agrees, and offers the checker the button", () => {
    const l = monthLine({ ...base, months: [m("2026-10", "signed_off"), m("2026-11", "open")] })!;
    expect(l.text).toBe("November agrees with the bank. Mark it checked.");
    expect(l.canMarkChecked).toBe(true);
  });
  it("leaves the button out for anyone who cannot check", () => {
    const l = monthLine({ ...base, viewerCanCheck: false, months: [m("2026-10", "signed_off"), m("2026-11", "open")] })!;
    expect(l.text).toBe("November agrees with the bank.");
    expect(l.canMarkChecked).toBe(false);
  });
  it("counts the things to look at", () => {
    expect(monthLine({ ...base, months: [m("2026-10", "signed_off"), m("2026-11", "open", 3)] })!.text).toBe("November: 3 things to look at");
    expect(monthLine({ ...base, months: [m("2026-10", "signed_off"), m("2026-11", "open", 1)] })!.text).toBe("November: 1 thing to look at");
  });
  it("waits for the second person after a check", () => {
    expect(monthLine({ ...base, months: [m("2026-10", "signed_off"), m("2026-11", "checked")] })!.text).toBe("November is checked. Waiting for a second person to sign it off.");
  });
  it("names several months behind", () => {
    expect(monthLine({ ...base, months: [m("2026-09", "signed_off")] })!.text).toBe("October and November are not checked yet.");
    expect(monthLine({ ...base, months: [m("2026-08", "signed_off")] })!.text).toBe("September, October and November are not checked yet.");
    expect(monthLine({ ...base, months: [m("2026-05", "signed_off")] })!.text).toBe("June to November are not checked yet.");
  });
  it("says signed off when nothing is behind, and says nothing before any month has ended", () => {
    expect(monthLine({ ...base, months: [m("2026-11", "signed_off")] })!.text).toBe("November is signed off.");
    expect(monthLine({ ...base, booksStartPeriod: "2026-12", months: [] })).toBeNull();
  });
  it("starts at the books start month", () => {
    expect(monthLine({ ...base, booksStartPeriod: "2026-11", months: [] })!.text).toBe("November agrees with the bank. Mark it checked.");
  });
  it("uses no accounting words", () => {
    for (const months of [[m("2026-11", "open", 2)], [m("2026-11", "checked")], []]) {
      const t = (monthLine({ ...base, months })?.text ?? "").toLowerCase();
      for (const w of ["debit", "credit", "journal", "reconcil"]) expect(t).not.toContain(w);
    }
  });
});

describe("monthLine with a month waiting for sign-off (walk #13, #14)", () => {
  const m = (period: string, state: "open" | "checked" | "signed_off") => ({ period, state, toLookAt: 0 });
  it("does not call a checked month 'not checked yet'", () => {
    const l = monthLine({ today: "2026-12-05", booksStartPeriod: "2026-01", viewerCanCheck: false, months: [m("2026-10", "signed_off"), m("2026-11", "checked")] });
    expect(l!.text).toBe("November is checked. Waiting for a second person to sign it off.");
    const two = monthLine({ today: "2026-12-05", booksStartPeriod: "2026-01", viewerCanCheck: false, months: [m("2026-09", "signed_off"), m("2026-10", "checked"), m("2026-11", "open")] });
    expect(two!.text).toBe("November is not checked yet. October is checked and waiting for a second person to sign off.");
  });
  it("tells a board member who can sign off that the month waits for them", () => {
    const l = monthLine({ today: "2026-12-05", booksStartPeriod: "2026-01", viewerCanCheck: false, viewerCanSignOff: true, months: [m("2026-10", "signed_off"), m("2026-11", "checked")] });
    expect(l!.text).toContain("You can sign it off if you did not check it.");
  });
});
