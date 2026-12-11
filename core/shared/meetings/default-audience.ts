/**
 * The community's default audience for a new BOARD meeting
 * (docs/spec-meeting-audience.md, "The community's default").
 *
 * Stored in the org's `modules` map beside the finance level, so it needs no
 * field of its own. It only picks what a new board meeting STARTS with: each
 * meeting keeps its own `target_audience`, and that alone decides who sees it
 * (`meetingVisibleTo`). Other meeting types start at everyone, as before.
 *
 * Unset or unknown reads as owners: a meeting can be opened to tenants at any
 * time, and one they have already read cannot be taken back.
 *
 * Pure: no Vue, no Directus.
 */
export const MEETING_AUDIENCE_KEY = "meeting_audience_default";

export const MEETING_AUDIENCE_DEFAULTS = [
  { value: "owners", label: "Owners only", blurb: "Owners and the board. Tenants don't see the meeting, its agenda, minutes, recording or files." },
  { value: "all", label: "Everyone", blurb: "Every active member, tenants included." },
] as const;

export type MeetingAudienceDefault = (typeof MEETING_AUDIENCE_DEFAULTS)[number]["value"];

export const FALLBACK_MEETING_AUDIENCE: MeetingAudienceDefault = "owners";

export function isMeetingAudienceDefault(value: unknown): value is MeetingAudienceDefault {
  return MEETING_AUDIENCE_DEFAULTS.some((d) => d.value === value);
}

export function meetingAudienceDefaultOf(modules: unknown): MeetingAudienceDefault {
  const v = modules && typeof modules === "object" ? (modules as Record<string, unknown>)[MEETING_AUDIENCE_KEY] : undefined;
  return isMeetingAudienceDefault(v) ? v : FALLBACK_MEETING_AUDIENCE;
}

/** What a new meeting of this type starts with. A meeting with no type is shown as a board meeting, so it counts as one. */
export function newMeetingAudience(type: string | null | undefined, modules: unknown): MeetingAudienceDefault {
  return (type || "board") === "board" ? meetingAudienceDefaultOf(modules) : "all";
}

/**
 * The existing meetings that applying `audience` would change: board meetings
 * now set to the other default. One set to tenants or to the board alone was
 * narrowed on purpose and is left as it is.
 */
export function meetingsToReaudience<T extends { type?: string | null; target_audience?: string | null }>(
  meetings: readonly T[],
  audience: MeetingAudienceDefault
): T[] {
  return (meetings ?? []).filter((m) => {
    if ((m.type || "board") !== "board") return false;
    const now = m.target_audience ?? "all";
    return isMeetingAudienceDefault(now) && now !== audience;
  });
}
