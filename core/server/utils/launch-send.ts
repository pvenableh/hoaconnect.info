/**
 * Sending the launch kit (package 5.3b, spec-payments-onboarding §4.6–4.7).
 *
 * The send is one `hoa_emails` row, found through `launch_kits.email` (the
 * emails collection has no `kind`), enqueued as the send queue enqueues: one
 * `hoa_email_recipients` row per address, each carrying its household's own
 * email (bill lines and the real pay link) as the `launch_body` merge value.
 *
 * Private mode (N5: `OUTBOUND_EMAIL_ONLY_TO`, one platform-wide switch) is
 * checked here, per row, at enqueue (`holdPrivateRows`): an address not on the
 * list is written `suppressed: private` and never claimed. `sendgrid.ts` would
 * hold it too, but reports a held message as accepted, so leaving it there would
 * count it as sent. The kit's counts read the rows: "9 held (private), 1 sent".
 *
 * Idempotent: the kit points at its email once (a compare-and-set on
 * `launch_kits.email`), and every row's key is `launch:<kit>:<household>:<address>`,
 * so a second press, or two at once, writes nothing new.
 */
import { createHash } from "node:crypto";
import { createItem, deleteItem, readItems, updateItem, updateItems } from "@directus/sdk";
import type { LaunchHousehold } from "#core/shared/money/launch-kit";
import { INLINE_MAX } from "./email-send-constants";
import { holdPrivateRows, writeSnapshot } from "./email-send-enqueue";
import {
  directusRecipientStore,
  emailQueueSchema,
  manualRunKey,
  SendInProgress,
  ZERO_COUNTS,
  type NewRow,
  type RecipientStore,
} from "./email-send-queue";
import { runInlineTick } from "./email-send-tick";
import { emailComplianceSchema } from "./email-compliance";
import { kitChanged, kitWords, renderHouseholdEmail, launchWays, sendLinksFor, type LaunchContext } from "./launch-kit";
import { outboundAllowList } from "./sendgrid";
import type { IssuedPayLink } from "./pay-links";

/** The merge value each row carries: that household's whole email. */
export const LAUNCH_BODY_FIELD = "launch_body";
export const LAUNCH_EMAIL_CONTENT = `{{${LAUNCH_BODY_FIELD}}}`;

const MAX_KEY = 160;
/** Most rows per createItems at enqueue. */
export const SNAPSHOT_ROWS = 100;
/** Each row carries a whole letter: a createItems request stays under Directus' 1 MB default payload cap. */
export const SNAPSHOT_BYTES = 700_000;

export const snapshotBatchSize = (rows: NewRow[]): number => {
  const largest = Math.max(1, ...rows.map((r) => Buffer.byteLength(JSON.stringify(r))));
  return Math.min(SNAPSHOT_ROWS, Math.max(1, Math.floor(SNAPSHOT_BYTES / largest)));
};

/** `launch:<kitId>:<householdId>:<address>`; the address hashed only if the key would overflow the column. */
export function launchDedupeKey(kitId: string, householdId: string, address: string): string {
  const a = address.trim().toLowerCase();
  const key = `launch:${kitId}:${householdId}:${a}`;
  return key.length <= MAX_KEY ? key : `launch:${kitId}:${householdId}:#${createHash("sha256").update(a).digest("hex")}`;
}

/**
 * The rows of the send, in household order: every address of every household
 * with one (the billed member, co-owners, billing representatives; each copy
 * carries the household's link, D-155), then the private hold.
 */
export function planLaunchSend(input: {
  kitId: string;
  emailId: string;
  runKey: string;
  households: LaunchHousehold[];
  allow: string[] | null;
  render: (household: LaunchHousehold) => string;
}) {
  const rows: NewRow[] = [];
  let position = 0;
  for (const h of input.households) {
    if (!h.recipients.length) continue;
    const body = input.render(h);
    for (const r of h.recipients) {
      rows.push({
        email: input.emailId,
        run_key: input.runKey,
        kind: "member",
        position: ++position,
        dedupe_key: launchDedupeKey(input.kitId, h.memberId, r.email),
        member: r.memberId,
        recipient_email: r.email,
        recipient_name: r.name,
        status: "queued",
        member_fields: { [LAUNCH_BODY_FIELD]: body },
        copies: null,
      });
    }
  }
  return holdPrivateRows(rows, input.allow);
}

