/**
 * The billing worker's owner notices (docs/spec-payments-owner.md §6): which
 * channels a member gets, the new bills of this run, the year-end statement,
 * and the treasurer's word when an autopay notice cannot be emailed. The worker
 * has no Nuxt, so it cannot use `notifyUsers`; sending is passed in.
 */
import { chargePostedNotices, postedNoticeDue, type PostedAutopay, type PostedCharge } from "../../core/shared/billing/posted-notices";
import { isHeldCharge } from "../../core/shared/money/paid-ahead";
import {
  allMuted,
  bellAllowed,
  emailAllowed,
  paymentNoticeAllowed,
  paymentNoticeMandatory,
  type NotificationPreferences,
  type PaymentNoticeKind,
} from "../../core/shared/notifications/preferences";

export interface OwnerNotice {
  notice: PaymentNoticeKind;
  subject: string;
  /** The body, plain. */
  message: string;
  /** The button; `path` is under the community's portal, `href` anywhere else. */
  cta: { label: string; path: string; href?: string };
}

/** The same answers `notifyUsers` gives for a payment notice. A bounced address gets no email, ever. */
export function ownerChannels(
  prefs: NotificationPreferences | null | undefined,
  notice: PaymentNoticeKind,
  opts: { bounced?: boolean } = {},
): { bell: boolean; push: boolean; email: boolean } {
  const bell = bellAllowed(prefs, "payment");
  return {
    bell,
    push: bell && !allMuted(prefs) && paymentNoticeAllowed(prefs, notice, "push"),
    email:
      !opts.bounced &&
      (paymentNoticeMandatory(notice) || (paymentNoticeAllowed(prefs, notice, "email") && emailAllowed(prefs, "payment"))),
  };
}

export interface PostedPassDeps {
  /** True when the member was told by any channel. */
  send(memberId: string, notice: OwnerNotice): Promise<boolean>;
  /** Stamp `metadata.posted_notice_at` on the charges. */
  stamp(chargeIds: string[]): Promise<void>;
  /** Stamp `metadata.posted_notice_held` on charges whose home is held (PB.A). */
  hold?(chargeIds: string[]): Promise<void>;
  log(line: string): void;
  /** Members → their pay link, for those that get one: the email's button opens it (spec-pay-link §8.1). */
  payUrls?(memberIds: string[]): Promise<Map<string, string>>;
}

const metaOf = (v: unknown): Record<string, unknown> => (v && typeof v === "object" ? (v as Record<string, unknown>) : {});

/**
 * One "new bill" notice per bill among the charges this run created (not a
 * re-read). A charge of a held home (PB.A: "Hold January notices until
 * paid-ahead credits are posted") is not told: it is stamped
 * `posted_notice_held`, and told by the first run after its home's credit
 * posts, with the credit applied, so a notice is never sent and corrected.
 */
