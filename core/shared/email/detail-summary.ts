/**
 * One email's page on a phone (docs/plan-ux-rollout.md W9.4): a facts sentence
 * ("Sent Dec 3 to 42 · 26 opened · 1 bounced") and its recipients grouped by
 * what happened to them. Pure, from what the page already reads: the email,
 * its recipient rows, and the activity route's unique opens and events.
 */
import { recipientChip } from "./send-progress";

export interface DetailRecipientLike {
  id?: string | null;
  recipient_email?: string | null;
  recipient_name?: string | null;
  status?: string | null;
  delivery_status?: string | null;
  suppressed_reason?: string | null;
  kind?: string | null;
}

export interface DetailEmailLike {
  status?: string | null;
  sent_at?: string | null;
  scheduled_at?: string | null;
  recipient_count?: number | null;
  failed_count?: number | null;
}

const isBounced = (r: DetailRecipientLike) => r.delivery_status === "bounced" || r.status === "bounced";
const isFailed = (r: DetailRecipientLike) => !isBounced(r) && r.status === "failed";
const plural = (n: number, one: string, other: string) => `${n} ${n === 1 ? one : other}`;

function shortDate(iso: string, nowMs: number, withTime = false): string {
  const d = new Date(iso);
  const sameYear = d.getFullYear() === new Date(nowMs).getFullYear();
  return d.toLocaleDateString("en-US", {
    month: "short",
    day: "numeric",
    ...(sameYear ? {} : { year: "numeric" }),
    ...(withTime ? { hour: "numeric", minute: "2-digit" } : {}),
  });
}

/**
 * The sentence under the subject. `uniqueOpens` is null until the activity has
 * loaded (or for an email that was never sent): opens are left out, not "0".
 */
export function emailFactsSentence(
  email: DetailEmailLike,
  recipients: DetailRecipientLike[],
  opts: { uniqueOpens?: number | null; bounces?: number | null; nowMs?: number } = {},
): string {
  const nowMs = opts.nowMs ?? Date.now();
  const members = recipients.filter((r) => r.kind !== "copy");
  const total = email.recipient_count || members.length;
  const to = total ? ` to ${total}` : "";
  const bounced = recipients.length ? recipients.filter(isBounced).length : (opts.bounces ?? 0);
  const failed = recipients.length ? recipients.filter(isFailed).length : (email.failed_count ?? 0);

  const outcome = (): string[] => {
    const parts: string[] = [];
    if (opts.uniqueOpens != null) parts.push(`${opts.uniqueOpens} opened`);
    if (bounced) parts.push(`${bounced} bounced`);
    if (failed) parts.push(`${failed} failed`);
    return parts;
  };

  switch (email.status) {
    case "sent": {
      const when = email.sent_at ? ` ${shortDate(email.sent_at, nowMs)}` : "";
      return [`Sent${when}${to}`, ...outcome()].join(" · ");
    }
    case "failed": {
      const when = email.sent_at ? ` ${shortDate(email.sent_at, nowMs)}` : "";
      return [`Tried${when}${to}`, ...outcome()].join(" · ");
    }
    case "sending":
      return [`Sending${to}`, ...outcome()].join(" · ");
    case "paused":
      return [`Paused while sending${to}`, ...outcome()].join(" · ");
    case "scheduled": {
      const when = email.scheduled_at ? ` for ${shortDate(email.scheduled_at, nowMs, true)}` : "";
      return `Scheduled${when}${to}`;
    }
    default:
      return total ? `Draft · ${plural(total, "recipient", "recipients")}` : "Draft · no recipients yet";
  }
}

export type RecipientGroupKey = "opened" | "not_opened" | "problem" | "unknown" | "held" | "waiting";

export interface RecipientGroup<R extends DetailRecipientLike = DetailRecipientLike> {
  key: RecipientGroupKey;
  label: string;
  rows: R[];
}

const GROUP_ORDER: RecipientGroupKey[] = ["opened", "not_opened", "problem", "unknown", "held", "waiting"];

/** Lower-cased addresses that opened or clicked, from the activity events the page read. */
export function openedAddresses(events: { event?: string | null; email?: string | null }[]): Set<string> {
  const out = new Set<string>();
  for (const e of events) {
    if ((e.event === "open" || e.event === "click") && e.email) out.add(e.email.trim().toLowerCase());
  }
  return out;
}

/**
 * Recipients grouped by what happened: Opened · Not opened yet · Bounced or
 * failed · Unknown · Held back · Not sent yet. Empty groups are left out.
 * `opensKnown` false (no activity read) names the delivered group "Delivered"
 * instead of "Not opened yet", since nobody can be said not to have opened.
 */
export function groupRecipients<R extends DetailRecipientLike>(
  rows: R[],
  opened: Set<string>,
  opensKnown: boolean,
): RecipientGroup<R>[] {
  const buckets = new Map<RecipientGroupKey, R[]>(GROUP_ORDER.map((k) => [k, []]));
  for (const row of rows) {
    let key: RecipientGroupKey;
    if (isBounced(row) || row.status === "failed") key = "problem";
    else if (row.recipient_email && opened.has(row.recipient_email.trim().toLowerCase())) key = "opened";
    else if (row.status === "unknown") key = "unknown";
    else if (row.status === "suppressed") key = "held";
    else if (row.status === "sent" || row.status === "delivered" || row.delivery_status === "delivered") key = "not_opened";
    else key = "waiting";
    buckets.get(key)!.push(row);
  }
  const labels: Record<RecipientGroupKey, string> = {
    opened: "Opened",
    not_opened: opensKnown ? "Not opened yet" : "Delivered",
    problem: "Bounced or failed",
    unknown: "Unknown",
    held: "Held back",
    waiting: "Not sent yet",
  };
  return GROUP_ORDER.filter((k) => buckets.get(k)!.length).map((k) => ({ key: k, label: labels[k], rows: buckets.get(k)! }));
}

/** A recipient row's status dot and word, from the queue's one wording. */
export function recipientDot(row: DetailRecipientLike): { tone: "ok" | "warn" | "bad" | "neutral"; label: string } {
  const chip = recipientChip(row);
  return { tone: chip.tone === "muted" ? "neutral" : chip.tone, label: chip.label };
}
