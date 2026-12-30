/**
 * Telling the meeting's audience that a paper is posted (docs/plan-meeting-papers.md
 * §5, §7): who it reaches, the claim that makes it go once per posted version,
 * and the bell, push and branded email.
 *
 * **Who.** The meeting's audience exactly as the reminder reads it
 * (`orgAudienceUserIds` on the meeting's `target_audience`, scoped to the
 * community), then each person's own choices as the notify layer reads them:
 * the "Meetings" category for the bell, push and email, the master email switch,
 * a bounced address. `planPaperSend` is that count; the dry run returns it and the
 * send acts on the same function, so the number in the confirm is the number sent.
 * Members with no account are emailed too, at the address on their member record
 * (`orgAudienceWithoutAccounts`); the buttons open without signing in (meeting-paper-link.ts).
 *
 * **Once.** A claim row per person per posted version in `hoa_reminder_log`
 * (rule `meeting`, stage `paper`, the UNIQUE `reminder_key`, written before the
 * send, like the reminder engine). The version is the paper's content: the same
 * blocks posted twice, by a double click or by two people at once, claim the same
 * keys, so the second sends nothing; changed blocks are a new version and may
 * send again. Without the log (`pnpm create:reminder-log` not run) nothing is
 * emailed: there would be no way to keep a second click from sending twice.
 *
 * **Demo.** A demo community gets the bell and the push, never the email, as the
 * reminders do (`shouldBlockDemoEmail`, the single guard for it).
 *
 * **Honest.** Email goes through `sendBrandedTransactionalEmail` directly so its
 * real count comes back (the notify layer reports who it tried, not who it
 * reached). A failure is returned and logged, never thrown: the post stands.
 */
import { createHash } from "node:crypto";
import { readUsers } from "@directus/sdk";
import type { PaperBlock, PaperKind, PaperStatus } from "#core/shared/meetings/paper/blocks";
import { meetingPaperEmail, paperEmailBodyHtml, paperFactRows } from "#core/shared/meetings/paper/email";
import { bellAllowed, emailAllowed } from "#core/shared/notifications/preferences";
import { orgTimeZone } from "#core/shared/org-timezone";
import { shouldBlockDemoEmail } from "./demo";
import { emailComplianceSchema, ensureUnsubscribeTokens } from "./email-compliance";
import { paperLinkUrl } from "./meeting-paper-link";
import { orgAudienceUserIds, orgAudienceWithoutAccounts, type MemberWithoutAccount } from "./notification-events";
import { scopeRecipientsToOrg } from "./org-members";
import { directusReminderStore, reminderSchema, type ReminderLogRow } from "./reminders";
import { isNotUnique } from "./email-send-queue";
import { notifyUsers } from "./notify";
import { sendBrandedTransactionalEmail } from "./transactional-email";
import meetingPaperMjml from "../emails/meeting-paper.mjml";

const CATEGORY = "meeting" as const;

export interface PaperSendPlan {
  /** People of the community the meeting is open to. */
  audience: string[];
  /** Who an email would reach: an address, email on for meetings, not bounced. Empty in a demo community. */
  emailTo: string[];
  /** Members with no account, emailed at their own address. Empty in a demo community. */
  addresses: MemberWithoutAccount[];
  /** Who gets a bell row. */
  bellTo: string[];
  demo: boolean;
}

