/**
 * The meetings page's next meeting and its reminder (docs/plan-ux-rollout.md
 * W11.1): which meeting leads the page, and the words its reminder's confirm
 * uses.
 *
 *   - The next meeting is the soonest one still ahead that is not completed or
 *     canceled; a meeting already started today (in progress) still counts.
 *   - Who a reminder reaches is the server's (POST /api/org/meetings/:id/remind,
 *     core/shared/reminders/remind-now.ts): the meeting's audience.
 *   - The confirm always names the recipient count.
 *
 * Pure: no Vue, no Directus, no H3.
 */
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
