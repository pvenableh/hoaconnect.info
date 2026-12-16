/**
 * Unified notification preferences — ONE model for both immediate notifications
 * (per-category email + in-app "bell") AND the daily/weekly digest email.
 *
 * Stored as a single JSON field `directus_users.notification_preferences`,
 * including the master email switch (`_email`). This deliberately unifies what
 * would otherwise scatter across collections — everything a member controls
 * about notifications lives here.
 *
 * NOT `directus_users.email_notifications`. That stock field is Directus's own
 * switch: Directus emails every new `directus_notifications` row, from its own
 * sender, to a user whose `email_notifications` is true — a second, unbranded
 * copy of everything the app already emails (Operator console, Session H). So
 * the app keeps that field false for everyone (`DIRECTUS_EMAIL_OFF` below) and
 * its own switch lives here instead.
 *
 * Semantics are OPT-IN: a missing key means the channel is ON. `_all: false`
 * mutes every channel and category. All logic here is pure + timezone-agnostic
 * (the caller passes the user's already-resolved local hour/weekday), so it's
 * unit-testable and shared by the settings UI, the send path, and the digest cron.
 */

export const NOTIFICATION_CATEGORIES = [
  { key: "announcement", label: "Announcements" },
  { key: "meeting", label: "Meetings" },
  { key: "payment", label: "Payments & dues" },
  { key: "document", label: "Documents" },
  { key: "request", label: "Requests" },
  { key: "task", label: "Tasks" },
  { key: "mention", label: "Mentions" },
  { key: "channel", label: "Channel messages" },
  { key: "comment", label: "Comments" },
  { key: "membership", label: "Membership" },
  // Proactive notices from the assistant (Parity Round 2, Phase 4). Added to
  // the shared list rather than special-cased, so the account Sheet renders a
  // toggle for it and the digest picks it up for free. A missing key means ON,
  // which is what puts existing members in without a backfill — and the notices
  // cron only ever escalates `urgent`/`high`, so defaulting in is a handful of
  // messages a month, not a feed.
  { key: "ai_insight", label: "Assistant insights" },
  // The phone line (docs/spec-phone-line.md §9.2): voicemails left for you, and
  // the 80% / 100% spend notices to admins. A missing key is ON, so nobody
  // needs a backfill.
  { key: "phone", label: "Phone line" },
] as const;

export type NotificationCategory = (typeof NOTIFICATION_CATEGORIES)[number]["key"];

/**
 * Spread into every `createUser`, and written on every preferences save, so
 * Directus's own per-notification email stays off (see the header). Never write
 * `email_notifications` true; `notifyUsers` also turns it off for a straggler.
 */
export const DIRECTUS_EMAIL_OFF = { email_notifications: false } as const;

const CATEGORY_KEYS = NOTIFICATION_CATEGORIES.map((c) => c.key) as NotificationCategory[];

export type DigestCadence = "daily" | "weekdays" | "weekly" | "off";

export const DIGEST_SECTIONS = [
  { key: "announcements", label: "New announcements" },
  { key: "meetings", label: "Upcoming meetings" },
  { key: "payments", label: "Dues & payments due" },
  { key: "documents", label: "New documents" },
  { key: "requests", label: "Open requests & tasks" },
] as const;

export type DigestSection = (typeof DIGEST_SECTIONS)[number]["key"];

const SECTION_KEYS = DIGEST_SECTIONS.map((s) => s.key) as DigestSection[];

/**
 * The stored JSON blob. Category channels are `<category>` (email) and
 * `<category>_bell` (in-app), each defaulting to on; the digest fields live in
 * the same object. Typed loosely because it's a free-form JSON column.
 */
export interface NotificationPreferences {
  /** Master mute across every channel + category (false = muted). */
  _all?: boolean;
  /** The app's master EMAIL switch (false = no app email). Missing = on. */
  _email?: boolean;
  digest_enabled?: boolean;
  digest_cadence?: DigestCadence;
  /** Local send hour, 0–23. */
  digest_hour?: number;
  digest_sections?: DigestSection[];
  /** `<category>` and `<category>_bell` booleans (missing = on). */
  [key: string]: unknown;
}