/** Who a notice about this meeting reaches, with each person's own choices applied. */
export async function planPaperSend(orgId: string, meeting: { target_audience?: unknown }): Promise<PaperSendPlan> {
  const audienceTag = String(meeting.target_audience || "all");
  const audience = await scopeRecipientsToOrg(orgId, await orgAudienceUserIds(orgId, audienceTag), "meeting-paper");
  const demo = await shouldBlockDemoEmail(orgId);
  const withoutAccount = demo
    ? []
    : await orgAudienceWithoutAccounts(orgId, audienceTag).catch((e) => {
        console.error("[meeting-papers] members without an account not read; they are left out:", (e as Error)?.message);
        return [] as MemberWithoutAccount[];
      });
  if (!audience.length) return { audience, emailTo: [], addresses: withoutAccount, bellTo: [], demo };

  const admin = getTypedDirectus();
  type U = { id: string; email?: string | null; notification_preferences?: Record<string, unknown> | null };
  let users: U[];
  try {
    users = (await admin.request(readUsers({ filter: { id: { _in: audience } }, fields: ["id", "email", "notification_preferences"], limit: -1 } as never))) as U[];
  } catch {
    // The preferences column can 403 a bulk read: retry without it (a missing key is on, as notify reads it).
    users = ((await admin.request(readUsers({ filter: { id: { _in: audience } }, fields: ["id", "email"], limit: -1 } as never)).catch(() => [])) as U[]).map((u) => ({
      ...u,
      notification_preferences: null,
    }));
  }

  const bounced = new Set<string>();
  try {
    if ((await emailComplianceSchema(admin)).members) {
      const { readItems } = await import("@directus/sdk");
      const rows = (await admin.request(
        readItems("hoa_members" as never, { filter: { organization: { _eq: orgId }, email_bounced: { _eq: true } } as never, fields: ["email"], limit: -1 } as never)
      )) as Array<{ email?: string | null }>;
      for (const r of rows || []) if (r.email) bounced.add(r.email.trim().toLowerCase());
    }
  } catch {
    // As the sender does: no bounce list read is no bounce list.
  }

  const prefs = (u: U) => (u.notification_preferences as never) ?? null;
  const emailTo = demo
    ? []
    : users.filter((u) => u.email && !bounced.has(u.email.trim().toLowerCase()) && emailAllowed(prefs(u), CATEGORY)).map((u) => u.id);
  const bellTo = users.filter((u) => bellAllowed(prefs(u), CATEGORY)).map((u) => u.id);
  // An address that also belongs to an account is that person's, whose own choices already decided.
  const taken = new Set(users.map((u) => u.email?.trim().toLowerCase()).filter(Boolean));
  const addresses = withoutAccount.filter((a) => !taken.has(a.email.toLowerCase()));
  return { audience: users.map((u) => u.id), emailTo, addresses, bellTo, demo };
}

/** The posted version: the same blocks are the same version, whoever posts them and however often. */
export function paperVersionKey(kind: PaperKind, blocks: readonly PaperBlock[]): string {
  return createHash("sha1").update(`${kind}:${JSON.stringify(blocks)}`).digest("hex").slice(0, 16);
}

const keyOf = (paperId: string, version: string, userId: string) => `meeting:${paperId}:paper@${version}:${userId}`;

/** A member with no account, as the claim keys name them. */
export const memberClaim = (memberId: string) => `member-${memberId}`;

/** Which of these people have already been told this version (by an earlier post of the same blocks). */
export async function alreadyToldUsers(paperId: string, version: string, userIds: readonly string[]): Promise<Set<string>> {
  if (!userIds.length) return new Set();
  const store = directusReminderStore(getTypedDirectus() as never, { provisioned: await reminderSchema(getTypedDirectus() as never) });
  const keys = await store.existingKeys(userIds.map((u) => keyOf(paperId, version, u)));
  return new Set(userIds.filter((u) => keys.has(keyOf(paperId, version, u))));
}

/** How many of those people have already been told this version. */
export async function alreadyToldCount(paperId: string, version: string, userIds: readonly string[]): Promise<number> {
  return (await alreadyToldUsers(paperId, version, userIds)).size;
}

export interface PaperSendInput {
  orgId: string;
  paperId: string;
  meeting: Record<string, any>;
  org: Record<string, any> | null | undefined;
  kind: PaperKind;
  status: PaperStatus;
  blocks: readonly PaperBlock[];
  /** The stored PDF's file id, for the link. */
  pdfFileId: string | null;
  /** Posted before: the notice says it was updated. */
  revised: boolean;
  plan: PaperSendPlan;
}

export interface PaperSendResult {
  /** Why nothing was sent, when nothing was. */
  skipped: null | "already-sent" | "no-log" | "nobody";
  /** People claimed for this version: told by bell, push or email. */
  told: number;
  bell: number;
  push: number;
  /** Emails accepted for sending. */
  email: number;
  /** Emails asked for and not sent. */
  emailFailed: number;
  /** Already told this version (by an earlier post of the same blocks). */
  already: number;
  demo: boolean;
}

