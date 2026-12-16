/**
 * The phone line screens' plain words (docs/spec-phone-line.md §3, §14), as the
 * pure functions in usePhoneLine.ts: which screen a state is, dates in words,
 * the time zone's name, and a call's line.
 */
import { describe, expect, it } from "vitest";
import { callLine, callersHear, clock, dayWords, nextFirstWords, notYoursLine, phoneScreen, seatLabel, zoneWords } from "../../core/app/composables/usePhoneLine";
import type { PhoneCall, PhoneState } from "../../core/shared/phone/types";

const line = (state: string) => ({ state, number: "+15105550142" }) as any;
const s = (over: Partial<PhoneState>): PhoneState => ({ configured: true, demo: false, addons: { phone_line: true, phone_voice: false }, line: line("active"), entries: [], usage: null, ...over }) as PhoneState;
const off = { phone_line: false, phone_voice: false };

describe("phoneScreen: one screen per state (§14.2)", () => {
  it.each([
    ["nothing read yet", null, false, "loading"],
    ["the read failed", null, true, "failed"],
    ["off, never had a number", s({ addons: off, line: null }), false, "off_new"],
    ["off, demo", s({ addons: off, line: null, demo: true }), false, "off_demo"],
    ["off, number held", s({ addons: off, line: line("suspended") }), false, "off_held"],
    ["off, number gone", s({ addons: off, line: line("released") }), false, "off_gone"],
    ["on, server not set up", s({ configured: false, line: null }), false, "not_ready"],
    ["on, no number", s({ line: null }), false, "no_number"],
    ["on, pending", s({ line: line("pending") }), false, "pending"],
    ["on, suspended", s({ line: line("suspended") }), false, "suspended"],
    ["on, released", s({ line: line("released") }), false, "released"],
    ["on, active", s({}), false, "active"],
  ] as const)("%s", (_n, state, failed, want) => {
    expect(phoneScreen(state as PhoneState | null, failed)).toBe(want);
  });
});

describe("words", () => {
  it("dates read as words without moving a day", () => {
    expect(dayWords("2027-01-15")).toBe("January 15");
    expect(dayWords("2027-01-05T00:00:00.000Z")).toBe("January 5");
    expect(dayWords(null)).toBe("");
    expect(nextFirstWords("2026-12")).toBe("January 1");
    expect(nextFirstWords("2026-03")).toBe("April 1");
    expect(nextFirstWords(null)).toBe("the 1st");
  });

  it("the community's zone is named without 'Time'", () => {
    expect(zoneWords("America/New_York")).toBe("Eastern");
    expect(zoneWords("America/Los_Angeles")).toBe("Pacific");
    expect(zoneWords("Not/AZone")).toBe("Not/AZone");
  });

  it("what callers hear", () => {
    expect(callersHear("the board president")).toBe("For the board president, press 1.");
    expect(seatLabel("vice_president")).toBe("the board vice president");
    expect(clock(42)).toBe("0:42");
    expect(clock(125)).toBe("2:05");
  });

  const call = (over: Partial<PhoneCall>): PhoneCall => ({ id: "c", at: "x", from: "f", outcome: "missed", label: null, duration: null, voicemail: null, ...over });
  it("a call's line", () => {
    expect(callLine(call({ outcome: "answered", label: "the board president", duration: 240 }))).toBe("Answered · the board president · 4 min");
    expect(callLine(call({ outcome: "answered", duration: 20 }))).toBe("Answered · 1 min");
    expect(callLine(call({ outcome: "blocked" }))).toBe("Missed · monthly limit reached");
  });

  it("someone else's voicemail names whose it is", () => {
    const vm = (forName: string | null, message: any) => call({ outcome: "voicemail", voicemail: { duration: 5, heardAt: null, forName, message } });
    expect(notYoursLine(vm("Ana Ruiz", null))).toBe("For Ana Ruiz. Only they can hear it.");
    expect(notYoursLine(vm("Ana Ruiz", { transcript: null, status: "pending" }))).toBeNull();
    expect(notYoursLine(call({}))).toBeNull();
  });
});
