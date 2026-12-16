import { describe, expect, it } from "vitest";
import { entryForDigits, lowestFreeKey, resolveMenu, resolveTarget, rings, seatHolder, voicemailFor, type TargetContext } from "#core/shared/phone/menu";
import type { BoardTermRow, MemberRow, PhoneEntryRow } from "#core/shared/phone/types";

const LINE = "+15550100100";
const members: Record<string, MemberRow> = {
  ann: { id: "ann", user: "u-ann", status: "active", phone: "(212) 555-0142" },
  bob: { id: "bob", user: null, status: "active", phone: "212-555-0143" },
  cy: { id: "cy", user: "u-cy", status: "inactive", phone: "212-555-0144" },
  di: { id: "di", user: "u-di", status: "active", phone: "" },
  ed: { id: "ed", user: "u-ed", status: "active", phone: "12345" },
  self: { id: "self", user: "u-self", status: "active", phone: LINE },
  fox: { id: "fox", user: "u-fox", status: "active", phone: "+1 787 555 0145" },
};

function ctx(board: BoardTermRow[], today = "2026-06-15", lineNumber: string | null = LINE): TargetContext {
  return { board, member: (id) => members[id] ?? null, lineNumber, today };
}
const seat = (over: Partial<BoardTermRow> = {}): BoardTermRow => ({ title: "president", member: "ann", status: "published", term_start: "2026-01-01", term_end: "2026-12-31", ...over });
const entry = (over: Partial<PhoneEntryRow> = {}): PhoneEntryRow => ({ id: "e1", menu_key: 1, label: "the president", target_kind: "board_seat", board_title: "president", ...over });

describe("resolveMenu", () => {
  it("keeps active entries in key order and drops off or out-of-range keys", () => {
    const menu = resolveMenu([
      entry({ id: "c", menu_key: 3 }),
      entry({ id: "a", menu_key: 1 }),
      entry({ id: "off", menu_key: 2, active: false }),
      entry({ id: "zero", menu_key: 0 }),
      entry({ id: "ten", menu_key: 10 }),
    ]);
    expect(menu.map((e) => e.id)).toEqual(["a", "c"]);
  });
  it("lets the older entry win when two share a key", () => {
    const menu = resolveMenu([
      entry({ id: "new", menu_key: 2, date_created: "2026-05-02T00:00:00Z" }),
      entry({ id: "old", menu_key: 2, date_created: "2026-05-01T00:00:00Z" }),
    ]);
    expect(menu.map((e) => e.id)).toEqual(["old"]);
  });
  it("ignores a key whose entry is off even when a newer one on the same key is on", () => {
    const menu = resolveMenu([
      entry({ id: "old-off", menu_key: 2, active: false, date_created: "2026-05-01T00:00:00Z" }),
      entry({ id: "new-on", menu_key: 2, date_created: "2026-05-02T00:00:00Z" }),
    ]);
    expect(menu.map((e) => e.id)).toEqual(["new-on"]);
  });
});

describe("entryForDigits and lowestFreeKey", () => {
  const menu = resolveMenu([entry({ id: "a", menu_key: 1 }), entry({ id: "b", menu_key: 4 }), entry({ id: "off", menu_key: 2, active: false })]);
  it("accepts one digit of an active choice only", () => {
    expect(entryForDigits(menu, "4")?.id).toBe("b");
    expect(entryForDigits(menu, "2")).toBeNull(); // off: key not accepted
    expect(entryForDigits(menu, "9")).toBeNull();
    expect(entryForDigits(menu, "#")).toBeNull();
    expect(entryForDigits(menu, "12")).toBeNull();
    expect(entryForDigits(menu, "")).toBeNull();
    expect(entryForDigits(menu, undefined)).toBeNull();
  });
  it("finds the lowest free key", () => {
    expect(lowestFreeKey([1, 2, 4])).toBe(3);
    expect(lowestFreeKey([1, 2, 3, 4, 5, 6, 7, 8, 9])).toBeNull();
  });
});

describe("seatHolder: the term", () => {
  it("holds on its first and last day, not the day before or after", () => {
    expect(seatHolder([seat()], "president", "2026-01-01")).not.toBeNull();
    expect(seatHolder([seat()], "president", "2026-12-31")).not.toBeNull();
    expect(seatHolder([seat()], "president", "2025-12-31")).toBeNull();
    expect(seatHolder([seat()], "president", "2027-01-01")).toBeNull();
  });
  it("treats empty dates as open and ignores drafts", () => {
    expect(seatHolder([seat({ term_start: null, term_end: null })], "president", "2030-01-01")).not.toBeNull();
    expect(seatHolder([seat({ status: "draft" })], "president", "2026-06-15")).toBeNull();
  });
  it("takes the latest term_start when two hold it", () => {
    const held = seatHolder([seat({ member: "ann", term_start: "2026-01-01" }), seat({ member: "bob", term_start: "2026-03-01" })], "president", "2026-06-15");
    expect(held?.member).toBe("bob");
  });
});