export async function runPostedNotices(
  input: {
    /** The charges this run posted: the schedule pass's and the late-fee pass's. */
    charges: PostedCharge[];
    /** Every charge of the community: the ones held earlier are told from here once released. */
    earlier?: PostedCharge[];
    /** Held homes, `member|unit` (paid-ahead.ts `heldHomes`). */
    held?: ReadonlySet<string>;
    methods: Array<PostedAutopay & { member: string; status?: string | null }>;
    memberIds: string[];
    fundNames: Record<string, string>;
    today: string;
    testMode: boolean;
    dryRun: boolean;
  },
  deps: PostedPassDeps,
): Promise<number> {
  const autopay = new Map(input.methods.map((m) => [m.member, m]));
  const held = input.held ?? new Set<string>();
  const fresh = new Set(input.charges.map((c) => c.id));
  const holding = input.charges.filter((c) => isHeldCharge(c, held));
  const released = (input.earlier ?? []).filter((c) => {
    const meta = metaOf(c.metadata);
    return !fresh.has(c.id) && !!meta.posted_notice_held && !meta.posted_notice_at && !isHeldCharge(c, held);
  });
  const toHold = holding.filter((c) => postedNoticeDue(c) && !metaOf(c.metadata).posted_notice_held).map((c) => c.id);
  if (toHold.length) {
    if (input.dryRun) deps.log(`   would hold ${toHold.length} new-bill notice(s): paid-ahead credits not posted yet`);
    else if (deps.hold) await deps.hold(toHold);
  }
  const notices = chargePostedNotices(
    [...input.charges.filter((c) => !isHeldCharge(c, held)), ...released],
    input.memberIds.map((id) => ({ id, autopay: autopay.get(id) ?? null })),
    input.today,
    input.fundNames,
  );
  let told = 0;
  // Every home's link in one read and one write, before the first email.
  const urls = !input.dryRun && notices.length ? await deps.payUrls?.(notices.map((n) => n.memberId)) : undefined;
  for (const n of notices) {
    if (input.dryRun) {
      deps.log(`   would tell member ${n.memberId}: ${n.subject} · ${n.message}`);
      continue;
    }
    const sent = await deps.send(n.memberId, {
      notice: "payment_posted",
      subject: input.testMode ? `${n.subject} (test mode)` : n.subject,
      message: n.message,
      // The button opens the link; the bell and push keep `/payments` (their `path`).
      cta: urls?.has(n.memberId) ? { ...n.cta, href: urls.get(n.memberId)! } : n.cta,
    });
    if (!sent) continue;
    await deps.stamp(n.chargeIds);
    told++;
  }
  return told;
}

// ── Year-end statement ──────────────────────────────────────────────────────

/** The year whose statement is announced on `asOf`: from January 2, through January. */
export function yearEndYear(asOf: string): number | null {
  const [y, m, d] = asOf.slice(0, 10).split("-").map(Number);
  return m === 1 && d! >= 2 ? y! - 1 : null;
}

const listOf = (v: unknown): string[] => (Array.isArray(v) ? v.map(String) : []);

export interface YearEndCharge {
  id: string;
  member?: string | null;
  due_date?: string | null;
  date_created?: string | null;
  metadata?: unknown;
}

/**
 * The households with lines last year that have not been told: the member, and
 * the charge (their latest of that year) the telling is stamped on.
 */
export function yearEndRecipients(charges: YearEndCharge[], year: number): Array<{ member: string; chargeId: string }> {
  const prefix = String(year);
  const told = new Set<string>();
  const latest = new Map<string, { id: string; day: string }>();
  for (const c of charges) {
    if (!c.member) continue;
    const meta = (c.metadata && typeof c.metadata === "object" ? c.metadata : {}) as Record<string, unknown>;
    if (listOf(meta.year_end_notices).includes(prefix)) told.add(c.member);
    const day = String(c.due_date || c.date_created || "").slice(0, 10);
    if (!day.startsWith(prefix)) continue;
    const prior = latest.get(c.member);
    if (!prior || day > prior.day) latest.set(c.member, { id: c.id, day });
  }
  return [...latest].filter(([member]) => !told.has(member)).map(([member, c]) => ({ member, chargeId: c.id }));
}

export function yearEndNotice(year: number, href: string, testMode: boolean): OwnerNotice {
  return {
    notice: "statement_year_end",
    subject: `Your ${year} year-end statement${testMode ? " (test mode)" : ""}`,
    message: `Your statement for ${year} is ready: what was billed, what you paid, and each fund.`,
    cta: { label: "Download Statement", path: "/payments/account", ...(href ? { href } : {}) },
  };
}

// ── An autopay notice that cannot be emailed (§6.5) ─────────────────────────

const addDays = (iso: string, n: number): string => {
  const [y, m, d] = iso.slice(0, 10).split("-").map(Number);
  return new Date(Date.UTC(y!, m! - 1, d! + n)).toISOString().slice(0, 10);
};

/** Has this run waited three days past its due day? The due day is the oldest of its charges'. */
export function noticeWaitedTooLong(dueDates: Array<string | null | undefined>, asOf: string): boolean {
  const due = dueDates.filter((d): d is string => !!d).map((d) => d.slice(0, 10)).sort()[0];
  return !!due && asOf >= addDays(due, 3);
}

export const blockedNoticeMessage = (unit: string): string =>
  `Autopay for ${unit} is waiting: we could not email the owner the notice the law requires.`;
