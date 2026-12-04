/**
 * Who hears about an idea, and what they read (docs/spec-ideas.md,
 * "Notifications"). In the app only (`notifyUsers`), never email:
 *
 *   author       on every status change and on hiding, with the board's note
 *                or reason, unless they made the change themselves;
 *   supporters   when the idea goes to voting, approved, declined or done;
 *   runners      when a new idea is submitted and when one is reported,
 *                folded into one unread bell row per kind (`bellCollapse`).
 *
 * **Anonymity.** No notice names an anonymous idea's author, to anyone: the
 * runners' "new idea" notice says "A neighbour" on an anonymous idea even
 * though runners may know the name (the board panel shows it). A bell row
 * outlives the moment it was written, and a notice is not where the board
 * needs to learn who wrote something. Status and hide notices never name the
 * author at all.
 *
 * Pure: no Directus, no H3, no clock.
 */
import { holdsAt, refId as grantRefId, type AreaGrantRow } from "../roles/area-grants";
import { ANONYMOUS_AUTHOR_LABEL, refId, statusOf, type IdeaReportReason, type IdeaStatus } from "./records";

// ── Who runs ideas ───────────────────────────────────────────────────────────

export interface IdeaRunnerInputs {
  readonly orgId: string;
  readonly roles: { readonly hoaAdmin: string | null | undefined; readonly propertyManager: string | null | undefined };
  /** The community's ACTIVE memberships: id, user, role, manager_permissions. */
  readonly members: readonly any[];
  /** Published board terms on this community's memberships: hoa_member, term_start, term_end. */
  readonly terms: readonly any[];
  /** The community's `feedback` area grants that have not ended. */
  readonly grants: readonly AreaGrantRow[];
  /** Team rows in this community: user, team.id, team.status, team.organization. */
  readonly teamMembers: readonly any[];
  /** ISO time: terms and grants are checked against it. */
  readonly now: string;
}

/**
 * The user ids of whoever runs ideas in a community, as `ideaViewerOf` decides
 * it for each of them: an admin, a board seat, a property manager with the
 * `feedback` grant, or a helper or committee member holding `feedback`, each
 * on an ACTIVE membership. Deduplicated, in member order.
 */
export function ideaRunnerUserIds(input: IdeaRunnerInputs): string[] {
  const active = new Map<string, string>(); // member id → user id
  for (const m of input.members) {
    const id = refId(m?.id);
    const user = refId(m?.user);
    if (id && user && (m?.status ?? "active") === "active") active.set(id, user);
  }
  const userIsActive = new Set(active.values());
  const day = input.now.slice(0, 10);
  const runners = new Set<string>();

  for (const m of input.members) {
    const user = active.get(String(refId(m?.id)));
    if (!user) continue;
    const role = refId(m?.role);
    const grants = m?.manager_permissions;
    if (role && role === input.roles.hoaAdmin) runners.add(user);
    else if (role && role === input.roles.propertyManager && grants && typeof grants === "object" && grants.feedback === true) runners.add(user);
  }

  for (const t of input.terms) {
    if ((t?.status ?? "published") !== "published") continue;
    if (t?.term_start && String(t.term_start).slice(0, 10) > day) continue;
    if (t?.term_end && String(t.term_end).slice(0, 10) < day) continue;
    const user = active.get(String(refId(t?.hoa_member)));
    if (user) runners.add(user);
  }

  const teams = new Map<string, Set<string>>(); // team id → active users on it
  for (const tm of input.teamMembers) {
    const team = tm?.team;
    const teamId = refId(team);
    const user = refId(tm?.user);
    if (!teamId || !user || !userIsActive.has(user)) continue;
    if (team && typeof team === "object" && ((team.status ?? "active") !== "active" || (team.organization && refId(team.organization) !== input.orgId))) continue;
    if (!teams.has(teamId)) teams.set(teamId, new Set());
    teams.get(teamId)!.add(user);
  }

  for (const g of input.grants) {
    if (grantRefId(g.organization) !== input.orgId || g.area !== "feedback" || !holdsAt(g, input.now)) continue;
    const member = grantRefId(g.member);
    const team = grantRefId(g.team);
    if (member && !team) {
      const user = active.get(member);
      if (user) runners.add(user);
    } else if (team && !member) {
      for (const user of teams.get(team) ?? []) runners.add(user);
    }
  }

  return [...runners];
}

// ── What each notice says ────────────────────────────────────────────────────

export interface IdeaNotice {
  readonly audience: "author" | "supporters" | "runners";
  readonly recipientUserIds: readonly string[];
  readonly subject: string;
  readonly message: string;
  /** Org-relative path a push opens. */
  readonly path: string;
}

/** The statuses whose change reaches supporters. */
export const SUPPORTER_NOTICE_STATUSES: readonly IdeaStatus[] = ["voting", "approved", "declined", "done"];

const quoted = (title: string | null | undefined) => `“${(title ?? "").trim() || "Untitled idea"}”`;

const AUTHOR_SUBJECT: Record<IdeaStatus, (t: string) => string> = {
  submitted: (t) => `Your idea ${t} is back to new`,
  under_review: (t) => `The board is reviewing your idea ${t}`,
  voting: (t) => `Your idea ${t} was put to a vote`,
  approved: (t) => `Your idea ${t} was approved`,
  declined: (t) => `Your idea ${t} is not going ahead`,
  done: (t) => `Your idea ${t} is done`,
};