// ── What the kit shows ──────────────────────────────────────────────────────

export interface LaunchSendStatus {
  emailId: string;
  /** preparing → sending → done. */
  phase: "preparing" | "sending" | "done";
  startedAt: string | null;
  /** Rows written: one per address. */
  rows: number;
  /** Waiting or being delivered. */
  queued: number;
  sent: number;
  failed: number;
  /** Handed to SendGrid with no answer: may have gone. */
  unknown: number;
  /** Held while HOA Connect is private: never sent. */
  held: number;
  /** Bounced addresses and the like. */
  suppressed: number;
}

export async function launchSendStatus(store: RecipientStore, emailId: string): Promise<LaunchSendStatus | null> {
  const email = await store.readEmail(emailId);
  if (!email) return null;
  const runKey = email.send_run_key;
  const c = runKey ? await store.counts(emailId, runKey) : { ...ZERO_COUNTS };
  const by = runKey && c.suppressed && store.suppressedReasons ? await store.suppressedReasons(emailId, runKey) : {};
  const held = Math.min(c.suppressed, by.private ?? 0);
  const busy = c.queued + c.claimed;
  return {
    emailId,
    phase: email.total_recipients == null ? "preparing" : busy ? "sending" : "done",
    startedAt: email.send_started_at ?? null,
    rows: busy + c.sent + c.failed + c.unknown + c.suppressed,
    queued: busy,
    sent: c.sent,
    failed: c.failed,
    unknown: c.unknown,
    held,
    suppressed: c.suppressed - held,
  };
}

// ── The send ────────────────────────────────────────────────────────────────

export interface LaunchSendDeps {
  store: RecipientStore;
  /** Writes the `hoa_emails` row as a draft; answers its id. */
  createEmail(data: Record<string, unknown>, userId: string): Promise<string>;
  deleteEmail(emailId: string): Promise<void>;
  /** Points the kit at this email only when it points at none; answers the email the kit points at afterwards. */
  claimKit(kitId: string, emailId: string): Promise<string | null>;
  /** Unpoints the kit, only from this email. */
  releaseKit(kitId: string, emailId: string): Promise<void>;
  /** One delivery run, inside the request (small sends). */
  tick(emailId: string): Promise<unknown>;
  now(): number;
}

export const HELD_SENTENCE = "Held: HOA Connect is private, so nobody outside OUTBOUND_EMAIL_ONLY_TO was sent this.";

const refuse = (statusCode: number, reason: string, message: string) => createError({ statusCode, message, data: { reason } });

export interface LaunchSendAnswer {
  /** True when this press wrote nothing: the kit was already sent. */
  already: boolean;
  /** The addresses mail goes to while private; null when not private. */
  privateTo: string[] | null;
  send: LaunchSendStatus | null;
}