const none = (skipped: PaperSendResult["skipped"], plan: PaperSendPlan, already = 0): PaperSendResult => ({
  skipped,
  told: 0,
  bell: 0,
  push: 0,
  email: 0,
  emailFailed: 0,
  already,
  demo: plan.demo,
});

/** The email: its content partial, text part and links. */
export function paperEmailParts(input: Pick<PaperSendInput, "kind" | "status" | "blocks" | "meeting" | "org" | "pdfFileId" | "revised"> & { paperId?: string }) {
  const config = useRuntimeConfig();
  const appUrl = ((config.public.appUrl as string) || "").replace(/\/+$/, "");
  const e = meetingPaperEmail({
    kind: input.kind,
    status: input.status,
    blocks: input.blocks,
    meeting: {
      title: input.meeting.title ?? null,
      meeting_date: input.meeting.meeting_date ?? null,
      end_date: input.meeting.end_date ?? null,
      location: input.meeting.location ?? null,
      virtual_url: input.meeting.virtual_url ?? null,
    },
    quorum: input.meeting.quorum ?? null,
    community: String(input.org?.name ?? ""),
    timeZone: orgTimeZone(input.org),
    revised: input.revised,
  });
  // Both buttons open for a reader with no account (meeting-paper-link.ts). Where that link isn't given (a
  // board-only meeting, or links off) they are the meetings page and the file's own address, which ask for
  // sign-in. Linked, never attached.
  const link = input.paperId ? paperLinkUrl(input.paperId, input.meeting) : null;
  const slug = input.org?.slug ? String(input.org.slug) : "";
  const openHref = link ? `${link}?open=1` : appUrl && slug ? `${appUrl}/${slug}/meetings` : "";
  const pdfHref = link ?? (input.pdfFileId && appUrl ? `${appUrl}/files/${input.pdfFileId}` : "");
  const text = e.text;
  const esc = (s: string) => s.replace(/&/g, "&amp;").replace(/"/g, "&quot;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
  return {
    subject: e.subject,
    heading: e.heading,
    preheader: [e.intro, e.when].filter(Boolean).join(" "),
    bodyHtml: text
      .split("\n")
      .filter((l, i, a) => l.trim() || (a[i - 1] ?? "").trim())
      .map((l) => (l.trim() ? `<p>${esc(l)}</p>` : ""))
      .join(""),
    enclosures: [
      ...(openHref ? [{ label: e.openLabel, href: openHref }] : []),
      ...(pdfHref && input.pdfFileId ? [{ label: e.pdfLabel, href: pdfHref }] : []),
    ],
    contentPartial: {
      name: "meeting-paper",
      source: meetingPaperMjml,
      vars: {
        paperHeading: input.kind === "agenda" ? "Agenda" : "",
        title: esc(e.letterTitle),
        subtitle: esc(e.kindWord),
        intro: esc(e.intro),
        factRows: paperFactRows(e),
        paperHtml: paperEmailBodyHtml(e.rows),
        moreText: e.more ? esc("The full minutes, with everything discussed, open from the button below.") : "",
      },
    },
    message: `${e.kindWord} posted for ${e.heading}`,
  };
}

/**
 * Tell the plan's people. Claims first, then bell and push, then email. Never throws:
 * what went wrong is in the result and the log row.
 */
export async function sendPaperNotice(input: PaperSendInput): Promise<PaperSendResult> {
  const { plan, orgId } = input;
  if (!plan.audience.length && !plan.addresses.length) return none("nobody", plan);
  const directus = getTypedDirectus() as never;
  if (!(await reminderSchema(directus))) return none("no-log", plan);
  const store = directusReminderStore(directus, { provisioned: true });
  const version = paperVersionKey(input.kind, input.blocks);

  const byClaim = new Map(plan.addresses.map((a) => [memberClaim(a.id), a]));
  const wanted = [...plan.audience, ...byClaim.keys()];
  const rows: ReminderLogRow[] = wanted.map((u) => ({
    organization: orgId,
    rule: "meeting",
    stage: "paper",
    reminder_key: keyOf(input.paperId, version, u),
    recipient: byClaim.has(u) ? null : u,
    entity_collection: "hoa_meeting_papers",
    entity_id: input.paperId,
    channels: byClaim.has(u) ? "email" : ["bell", "push", ...(plan.emailTo.includes(u) ? ["email"] : [])].join(","),
    result: "claimed",
  }));
  const claimed: Array<{ user: string; id: string }> = [];
  try {
    const ids = await store.insertLogs(rows);
    wanted.forEach((u, i) => claimed.push({ user: u, id: ids[i]! }));
  } catch (e) {
    if (!isNotUnique(e)) {
      console.error("[meeting-papers] claim failed; nothing sent:", (e as Error)?.message);
      return none("no-log", plan);
    }
    // Someone holds some of these keys (an earlier post of this version): claim the free ones one by one.
    for (let i = 0; i < wanted.length; i++) {
      try {
        claimed.push({ user: wanted[i]!, id: await store.insertLog(rows[i]!) });
      } catch (err) {
        if (!isNotUnique(err)) console.error("[meeting-papers] claim failed:", (err as Error)?.message);
      }
    }
  }
  const already = wanted.length - claimed.length;
  if (!claimed.length) return none("already-sent", plan, already);

  const users = claimed.map((c) => c.user).filter((u) => !byClaim.has(u));
  const unreached = claimed.flatMap((c) => byClaim.get(c.user) ?? []);
  const addresses = unreached.length ? await ensureUnsubscribeTokens(directus, unreached) : [];
  const ids = claimed.map((c) => c.id);
  const parts = paperEmailParts(input);
  const settle = async (result: "sent" | "failed", detail: string) => {
    try {
      await store.settleLogs(ids, { result, detail: detail.slice(0, 500), sent_at: new Date().toISOString() });
    } catch (e) {
      console.warn("[meeting-papers] settle failed", (e as Error).message);
    }
  };

  let bell = 0;
  let push = 0;
  let notifyError: string | null = null;
  if (users.length) try {
    const counts = await notifyUsers({
      organizationId: orgId,
      recipientUserIds: users,
      category: CATEGORY,
      subject: parts.subject,
      message: parts.message,
      collection: "hoa_meetings",
      item: String(input.meeting.id ?? ""),
      path: "/meetings",
      origin: (useRuntimeConfig().public.appUrl as string) || null,
      bell: true,
      push: true,
      email: null,
    });
    bell = counts.bell;
    push = counts.push;
  } catch (e) {
    notifyError = String((e as Error)?.message || e);
    console.error("[meeting-papers] bell and push failed:", notifyError);
  }

  const toEmail = users.filter((u) => plan.emailTo.includes(u));
  let email = 0;
  let emailError: string | null = null;
  const asked = toEmail.length + addresses.length;
  if (asked && !plan.demo) {
    try {
      email = await sendBrandedTransactionalEmail({
        organizationId: orgId,
        recipientUserIds: toEmail,
        recipientAddresses: addresses.map((a) => ({ email: a.email, first_name: a.first_name, memberId: a.id, unsubscribeToken: a.unsubscribe_token })),
        subject: parts.subject,
        heading: parts.heading,
        bodyHtml: parts.bodyHtml,
        enclosures: parts.enclosures,
        emailType: "notice",
        category: CATEGORY,
        contentPartial: parts.contentPartial,
        letter: true,
        preheader: parts.preheader,
        track: true,
      });
    } catch (e) {
      emailError = String((e as Error)?.message || e);
      console.error("[meeting-papers] email failed:", emailError);
    }
  }
  const emailFailed = Math.max(0, asked - email);
  const everythingFailed = (notifyError != null || !users.length) && (asked === 0 || email === 0);
  await settle(everythingFailed ? "failed" : "sent", `paper · bell ${bell} · push ${push} · email ${email}/${asked}${emailError ? ` · ${emailError}` : ""}${notifyError ? ` · ${notifyError}` : ""}`);
  return { skipped: null, told: claimed.length, bell, push, email, emailFailed, already, demo: plan.demo };
}
