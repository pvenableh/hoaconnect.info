/**
 * Who may hear a voicemail (docs/spec-phone-line.md §9.1). The only rule used
 * by the call list, the recording route, "heard", the voicemail page and
 * delivery. Pure.
 */
import type { PhoneCallRow } from "./types";

export interface AudienceContext {
  /** User ids of every active admin of the community. */
  adminUserIds: readonly string[];
  /**
   * Sign-in (user id) of whoever holds each seat today, keyed by seat title.
   * Absent or null: nobody holds it, or the holder has no sign-in or is no
   * longer an active member.
   */
  seatHolderUserIds: Readonly<Record<string, string | null | undefined>>;
  /**
   * Sign-in of a member, keyed by member id. Absent or null: the member has
   * no sign-in or is no longer active.
   */
  memberUserIds: Readonly<Record<string, string | null | undefined>>;
}

export interface VoicemailAudience {
  /** `person` = one named person; `admins` = every active admin. */
  kind: "person" | "admins";
  userIds: string[];
  /** The member or seat the message follows; null for admins. */
  userId: string | null;
}

function admins(ctx: AudienceContext): VoicemailAudience {
  return { kind: "admins", userIds: [...new Set(ctx.adminUserIds)], userId: null };
}

export function voicemailAudience(call: PhoneCallRow, ctx: AudienceContext): VoicemailAudience {
  if (call.voicemail_for !== "person") return admins(ctx);
  if (call.board_title) {
    const holder = ctx.seatHolderUserIds[call.board_title] ?? null;
    return holder ? { kind: "person", userIds: [holder], userId: holder } : admins(ctx);
  }
  const user = call.routed_member ? (ctx.memberUserIds[call.routed_member] ?? null) : null;
  return user ? { kind: "person", userIds: [user], userId: user } : admins(ctx);
}

/** May this user hear the message (recording and transcript)? */
export function canHearVoicemail(call: PhoneCallRow, ctx: AudienceContext, userId: string | null | undefined): boolean {
  if (!userId) return false;
  return voicemailAudience(call, ctx).userIds.includes(userId);
}