export const DIGEST_DEFAULTS = {
  enabled: false,
  cadence: "weekly" as DigestCadence,
  hour: 8,
  sections: [...SECTION_KEYS],
};

// ── Immediate-notification gating ────────────────────────────────────────────

/** True when the user has muted everything (`_all: false`). */
export function allMuted(prefs?: NotificationPreferences | null): boolean {
  return prefs?._all === false;
}

/**
 * Is the app's master email switch on (`_email`, missing = on)? This alone stops
 * an essential email (dues, violations); everything else also checks the rest.
 */
export function emailMasterOn(prefs?: NotificationPreferences | null): boolean {
  return prefs?._email !== false;
}

/**
 * May we send an EMAIL for this category? Respects the master email switch
 * (`_email`), the master mute (`_all`), and the per-category opt-out
 * (default on).
 */
export function emailAllowed(
  prefs: NotificationPreferences | null | undefined,
  category: NotificationCategory
): boolean {
  if (!emailMasterOn(prefs)) return false;
  if (allMuted(prefs)) return false;
  return prefs?.[category] !== false;
}

/** May we show an in-app (bell) notification for this category? */
export function bellAllowed(
  prefs: NotificationPreferences | null | undefined,
  category: NotificationCategory
): boolean {
  if (allMuted(prefs)) return false;
  return prefs?.[`${category}_bell`] !== false;
}

// ── Payment notices (docs/spec-payments-owner.md §6, D-12) ───────────────────

/**
 * The owner's notices about money. An `optional` one has its own switch (a key
 * in the same JSON blob, missing = on) that stops its email and push. The rest
 * are always sent: the law or the signed authorization requires them, or money
 * is at stake.
 */
export const PAYMENT_NOTICES = [
  { key: "payment_posted", label: "New bills", optional: true },
  { key: "payment_received", label: "Payments received", optional: true },
  { key: "payment_on_its_way", label: "Bank payments on their way", optional: true },
  { key: "credit_issued", label: "Credits added to your account", optional: true },
  { key: "payment_refunded", label: "Refunds", optional: true },
  { key: "payment_failed", label: "Failed payments", optional: false },
  { key: "autopay_ten_day", label: "Autopay amount changes", optional: false },
  { key: "autopay_three_day", label: "Autopay reminders", optional: false },
  { key: "autopay_failed", label: "Failed autopay", optional: false },
  { key: "autopay_over_ceiling", label: "Autopay over your limit", optional: false },
  { key: "autopay_changed", label: "Autopay turned on or off", optional: false },
  { key: "payment_verify_bank", label: "Bank account verification", optional: false },
  { key: "statement_year_end", label: "Year-end statement", optional: true },
] as const;

export type PaymentNoticeKind = (typeof PAYMENT_NOTICES)[number]["key"];
export type OptionalPaymentNotice = Extract<(typeof PAYMENT_NOTICES)[number], { optional: true }>["key"];
type PaymentNoticeRow = (typeof PAYMENT_NOTICES)[number];
export const OPTIONAL_PAYMENT_NOTICES = PAYMENT_NOTICES.filter((n): n is Extract<PaymentNoticeRow, { optional: true }> => n.optional);

export function paymentNoticeOptional(kind: PaymentNoticeKind): boolean {
  return PAYMENT_NOTICES.some((n) => n.key === kind && n.optional);
}

/**
 * May this notice go by this channel, as far as its own switch goes? The bell
 * row is always written (the bell is the record; `payment_bell` still mutes it).
 * The category and master switches are checked separately.
 */
export function paymentNoticeAllowed(
  prefs: NotificationPreferences | null | undefined,
  kind: PaymentNoticeKind,
  channel: "email" | "push" | "bell"
): boolean {
  if (channel === "bell" || !paymentNoticeOptional(kind)) return true;
  return prefs?.[kind] !== false;
}

