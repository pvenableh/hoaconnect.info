/**
 * The meetings page's next meeting and its reminder (docs/plan-ux-rollout.md
 * W11.1): which meeting leads the page, who a reminder reaches, and the words
 * its confirm and message use.
 *
 *   - The next meeting is the soonest one still ahead that is not completed or
 *     canceled; a meeting already started today (in progress) still counts.
 *   - A reminder reaches the meeting's audience, counted the way
 *     `audienceReaches` (core/shared/audience/reach.ts) counts it: everyone,
 *     owners, tenants (by `standingFor`), or the members holding a board seat
 *     on the meeting's day. Only members with an email can be reached.
 *   - The confirm always names the recipient count.
 *
 * Pure: no Vue, no Directus, no H3.
 */
import { audienceReaches } from "#core/shared/audience/reach";

export interface MeetingLike {
  id: string;
  title?: string | null;
  meeting_date?: string | null;
  status?: string | null;
  is_published?: boolean | null;
  target_audience?: string | null;
  location?: string | null;
  virtual_url?: string | null;
}

/** The meeting the page leads with, or null. */
export function nextMeeting<M extends MeetingLike>(meetings: readonly M[], now: Date): M | null {
  const ahead = meetings
    .filter((m) => m.meeting_date && m.status !== "completed" && m.status !== "canceled")
    .filter((m) => {
      const at = new Date(m.meeting_date!).getTime();
      // In progress counts until the day is out; a scheduled one must be ahead.
      return m.status === "in_progress" ? at >= startOfDay(now) : at >= now.getTime();
    })
    .sort((a, b) => +new Date(a.meeting_date!) - +new Date(b.meeting_date!));
  return ahead[0] ?? null;
}

const startOfDay = (d: Date) => new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime();

/** May a reminder go out for this meeting? Published, scheduled (or started), ahead. */
export function canRemind(m: MeetingLike | null | undefined): boolean {
  return !!m && m.is_published === true && (m.status === "scheduled" || m.status === "in_progress");
}

/** A reachable person: an id, an email, and their standing (owner, tenant or neither). */
export interface ReminderMember {
  id: string;
  email?: string | null;
  standing: "owner" | "tenant" | null;
}

/** A board term as the meetings read returns it. */
export interface TermLike {
  term_start?: string | null;
  term_end?: string | null;
  hoa_member?: { id?: string } | string | null;
}

/** The member ids holding a board seat on the given day. */
export function boardIdsOn(terms: readonly TermLike[], on: Date): Set<string> {
  const ids = new Set<string>();
  for (const t of terms) {
    const id = typeof t.hoa_member === "object" ? t.hoa_member?.id : t.hoa_member;
    if (!id) continue;
    const start = t.term_start ? new Date(t.term_start) : null;
    const end = t.term_end ? new Date(t.term_end) : null;
    if ((!start || start <= on) && (!end || end >= on)) ids.add(id);
  }
  return ids;
}

/** Who a reminder for this audience reaches: members with an email whom the audience includes. */
export function reminderRecipients(
  members: readonly ReminderMember[],
  audience: string | null | undefined,
  boardIds: ReadonlySet<string>,
): string[] {
  return members
    .filter((m) => !!m.email)
    .filter((m) => audienceReaches(audience, { residency: m.standing ?? "none", board: boardIds.has(m.id) }))
    .map((m) => m.id);
}

export const AUDIENCE_WORDS: Record<string, string> = {
  all: "Everyone",
  owners: "Owners",
  tenants: "Tenants",
  board_members: "Board members",
};

export const memberWords = (n: number) => `${n} ${n === 1 ? "member" : "members"}`;

/** The send confirm. It always names how many people get the reminder. */
export function reminderConfirm(count: number, title: string) {
  return {
    title: `Remind ${memberWords(count)}?`,
    body: `A reminder for “${title.trim() || "the meeting"}” goes out by email now. It can't be unsent.`,
    confirmLabel: "Send",
  };
}

export function meetingWhen(iso: string | null | undefined): string {
  if (!iso) return "No date set";
  return new Date(iso).toLocaleString("en-US", {
    weekday: "long",
    month: "long",
    day: "numeric",
    hour: "numeric",
    minute: "2-digit",
  });
}

/** The reminder's default subject and message (plain text, paragraphs split by a blank line). */
export function reminderDraft(
  m: MeetingLike,
  opts: { community?: string | null; agenda?: readonly string[]; link?: string | null },
): { subject: string; message: string } {
  const title = m.title?.trim() || "Meeting";
  const where = [m.location?.trim(), m.virtual_url?.trim()].filter(Boolean).join(" or ");
  const parts = [
    `A reminder from ${opts.community || "your community"}: ${title} is ${meetingWhen(m.meeting_date)}${where ? `, at ${where}` : ""}.`,
  ];
  if (opts.agenda?.length) parts.push(`On the agenda:\n${opts.agenda.map((a) => `• ${a}`).join("\n")}`);
  parts.push(`Let us know if you're coming${opts.link ? `: ${opts.link}` : " from Meetings in the app."}`);
  return { subject: `Reminder: ${title}, ${meetingWhen(m.meeting_date)}`, message: parts.join("\n\n") };
}
