// The Members roster's filters, counts and row words (docs/plan-ux-rollout.md
// W8.1). Pure: the page and the roster read the same rules, and the phone's
// Filter sheet (W8.2) narrows the same rows the desk's selects do.
//
// ⚠️ Two axes, never one. `status` answers "is this person a current member of
// the community?" (a current owner or tenant), never "uses the app". Whether
// someone is on the portal is the onboarding state (core/shared/members/onboarding):
// an active member who has never signed in is normal and correct. A filter here
// narrows what is SHOWN and never what anyone IS.

import type { MemberOnboarding, OnboardingState } from "./onboarding";
import { sortRoster, type RosterSortKey } from "./roster-sort";

export const MEMBER_STATUSES = ["active", "inactive", "pending", "archived"] as const;
export type MemberStatus = (typeof MEMBER_STATUSES)[number];

// "Current" is the default because it is what the page showed before there was
// a control at all: the filter adds reach, it does not change what an admin
// sees on arrival.
export const CURRENT_STATUSES: readonly string[] = ["active", "inactive", "pending"];

export type StatusFilter = "current" | "all" | MemberStatus;
export type PortalFilter = "all" | OnboardingState;

export const STATUS_FILTER_OPTIONS: Array<{ value: StatusFilter; label: string }> = [
  { value: "current", label: "Current" },
  { value: "active", label: "Active" },
  { value: "inactive", label: "Inactive" },
  { value: "pending", label: "Pending" },
  { value: "archived", label: "Archived" },
  { value: "all", label: "All" },
];

export const PORTAL_FILTER_OPTIONS: Array<{ value: PortalFilter; label: string }> = [
  { value: "all", label: "Any" },
  { value: "account", label: "Has account" },
  { value: "invited", label: "Invited" },
  { value: "not_invited", label: "Not invited" },
];

export interface RosterMember {
  id?: string | number | null;
  first_name?: string | null;
  last_name?: string | null;
  email?: string | null;
  status?: string | null;
  units?: Array<{ is_primary_unit?: boolean | null; unit_id?: { id?: string | null; unit_number?: string | number | null } | null }> | null;
}

export interface RosterFilter {
  status: StatusFilter;
  portal: PortalFilter;
  /** The no-unit alert's "Show them": only the active members it counted. */
  unlinkedOnly: boolean;
}

export const DEFAULT_ROSTER_FILTER: RosterFilter = { status: "current", portal: "all", unlinkedOnly: false };

/** The rows a Show setting keeps. */
export function byStatus<T extends RosterMember>(rows: readonly T[], status: StatusFilter): T[] {
  if (status === "all") return [...rows];
  if (status === "current") return rows.filter((m) => CURRENT_STATUSES.includes(String(m.status)));
  return rows.filter((m) => m.status === status);
}

/** How many people sit behind each Show option, so archived records are visibly there. */
export function statusCounts(rows: readonly RosterMember[]): Record<StatusFilter, number> {
  const counts = { all: rows.length, current: byStatus(rows, "current").length } as Record<StatusFilter, number>;
  for (const st of MEMBER_STATUSES) counts[st] = rows.filter((m) => m.status === st).length;
  return counts;
}

/**
 * An ACTIVE member with no unit link: their residency falls back to their own
 * record until someone links them (the alert makes that end state visible).
 */
export const isUnlinked = (m: RosterMember) => m.status === "active" && !(m.units || []).length;

export const unlinkedActive = <T extends RosterMember>(rows: readonly T[]): T[] => rows.filter(isUnlinked);

/**
 * What the roster shows: Show, then Portal (by `stateOf`), then the unlinked
 * narrowing, sorted (`typeOf` gives the residency word the Type sort reads).
 */
export function rosterView<T extends RosterMember>(
  rows: readonly T[],
  f: RosterFilter,
  sort: { key: RosterSortKey; dir: "asc" | "desc" },
  read: { stateOf: (m: T) => OnboardingState | undefined; typeOf: (m: T) => string },
): T[] {
  let out = byStatus(rows, f.status);
  if (f.portal !== "all") out = out.filter((m) => read.stateOf(m) === f.portal);
  if (f.unlinkedOnly) out = out.filter(isUnlinked);
  return sortRoster(out, sort.key, sort.dir, read.typeOf);
}

/** The filter "Show them" sets: active, any portal state, unlinked only. */
export const UNLINKED_FILTER: RosterFilter = { status: "active", portal: "all", unlinkedOnly: true };

/** Picking another Show or Portal means the admin has moved on from the alert's list. */
export const keepsUnlinked = (f: Pick<RosterFilter, "status" | "portal">) => f.status === "active" && f.portal === "all";

