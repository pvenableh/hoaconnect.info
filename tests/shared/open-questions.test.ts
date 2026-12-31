/**
 * Questions about past finances, pure rules (docs/plan-finance-open-questions.md
 * §2, §6): the state changes, who may answer, who a question waits on, who can
 * be asked, and each role against each action.
 */
import { describe, expect, it } from "vitest";
import {
  answerAs, askGroupOf, askGroups, mayAnswer, mayRead, MAX_ANSWER, MAX_QUESTION, MAX_QUESTION_ROWS, MAX_ROW_TEXT, questionRowText, questionVersion,
  QUESTION_STATES, rowTextDay, stateRefusal, waitsForMe, waitsOn, type AskCandidate,
} from "#core/shared/bank/open-questions";
import { pastBooksAccess } from "#core/shared/bank/past-access";
import { canGrantHelpers, MANAGER_PAST_HELPERS_KEY } from "#core/shared/bank/past-helpers";
import { capabilitiesFor, type Actor } from "#core/shared/permissions";

it("limits", () => {
  expect([MAX_QUESTION, MAX_ANSWER, MAX_QUESTION_ROWS]).toEqual([2000, 4000, 100]);
});

describe("state changes", () => {
  it("every allowed and refused change", () => {
    const table = QUESTION_STATES.flatMap((s) => [
      [s, "answer", undefined],
      [s, "pass", undefined],
      [s, "close", undefined],
      [s, "close", "Found it"],
    ] as const).map(([state, action, note]) => [state, action, note ?? "", stateRefusal(state, action, note)]);
    expect(table).toEqual([
      ["open", "answer", "", null],
      ["open", "pass", "", null],
      ["open", "close", "", "note_required"],
      ["open", "close", "Found it", null],
      ["answered", "answer", "", null],
      ["answered", "pass", "", "answered"],
      ["answered", "close", "", null],
      ["answered", "close", "Found it", null],
      ["closed", "answer", "", "closed"],
      ["closed", "pass", "", "closed"],
      ["closed", "close", "", "closed"],
      ["closed", "close", "Found it", "closed"],
    ]);
    expect(stateRefusal("open", "close", "   ")).toBe("note_required");
  });

  it("who a question waits on", () => {
    expect(QUESTION_STATES.map(waitsOn)).toEqual(["person", "askers", null]);
    const me = { isAsked: true, askedByMe: true, canAsk: true };
    expect(QUESTION_STATES.map((state) => waitsForMe({ ...me, state }))).toEqual([true, true, false]);
    expect(waitsForMe({ state: "open", isAsked: false, askedByMe: true, canAsk: true })).toBe(false);
    expect(waitsForMe({ state: "answered", isAsked: true, askedByMe: false, canAsk: true })).toBe(false);
    expect(waitsForMe({ state: "answered", isAsked: false, askedByMe: true, canAsk: false })).toBe(false);
    // Whoever asked has gone: it waits for all who can close it, and only once answered.
    const gone = { isAsked: false, askedByMe: false, askerGone: true, canAsk: true };
    expect(QUESTION_STATES.map((state) => waitsForMe({ ...gone, state }))).toEqual([false, true, false]);
    expect(waitsForMe({ ...gone, state: "answered", canAsk: false })).toBe(false);
  });

  it("the version changes with the state, the person and the answer", () => {
    const base = { state: "open", askedMember: "m1", answeredAt: null };
    const v = questionVersion(base);
    expect(questionVersion({ ...base, askedMember: "m2" })).not.toBe(v);
    expect(questionVersion({ ...base, state: "answered", answeredAt: "2026-12-31T12:00:00Z" })).not.toBe(v);
    // The same moment written two ways is the same answer.
    expect(questionVersion({ ...base, answeredAt: "2026-12-31T12:00:00.000Z" })).toBe(questionVersion({ ...base, answeredAt: "2026-12-31T12:00:00Z" }));
  });
});

describe("who may answer", () => {
  const ok = { userId: "u1", askedUser: "u1", askedMember: { status: "active", user: "u1" }, canNote: true };
  it("the person asked, still active with that login, who can open Past Years", () => {
    expect(mayAnswer(ok)).toBe(true);
    expect(mayAnswer({ ...ok, userId: "u2" })).toBe(false);
    expect(mayAnswer({ ...ok, askedMember: { status: "inactive", user: "u1" } })).toBe(false);
    expect(mayAnswer({ ...ok, askedMember: { status: "active", user: "u9" } })).toBe(false);
    expect(mayAnswer({ ...ok, askedMember: null })).toBe(false);
    expect(mayAnswer({ ...ok, canNote: false })).toBe(false);
    expect(mayAnswer({ ...ok, userId: "", askedUser: null })).toBe(false);
  });

  it("an asker writes down, but never over the person's own answer", () => {
    const q = { isAsked: false, canAsk: true, askedUser: "u1", answeredBy: null as string | null };
    expect(answerAs({ ...q, state: "open" })).toBe("written");
    expect(answerAs({ ...q, state: "answered", answeredBy: "u2" })).toBe("written");
    expect(answerAs({ ...q, state: "answered", answeredBy: "u1" })).toBe("their_answer");
    expect(answerAs({ ...q, state: "answered", answeredBy: "u1", isAsked: true })).toBe("self");
    expect(answerAs({ ...q, state: "open", canAsk: false })).toBeNull();
    // Their login is gone: the answer they typed is still theirs, not one to write over.
    expect(answerAs({ ...q, state: "answered", askedUser: null, answeredBy: null })).toBe("their_answer");
  });

  it("reading: everyone who reads Past Years, else only their own", () => {
    expect(mayRead({ canRead: true, userId: "u1", askedUser: "u2" })).toBe(true);
    expect(mayRead({ canRead: false, userId: "u1", askedUser: "u2" })).toBe(false);
    expect(mayRead({ canRead: false, userId: "u1", askedUser: "u1" })).toBe(true);
    expect(mayRead({ canRead: false, userId: "", askedUser: null })).toBe(false);
  });
});

