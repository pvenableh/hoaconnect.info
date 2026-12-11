/**
 * The order `/approvals` lists money approvals in (docs/plan-ux-rollout.md
 * W6.1, §2.9 Queues: "what waits longest on me" first).
 *
 * 1. Waiting on me: open, and the server says I may decide (`canDecide`).
 * 2. Still open: waiting on others, or `cannot_approve`.
 * 3. Closed (approved, rejected, superseded): newest decision first.
 *
 * Inside the two open groups the oldest request leads. Stable for ties.
 */
export interface OrderableApproval {
  readonly state: string;
  readonly canDecide: boolean;
  readonly date_created: string | null;
  readonly decided_at?: string | null;
}

const OPEN = new Set(["pending", "cannot_approve"]);

export function approvalGroup(a: OrderableApproval): 0 | 1 | 2 {
  if (a.state === "pending" && a.canDecide) return 0;
  return OPEN.has(a.state) ? 1 : 2;
}

const time = (d: string | null | undefined) => {
  const t = d ? Date.parse(d) : NaN;
  return Number.isFinite(t) ? t : null;
};

export function orderApprovals<T extends OrderableApproval>(items: readonly T[]): T[] {
  return items
    .map((a, i) => ({ a, i, g: approvalGroup(a) }))
    .sort((x, y) => {
      if (x.g !== y.g) return x.g - y.g;
      if (x.g === 2) {
        const tx = time(x.a.decided_at ?? x.a.date_created);
        const ty = time(y.a.decided_at ?? y.a.date_created);
        if (tx !== ty) return (ty ?? -Infinity) - (tx ?? -Infinity);
      } else {
        const tx = time(x.a.date_created);
        const ty = time(y.a.date_created);
        if (tx !== ty) return (tx ?? Infinity) - (ty ?? Infinity);
      }
      return x.i - y.i;
    })
    .map((x) => x.a);
}

/** Days since a request, in the queue's short form: "today", "1 d", "12 d". */
export function approvalAge(created: string | null | undefined, now: Date = new Date()): string {
  const t = time(created);
  if (t == null) return "";
  const days = Math.floor((now.getTime() - t) / 86_400_000);
  return days <= 0 ? "today" : `${days} d`;
}