export async function sendLaunchKit(ctx: LaunchContext, userId: string, deps: LaunchSendDeps): Promise<LaunchSendAnswer> {
  const kit = ctx.kit!;
  const kitId = String(kit.id);
  const allow = outboundAllowList();
  const existing = kit.email ? String(typeof kit.email === "object" ? kit.email.id : kit.email) : null;
  if (existing) return { already: true, privateTo: allow, send: await launchSendStatus(deps.store, existing) };

  if (!kit.previewed_at) throw refuse(409, "not_previewed", "Open the preview once before sending.");
  if (kitChanged(ctx)) throw refuse(409, "kit_changed", "Figures have changed since this kit was made. Make It Again first.");
  const households = ctx.plan.households.filter((h) => h.recipients.length);
  if (!households.length) throw refuse(422, "no_email", "No household has an email address. Print the letters instead.");

  const links = await sendLinksFor(ctx, households);
  const { subject } = kitWords(ctx);
  const emailId = await deps.createEmail(
    {
      organization: ctx.orgId,
      status: "draft",
      subject,
      content: LAUNCH_EMAIL_CONTENT,
      // Money owed: transactional, so community-email opt-outs do not hold it; a bounce does (§4.7).
      email_type: "notice",
      email_class: "essential",
      content_mode: "mjml",
      include_board_footer: false,
      visibility: "private",
      recipient_filter: "custom",
      recipient_ids: [...new Set(households.flatMap((h) => h.recipients.map((r) => r.memberId)))],
    },
    userId,
  );

  const pointed = await deps.claimKit(kitId, emailId);
  if (pointed !== emailId) {
    // Another press got there first: this one writes nothing.
    await deps.deleteEmail(emailId).catch(() => {});
    return { already: true, privateTo: allow, send: pointed ? await launchSendStatus(deps.store, pointed) : null };
  }

  const runKey = manualRunKey(deps.now());
  const ways = await launchWays(ctx, households);
  const plan = planLaunchSend({
    kitId,
    emailId,
    runKey,
    households,
    allow,
    render: (h) => renderHouseholdEmail(ctx, h, (links.get(h.memberId) as IssuedPayLink | null | undefined) ?? null, { preview: false, waysLines: ways.get(h.memberId) }).html,
  });
  try {
    await writeSnapshot(deps.store, {
      emailId,
      runKey,
      rows: plan.rows,
      total: plan.total,
      suppressedCount: plan.suppressedCount,
      worker: "inline",
      clock: { now: deps.now },
      expect: (status) => status === "draft",
      restoreStatus: "draft",
      batchSize: snapshotBatchSize(plan.rows),
    });
  } catch (e) {
    await deps.releaseKit(kitId, emailId).catch(() => {});
    await deps.deleteEmail(emailId).catch(() => {});
    if (e instanceof SendInProgress) throw refuse(409, "send_in_progress", "This kit is being sent. Wait a moment.");
    throw e;
  }

  if (plan.total === 0) {
    // Every row held: nothing to deliver. Closed here, in words that say so.
    const at = new Date(deps.now()).toISOString();
    await deps.store.updateEmail(emailId, {
      status: "failed",
      send_finished_at: at,
      sent_at: at,
      total_sent: 0,
      total_failed: 0,
      total_unknown: 0,
      total_suppressed: plan.suppressedCount,
      send_errors: [HELD_SENTENCE],
      recipient_count: 0,
      delivered_count: 0,
      failed_count: 0,
    });
  } else if (plan.total <= INLINE_MAX) {
    // Small sends go now; larger ones the queue's tick delivers.
    await deps.tick(emailId).catch((e) => console.error("[launch-send] inline tick failed:", e));
  }
  return { already: false, privateTo: allow, send: await launchSendStatus(deps.store, emailId) };
}

// ── Production wiring ───────────────────────────────────────────────────────

export async function launchSendDeps(): Promise<LaunchSendDeps> {
  const directus = getTypedDirectus();
  if (!(await emailQueueSchema(directus))) {
    throw createError({ statusCode: 503, message: "Sending is not set up on this server yet.", data: { reason: "queue_missing" } });
  }
  const schema = await emailComplianceSchema(directus);
  return {
    store: directusRecipientStore(directus),
    async createEmail(data, userId) {
      const { email_class, ...rest } = data;
      const row = (await directus.request(
        createItem("hoa_emails" as never, { ...rest, ...(schema.emailClass ? { email_class } : {}) } as never),
      )) as unknown as { id: string };
      // App-token creates are authored as the token's user: name the sender.
      await directus.request(updateItem("hoa_emails" as never, row.id, { user_created: userId } as never)).catch(() => {});
      return String(row.id);
    },
    async deleteEmail(emailId) {
      await directus.request(deleteItem("hoa_emails" as never, emailId));
    },
    async claimKit(kitId, emailId) {
      await directus.request(
        updateItems("launch_kits" as never, { filter: { id: { _eq: kitId }, email: { _null: true } }, limit: 1 } as never, { email: emailId } as never),
      );
      const rows = (await directus.request(
        readItems("launch_kits" as never, { filter: { id: { _eq: kitId } } as never, fields: ["email"] as never, limit: 1 }),
      )) as any[];
      const v = rows?.[0]?.email;
      return v ? String(typeof v === "object" ? v.id : v) : null;
    },
    async releaseKit(kitId, emailId) {
      await directus.request(
        updateItems("launch_kits" as never, { filter: { id: { _eq: kitId }, email: { _eq: emailId } }, limit: 1 } as never, { email: null } as never),
      );
    },
    tick: (emailId) => runInlineTick(emailId),
    now: () => Date.now(),
  };
}