export function primaryUnit(m: RosterMember) {
  const units = m.units || [];
  if (!units.length) return null;
  return (units.find((u) => u.is_primary_unit) ?? units[0])?.unit_id ?? null;
}

/** "101", "101 (+1 more)", or "N/A". */
export function formatUnits(m: RosterMember): string {
  const units = m.units || [];
  if (!units.length) return "N/A";
  if (units.length === 1) return String(units[0]!.unit_id?.unit_number || "N/A");
  return `${primaryUnit(m)?.unit_number || "N/A"} (+${units.length - 1} more)`;
}

export const memberStatusTone = (status: string | null | undefined) =>
  status === "active" ? "good" : status === "archived" ? "neutral" : "warn";

export const onboardingTone = (state: OnboardingState | undefined) =>
  state === "account" ? "good" : state === "invited" ? "info" : "neutral";

/**
 * The badge says the state; this says how it was reached. Worth having for one
 * case in particular: someone whose invitation was CANCELED reads as "Not
 * invited", the correct next action but confusing about a person you invited.
 */
export function onboardingHint(state: MemberOnboarding | null | undefined, formatDate: (iso: string) => string): string {
  if (!state) return "";
  if (state.state === "account") return "Has signed up and can log in.";
  if (state.state === "invited") {
    const when = state.invitedAt ? ` Sent ${formatDate(state.invitedAt)}.` : "";
    return state.expired
      ? `Invited, and the invitation has expired — resend it from the Pending tab.${when}`
      : `Invited, not accepted yet.${when}`;
  }
  if (state.lastInvitationStatus === "canceled") return "Never joined. Their last invitation was canceled, so nothing is outstanding.";
  if (state.lastInvitationStatus === "accepted") return "An invitation was accepted, but no account is linked to this member record.";
  return "No account and no invitation outstanding.";
}

// ── Invite selected, Resend selected (W8.2) ─────────────────────────────────
//
// Both send email, so both end in a confirm naming the count (SelectionAction
// `outward`). The plan says who each verb reaches, so the confirm can say how
// many it will send to and how many of the selection it leaves out.

export interface InvitePlanMember extends RosterMember {
  email?: string | null;
}

export interface InvitePlan<T> {
  /** Not on the portal and not invited, with an email: they get an invitation. */
  invite: T[];
  /** An outstanding invitation (pending or expired): Resend reaches them. */
  resend: { member: T; invitationId: string }[];
  /** Selected, reached by neither verb (has an account, no email, archived). */
  neither: T[];
}

export function invitePlan<T extends InvitePlanMember>(rows: readonly T[], onboardingOf: (m: T) => MemberOnboarding | null | undefined): InvitePlan<T> {
  const plan: InvitePlan<T> = { invite: [], resend: [], neither: [] };
  for (const m of rows) {
    const o = onboardingOf(m);
    if (o?.state === "invited" && o.invitationId) plan.resend.push({ member: m, invitationId: o.invitationId });
    else if (o?.state === "not_invited" && String(m.email ?? "").trim() && m.status !== "archived") plan.invite.push(m);
    else plan.neither.push(m);
  }
  return plan;
}

const plural = (n: number, one: string, other: string) => `${n} ${n === 1 ? one : other}`;

/** The confirm's words for Invite selected. */
export function inviteConfirmText(plan: InvitePlan<unknown>): { title: string; body: string; confirmLabel: string } {
  const n = plan.invite.length;
  const left = plan.resend.length + plan.neither.length;
  const leftLine = left ? ` ${plural(left, "selected member is", "selected members are")} left out: already invited, on the portal, archived or without an email.` : "";
  if (!n) return { title: "No one selected can be invited", body: `Invitations go to members who are not on the portal yet and have an email.${leftLine}`, confirmLabel: "OK" };
  return {
    title: `Invite ${plural(n, "member", "members")}?`,
    body: `Each gets an email invitation to join the portal.${leftLine}`,
    confirmLabel: n === 1 ? "Send Invitation" : "Send Invitations",
  };
}

/** The confirm's words for Resend selected. */
export function resendConfirmText(plan: InvitePlan<unknown>): { title: string; body: string; confirmLabel: string } {
  const n = plan.resend.length;
  const left = plan.invite.length + plan.neither.length;
  const leftLine = left ? ` ${plural(left, "selected member has", "selected members have")} no invitation waiting and ${left === 1 ? "is" : "are"} left out.` : "";
  if (!n) return { title: "No invitation to resend", body: `Resend reaches members whose invitation is still waiting.${leftLine}`, confirmLabel: "OK" };
  return {
    title: `Resend ${plural(n, "invitation", "invitations")}?`,
    body: `Each gets the invitation email again, with a fresh expiry.${leftLine}`,
    confirmLabel: "Resend",
  };
}