const SUPPORTER_SUBJECT: Partial<Record<IdeaStatus, (t: string) => string>> = {
  voting: (t) => `An idea you support, ${t}, was put to a vote`,
  approved: (t) => `An idea you support, ${t}, was approved`,
  declined: (t) => `An idea you support, ${t}, is not going ahead`,
  done: (t) => `An idea you support, ${t}, is done`,
};

export const ideaPath = (ideaId: string) => `/ideas/${ideaId}`;

/**
 * The notices one status change sends. The actor (whoever ran the change) is
 * left out of every audience; the author is left out of the supporters (they
 * hear it as the author). A move to voting links the decision when there is
 * one.
 */
export function statusChangeNotices(input: {
  readonly ideaId: string;
  readonly title: string | null | undefined;
  readonly to: unknown;
  readonly note: string | null | undefined;
  readonly decisionId?: string | null;
  readonly actorUserId: string | null;
  readonly authorUserId: string | null;
  readonly supporterUserIds: readonly (string | null | undefined)[];
}): IdeaNotice[] {
  const to = statusOf(input.to);
  if (!to) return [];
  const t = quoted(input.title);
  const note = input.note?.trim() || null;
  const path = to === "voting" && input.decisionId ? `/polls/${input.decisionId}` : ideaPath(input.ideaId);
  const notices: IdeaNotice[] = [];
  if (input.authorUserId && input.authorUserId !== input.actorUserId) {
    notices.push({
      audience: "author",
      recipientUserIds: [input.authorUserId],
      subject: AUTHOR_SUBJECT[to](t),
      message: note ? `The board's note: ${note}` : "Open the idea to see where it stands.",
      path,
    });
  }
  const supporterSubject = SUPPORTER_SUBJECT[to];
  if (supporterSubject) {
    const ids = [...new Set(input.supporterUserIds.filter((u): u is string => !!u))].filter(
      (u) => u !== input.actorUserId && u !== input.authorUserId
    );
    if (ids.length) {
      notices.push({
        audience: "supporters",
        recipientUserIds: ids,
        subject: supporterSubject(t),
        message: note ? `The board's note: ${note}` : "Open the idea to see where it stands.",
        path,
      });
    }
  }
  return notices;
}

/** The author's notice when a moderator hides their idea, with the reason. Not when they hid it. */
export function hiddenNotice(input: {
  readonly ideaId: string;
  readonly title: string | null | undefined;
  readonly reason: string;
  readonly actorUserId: string | null;
  readonly authorUserId: string | null;
}): IdeaNotice | null {
  if (!input.authorUserId || input.authorUserId === input.actorUserId) return null;
  return {
    audience: "author",
    recipientUserIds: [input.authorUserId],
    subject: `Your idea ${quoted(input.title)} was hidden`,
    message: `The board hid it from other members: ${input.reason.trim()}`,
    path: ideaPath(input.ideaId),
  };
}

/** The runners' bell row for new ideas, folded: "New idea: …", then "3 new in Ideas". */
export function newIdeaSubject(count: number, title: string | null | undefined): string {
  return count <= 1 ? `New idea: ${quoted(title)}` : `${count} new in Ideas`;
}

/**
 * Whoever runs ideas, on a new idea. Never the author's name on an anonymous
 * idea (see the header); the author is left out (a runner sharing an idea).
 */
export function newIdeaNotice(input: {
  readonly ideaId: string;
  readonly title: string | null | undefined;
  readonly isAnonymous: boolean;
  readonly authorName: string | null | undefined;
  readonly authorUserId: string | null;
  readonly runnerUserIds: readonly string[];
}): IdeaNotice | null {
  const ids = input.runnerUserIds.filter((u) => u && u !== input.authorUserId);
  if (!ids.length) return null;
  const who = input.isAnonymous ? ANONYMOUS_AUTHOR_LABEL : input.authorName?.trim() || "A member";
  return {
    audience: "runners",
    recipientUserIds: ids,
    subject: newIdeaSubject(1, input.title),
    message: `${who} shared an idea: ${quoted(input.title)}.`,
    path: ideaPath(input.ideaId),
  };
}

export const REPORT_REASON_TEXT: Record<IdeaReportReason, string> = {
  spam: "spam",
  offensive: "offensive",
  personal: "personal information",
  duplicate: "a duplicate",
  other: "another reason",
};

/** The runners' bell row for reports, folded: "Idea reported: …", then "3 new in Reported ideas". */
export function reportSubject(count: number, title: string | null | undefined): string {
  return count <= 1 ? `Idea reported: ${quoted(title)}` : `${count} new in Reported ideas`;
}

/** Whoever runs ideas, on a report. Neither the reporter's nor the author's name; the reporter is left out. */
export function reportNotice(input: {
  readonly title: string | null | undefined;
  readonly reason: IdeaReportReason;
  readonly reporterUserId: string | null;
  readonly runnerUserIds: readonly string[];
}): IdeaNotice | null {
  const ids = input.runnerUserIds.filter((u) => u && u !== input.reporterUserId);
  if (!ids.length) return null;
  return {
    audience: "runners",
    recipientUserIds: ids,
    subject: reportSubject(1, input.title),
    message: `A member reported ${quoted(input.title)} as ${REPORT_REASON_TEXT[input.reason]}.`,
    // The board's "Reported ideas" strip: every runner can open it, and the
    // Moderation page is admin-only (Decided 12). The bell row sends an admin
    // to Moderation (notificationTargetPath).
    path: "/ideas",
  };
}
