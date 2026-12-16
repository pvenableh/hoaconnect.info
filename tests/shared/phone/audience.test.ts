import { describe, expect, it } from "vitest";
import { canHearVoicemail, voicemailAudience, type AudienceContext } from "#core/shared/phone/audience";

const ctx: AudienceContext = {
  adminUserIds: ["admin1", "admin2", "admin1"],
  seatHolderUserIds: { president: "u-ann", treasurer: null },
  memberUserIds: { bob: "u-bob", gone: null },
};

describe("voicemailAudience (spec 9.1)", () => {
  it("1. admins or empty: every active admin", () => {
    expect(voicemailAudience({ id: "c", voicemail_for: "admins" }, ctx)).toEqual({ kind: "admins", userIds: ["admin1", "admin2"], userId: null });
    expect(voicemailAudience({ id: "c" }, ctx).kind).toBe("admins");
    expect(voicemailAudience({ id: "c", voicemail_for: null, board_title: "president" }, ctx).userIds).toEqual(["admin1", "admin2"]);
  });
  it("2. a seat: whoever holds it now", () => {
    expect(voicemailAudience({ id: "c", voicemail_for: "person", board_title: "president", routed_member: "bob" }, ctx)).toEqual({ kind: "person", userIds: ["u-ann"], userId: "u-ann" });
  });
  it("2. a seat that changed hands follows the new holder; the old one loses it", () => {
    const call = { id: "c", voicemail_for: "person" as const, board_title: "president", routed_member: "bob" };
    const later: AudienceContext = { ...ctx, seatHolderUserIds: { president: "u-new" } };
    expect(voicemailAudience(call, later).userIds).toEqual(["u-new"]);
    expect(canHearVoicemail(call, later, "u-ann")).toBe(false);
    expect(canHearVoicemail(call, later, "u-new")).toBe(true);
    expect(canHearVoicemail(call, later, "admin1")).toBe(false);
  });
  it("2. a vacant seat, or a holder with no sign-in: every active admin", () => {
    expect(voicemailAudience({ id: "c", voicemail_for: "person", board_title: "treasurer" }, ctx).kind).toBe("admins");
    expect(voicemailAudience({ id: "c", voicemail_for: "person", board_title: "secretary" }, ctx).kind).toBe("admins");
  });
  it("3. otherwise the routed member's sign-in", () => {
    expect(voicemailAudience({ id: "c", voicemail_for: "person", routed_member: "bob" }, ctx)).toEqual({ kind: "person", userIds: ["u-bob"], userId: "u-bob" });
  });
  it("3. a person who left, or no routed member: every active admin", () => {
    expect(voicemailAudience({ id: "c", voicemail_for: "person", routed_member: "gone" }, ctx).kind).toBe("admins");
    expect(voicemailAudience({ id: "c", voicemail_for: "person", routed_member: "unknown" }, ctx).kind).toBe("admins");
    expect(voicemailAudience({ id: "c", voicemail_for: "person" }, ctx).kind).toBe("admins");
  });
});

describe("canHearVoicemail", () => {
  it("an admin outside a person's audience may not hear it; nobody signed out may", () => {
    const call = { id: "c", voicemail_for: "person" as const, routed_member: "bob" };
    expect(canHearVoicemail(call, ctx, "u-bob")).toBe(true);
    expect(canHearVoicemail(call, ctx, "admin1")).toBe(false);
    expect(canHearVoicemail(call, ctx, null)).toBe(false);
    expect(canHearVoicemail({ id: "c", voicemail_for: "admins" }, ctx, "admin2")).toBe(true);
    expect(canHearVoicemail({ id: "c", voicemail_for: "admins" }, ctx, "u-bob")).toBe(false);
  });
});
