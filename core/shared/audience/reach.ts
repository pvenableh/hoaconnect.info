/**
 * Who an audience reaches (docs/spec-meeting-audience.md, "The rule").
 *
 * Meetings use it today; decisions (docs/spec-decisions.md) will, and they
 * spell their audiences the same way. Notices spell the board `board members`
 * and keep their own function (`reachesRecipient` in
 * core/shared/home/acknowledgments.ts); the two are not merged.
 *
 *   all (or null)   every active member
 *   owners          residency owner
 *   tenants         residency tenant
 *   board_members   a current board seat
 *   anything else   no one
 *
 * This is the audience alone. Who sees a meeting whatever its audience (a
 * board seat, whoever works meetings) is `meetingVisibleTo` in
 * core/shared/meetings/audience.ts.
 *
 * Pure: no Directus, no H3.
 */

export type AudienceResidency = "owner" | "tenant" | "none";

/** The caller as an audience sees them: from their role context in ONE community. */
export interface AudienceWho {
  readonly residency: AudienceResidency;
  readonly board: boolean;
}

export const AUDIENCES = ["all", "owners", "tenants", "board_members"] as const;
export type Audience = (typeof AUDIENCES)[number];

/** Does this audience include this person? Null is `all`; an unknown audience reaches no one. */
export function audienceReaches(audience: string | null | undefined, who: AudienceWho): boolean {
  switch (audience ?? "all") {
    case "all":
      return true;
    case "owners":
      return who.residency === "owner";
    case "tenants":
      return who.residency === "tenant";
    case "board_members":
      return who.board === true;
    default:
      return false;
  }
}