/** What the gate would say, for a person described by their hats. */
function access(who: { admin?: boolean; offices?: Actor[]; manager?: boolean; bookkeeper?: boolean; helper?: boolean; managersSwitch?: boolean }) {
  const offices = who.offices ?? [];
  const caps = capabilitiesFor(offices);
  const input = { isAdmin: !!who.admin, offices, caps, modules: who.managersSwitch ? { [MANAGER_PAST_HELPERS_KEY]: true } : {} };
  return pastBooksAccess({
    isAdmin: !!who.admin,
    caps,
    bookkeeper: !!who.bookkeeper,
    helper: who.helper ? "read_note" : null,
    canGrant: canGrantHelpers({ ...input, manager: !!who.manager }),
    canAsk: canGrantHelpers({ ...input, manager: false }),
  });
}

describe("each role against each action", () => {
  const roles = {
    admin: { admin: true },
    president: { offices: ["board_president"] as Actor[] },
    treasurer: { offices: ["board_treasurer"] as Actor[] },
    secretary: { offices: ["board_secretary"] as Actor[] },
    director: { offices: ["board_member"] as Actor[] },
    vicePresident: { offices: ["board_vp"] as Actor[] },
    bookkeeper: { manager: true, bookkeeper: true },
    switchedManager: { manager: true, managersSwitch: true },
    plainManager: { manager: true },
    helper: { helper: true },
    owner: {},
  };
  it("ask, read every question, open Past Years to answer", () => {
    const rows = Object.entries(roles).map(([name, who]) => {
      const a = access(who);
      return [name, a.canAsk, a.canRead, a.canNote];
    });
    expect(rows).toEqual([
      ["admin", true, true, true],
      ["president", true, true, true],
      ["treasurer", true, true, true],
      ["secretary", true, true, true],
      ["director", false, true, true],
      ["vicePresident", false, true, true],
      ["bookkeeper", false, true, true],
      // The board's switch lets a manager grant helpers, never ask (D10).
      ["switchedManager", false, true, true],
      ["plainManager", false, false, false],
      ["helper", false, false, true],
      ["owner", false, false, false],
    ]);
    expect(access(roles.switchedManager).canGrant).toBe(true);
  });

  it("who can be picked, in three groups", () => {
    const person = (name: string, who: Parameters<typeof access>[0], over: Partial<AskCandidate> = {}): AskCandidate => ({
      memberId: name,
      userId: name,
      name,
      access: access(who),
      boardOrAdmin: !!who.admin || !!who.offices?.length,
      manager: !!who.manager,
      helperUntil: who.helper ? "2027-02-11T00:00:00Z" : null,
      ...over,
    });
    const people = [
      person("Zed", { offices: ["board_member"] }),
      person("Ada", { admin: true }),
      person("Max", { manager: true, bookkeeper: true }),
      person("Pam", { manager: true, managersSwitch: true }),
      person("Nat", { manager: true }),
      person("Mel", { manager: true, helper: true }),
      person("Bob", { helper: true }),
      person("Owen", {}),
    ];
    expect(people.map(askGroupOf)).toEqual(["board", "board", "managers", "managers", null, "helpers", "helpers", null]);
    expect(askGroups(people)).toEqual([
      { key: "board", label: "Board and admins", people: [{ memberId: "Ada", name: "Ada" }, { memberId: "Zed", name: "Zed" }] },
      { key: "managers", label: "Property managers", people: [{ memberId: "Max", name: "Max" }, { memberId: "Pam", name: "Pam" }] },
      { key: "helpers", label: "Helpers", people: [{ memberId: "Bob", name: "Bob", until: "2027-02-11T00:00:00Z" }, { memberId: "Mel", name: "Mel", until: "2027-02-11T00:00:00Z" }] },
    ]);
    expect(askGroups([])).toEqual([]);
  });
});

it("a row as it was when asked", () => {
  expect(questionRowText({ date: "2024-03-04", name: "Wire fee", amount: -45 })).toBe("Mar 4, 2024 · Wire fee · −$45.00");
  expect(questionRowText({ date: "2026-03-03", name: "ZELLE", amount: 1280 })).toBe("Mar 3, 2026 · ZELLE · +$1,280.00");
  const long = questionRowText({ date: "2026-03-03", name: "x".repeat(500), amount: -1 });
  expect(long.length).toBeLessThanOrEqual(MAX_ROW_TEXT);
  expect(long.endsWith(" · −$1.00")).toBe(true);
  // The day is read back from the words, once the row is gone.
  expect(["2024-03-04", "2027-12-31"].map((date) => rowTextDay(questionRowText({ date, name: "Fee · 2", amount: 1 })))).toEqual(["2024-03-04", "2027-12-31"]);
  expect([null, "", "Wire fee"].map(rowTextDay)).toEqual([null, null, null]);
});
