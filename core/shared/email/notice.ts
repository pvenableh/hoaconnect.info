/**
 * The phone notice (docs/plan-ux-rollout.md W9.1, decision D8): a plain,
 * branded email written on a phone. These are the rules the composer keeps,
 * pure so they can be tested without mounting it:
 *
 *   - who a preset reaches (the composer's All · Owners · Tenants, counted the
 *     way `standingFor` counts them, as the desk composer and the Audience page
 *     do), or a chosen list of people;
 *   - what stops a send, a schedule or a draft;
 *   - the confirm's words, which always name the recipient count.
 *
 * Pure: no Vue, no Directus, no H3.
 */

export const NOTICE_PRESETS = ["all", "owners", "tenants"] as const;
export type NoticePreset = (typeof NOTICE_PRESETS)[number];
export type NoticeAudience = NoticePreset | "custom";

export const NOTICE_PRESET_LABEL: Record<NoticePreset, string> = {
  all: "All members",
  owners: "Owners",
  tenants: "Tenants",
};

/** A member as the notice counts them: an id and their standing (owner, tenant, or neither). */
export interface NoticeMember {
  id: string;
  standing: "owner" | "tenant" | null;
}

export function isNoticePreset(value: unknown): value is NoticePreset {
  return value === "all" || value === "owners" || value === "tenants";
}

/** The ids a preset reaches. */
export function presetMembers(members: readonly NoticeMember[], preset: NoticePreset): string[] {
  if (preset === "all") return members.map((m) => m.id);
  const target = preset === "owners" ? "owner" : "tenant";
  return members.filter((m) => m.standing === target).map((m) => m.id);
}

export function presetCounts(members: readonly NoticeMember[]): Record<NoticePreset, number> {
  return {
    all: members.length,
    owners: presetMembers(members, "owners").length,
    tenants: presetMembers(members, "tenants").length,
  };
}

/** Who the notice reaches: the preset's members, or the chosen ids that are still members. */
export function noticeRecipients(
  members: readonly NoticeMember[],
  audience: NoticeAudience,
  chosen: readonly string[],
): string[] {
  if (audience !== "custom") return presetMembers(members, audience);
  const known = new Set(members.map((m) => m.id));
  return chosen.filter((id) => known.has(id));
}

export const countWords = (n: number) => `${n} ${n === 1 ? "member" : "members"}`;

/** The To row's words: "All members · 42", "3 people". */
export function audienceSummary(audience: NoticeAudience, count: number): string {
  if (audience === "custom") return `${count} ${count === 1 ? "person" : "people"}`;
  return `${NOTICE_PRESET_LABEL[audience]} · ${count}`;
}

/** Strips tags and entities so an editor's empty `<p></p>` counts as no body. */
export function bodyIsEmpty(html: string | null | undefined): boolean {
  const text = (html ?? "")
    .replace(/<(img|hr)\b[^>]*>/gi, "x")
    .replace(/<[^>]*>/g, "")
    .replace(/&nbsp;|&#160;/g, " ")
    .trim();
  return text.length === 0;
}

export type NoticeProblem = "subject" | "body" | "recipients";

export const NOTICE_PROBLEM: Record<NoticeProblem, string> = {
  subject: "Add a subject",
  body: "Write the notice",
  recipients: "Choose who gets it",
};

/** What stops this action, first problem first; null when it may go ahead. A draft needs only words. */
export function noticeProblem(
  draft: { subject: string; body: string; recipients: number },
  action: "send" | "schedule" | "draft",
): NoticeProblem | null {
  if (!draft.subject.trim()) return "subject";
  if (bodyIsEmpty(draft.body)) return "body";
  if (action !== "draft" && draft.recipients <= 0) return "recipients";
  return null;
}

/**
 * The schedule time, or why it is refused. The value is the picker's
 * "YYYY-MM-DDTHH:mm" local time; anything not at least a minute ahead is refused.
 */
export function scheduleTime(
  value: string | null | undefined,
  now: number,
): { ok: true; at: Date } | { ok: false; reason: string } {
  if (!value) return { ok: false, reason: "Pick a date and time" };
  const at = new Date(value);
  if (Number.isNaN(at.getTime())) return { ok: false, reason: "Pick a date and time" };
  if (at.getTime() <= now + 60_000) return { ok: false, reason: "Pick a time in the future" };
  return { ok: true, at };
}

const whenWords = (at: Date) =>
  at.toLocaleString("en-US", { weekday: "short", month: "short", day: "numeric", hour: "numeric", minute: "2-digit" });

/** The send confirm. It always names how many people get the email. */
export function sendConfirm(count: number, subject: string) {
  return {
    title: `Send to ${countWords(count)}?`,
    body: `“${subject.trim()}” goes out by email now. It can't be unsent.`,
    confirmLabel: "Send",
  };
}

export function scheduleConfirm(count: number, at: Date) {
  return {
    title: `Schedule for ${countWords(count)}?`,
    body: `It goes out ${whenWords(at)}. You can unschedule it until then.`,
    confirmLabel: "Schedule",
  };
}