/** An always-sent notice: its email skips the mutes and the master switch too. */
export function paymentNoticeMandatory(kind: PaymentNoticeKind | null | undefined): boolean {
  return !!kind && !paymentNoticeOptional(kind);
}

// ── Digest ───────────────────────────────────────────────────────────────────

export function digestEnabled(prefs?: NotificationPreferences | null): boolean {
  return prefs?.digest_enabled === true;
}

export function digestCadence(prefs?: NotificationPreferences | null): DigestCadence {
  const c = prefs?.digest_cadence;
  return c === "daily" || c === "weekdays" || c === "weekly" || c === "off"
    ? c
    : DIGEST_DEFAULTS.cadence;
}

export function digestHour(prefs?: NotificationPreferences | null): number {
  const h = Number(prefs?.digest_hour);
  return Number.isInteger(h) && h >= 0 && h <= 23 ? h : DIGEST_DEFAULTS.hour;
}

export function digestSections(prefs?: NotificationPreferences | null): DigestSection[] {
  const s = prefs?.digest_sections;
  if (Array.isArray(s)) {
    const filtered = s.filter((k): k is DigestSection => SECTION_KEYS.includes(k as DigestSection));
    return filtered.length ? filtered : DIGEST_DEFAULTS.sections;
  }
  return DIGEST_DEFAULTS.sections;
}

/**
 * Should this user's digest fire now? The caller passes the user's local hour
 * (0–23) and weekday (0=Sun … 6=Sat), computed from their timezone. `weekly`
 * fires Mondays only; `weekdays` skips Sat/Sun; `off`/disabled never fire.
 */
export function shouldSendDigest(
  prefs: NotificationPreferences | null | undefined,
  localHour: number,
  localDow: number
): boolean {
  if (!digestEnabled(prefs)) return false;
  const cadence = digestCadence(prefs);
  if (cadence === "off") return false;
  if (localHour !== digestHour(prefs)) return false;
  if (cadence === "weekly") return localDow === 1;
  if (cadence === "weekdays") return localDow >= 1 && localDow <= 5;
  return true; // daily
}

// ── Sanitization (write path) ────────────────────────────────────────────────

/**
 * Coerce arbitrary client input into a well-formed preferences blob: only known
 * keys, correct types. Keeps the JSON column tidy and injection-free.
 */
export function sanitizePreferences(input: unknown): NotificationPreferences {
  const src = (input && typeof input === "object" ? input : {}) as Record<string, unknown>;
  const out: NotificationPreferences = {};

  if (typeof src._all === "boolean") out._all = src._all;
  if (typeof src._email === "boolean") out._email = src._email;

  for (const cat of CATEGORY_KEYS) {
    if (typeof src[cat] === "boolean") out[cat] = src[cat] as boolean;
    const bell = `${cat}_bell`;
    if (typeof src[bell] === "boolean") out[bell] = src[bell] as boolean;
  }

  for (const n of OPTIONAL_PAYMENT_NOTICES) {
    if (typeof src[n.key] === "boolean") out[n.key] = src[n.key] as boolean;
  }

  if (typeof src.digest_enabled === "boolean") out.digest_enabled = src.digest_enabled;
  if (
    src.digest_cadence === "daily" ||
    src.digest_cadence === "weekdays" ||
    src.digest_cadence === "weekly" ||
    src.digest_cadence === "off"
  ) {
    out.digest_cadence = src.digest_cadence;
  }
  const h = Number(src.digest_hour);
  if (Number.isInteger(h) && h >= 0 && h <= 23) out.digest_hour = h;
  if (Array.isArray(src.digest_sections)) {
    out.digest_sections = src.digest_sections.filter((k): k is DigestSection =>
      SECTION_KEYS.includes(k as DigestSection)
    );
  }

  return out;
}