describe("resolveTarget", () => {
  it("a seat rings its holder, screened, with the seat kept", () => {
    expect(resolveTarget(entry(), ctx([seat()]))).toEqual({
      reach: "ok", number: "+12125550142", memberId: "ann", boardTitle: "president", screened: true, hasAccount: true,
    });
  });
  it("a vacant seat does not ring", () => {
    expect(resolveTarget(entry(), ctx([])).reach).toBe("vacant");
    expect(resolveTarget(entry(), ctx([seat({ member: null })])).reach).toBe("vacant");
    expect(resolveTarget(entry(), ctx([seat({ status: "draft" })])).reach).toBe("vacant");
    expect(resolveTarget(entry(), ctx([seat()], "2027-01-01")).reach).toBe("vacant");
  });
  it("an inactive member, no phone, a bad number and the line's own number do not ring", () => {
    expect(resolveTarget(entry(), ctx([seat({ member: "cy" })])).reach).toBe("inactive");
    expect(resolveTarget(entry(), ctx([seat({ member: "nobody" })])).reach).toBe("inactive");
    expect(resolveTarget(entry(), ctx([seat({ member: "di" })])).reach).toBe("no_phone");
    expect(resolveTarget(entry(), ctx([seat({ member: "ed" })])).reach).toBe("bad_number");
    const own = resolveTarget(entry(), ctx([seat({ member: "self" })]));
    expect(own.reach).toBe("bad_number");
    expect(own.number).toBeNull();
  });
  it("a member with no sign-in still rings, flagged no_account", () => {
    const r = resolveTarget(entry({ target_kind: "member", board_title: null, member: "bob" }), ctx([]));
    expect(r).toMatchObject({ reach: "no_account", number: "+12125550143", screened: true, boardTitle: null, hasAccount: false });
    expect(rings(r.reach)).toBe(true);
  });
  it("a member choice with the member gone is inactive; 787 is dialable", () => {
    expect(resolveTarget(entry({ target_kind: "member", board_title: null, member: null }), ctx([])).reach).toBe("inactive");
    expect(resolveTarget(entry({ target_kind: "member", board_title: null, member: "fox" }), ctx([])).reach).toBe("ok");
  });
  it("another number is not screened", () => {
    const r = resolveTarget(entry({ target_kind: "number", board_title: null, number: "(212) 555-0199" }), ctx([]));
    expect(r).toMatchObject({ reach: "ok", number: "+12125550199", screened: false });
  });
  it("another number that cannot be called, or is the line itself, is bad_number", () => {
    for (const number of ["12345", "+19005550142", LINE, null]) {
      expect(resolveTarget(entry({ target_kind: "number", board_title: null, number }), ctx([])).reach, String(number)).toBe("bad_number");
    }
  });
  it("voicemail-only rings nobody", () => {
    const r = resolveTarget(entry({ target_kind: "voicemail", board_title: null }), ctx([]));
    expect(r.reach).toBe("voicemail");
    expect(rings(r.reach)).toBe(false);
  });
});

describe("voicemailFor", () => {
  const c = ctx([seat(), seat({ title: "treasurer", member: "bob" })]);
  it("person for a seat or member with a sign-in", () => {
    expect(voicemailFor(resolveTarget(entry(), c))).toBe("person");
    expect(voicemailFor(resolveTarget(entry({ target_kind: "member", board_title: null, member: "ann" }), c))).toBe("person");
  });
  it("person even when the number is unusable, if they can sign in", () => {
    expect(voicemailFor(resolveTarget(entry(), ctx([seat({ member: "ed" })])))).toBe("person");
  });
  it("admins for a vacant seat, an inactive member, no sign-in, an office, voicemail-only", () => {
    expect(voicemailFor(resolveTarget(entry(), ctx([])))).toBe("admins");
    expect(voicemailFor(resolveTarget(entry(), ctx([seat({ member: "cy" })])))).toBe("admins");
    expect(voicemailFor(resolveTarget(entry({ board_title: "treasurer" }), c))).toBe("admins");
    expect(voicemailFor(resolveTarget(entry({ target_kind: "number", board_title: null, number: "2125550199" }), c))).toBe("admins");
    expect(voicemailFor(resolveTarget(entry({ target_kind: "voicemail", board_title: null }), c))).toBe("admins");
  });
});
