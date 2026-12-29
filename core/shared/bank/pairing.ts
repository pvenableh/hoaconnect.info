/**
 * Transfer pairs in the bank feed (docs/spec-bank-accounts.md §5). Pure.
 * Proposals only: nothing is matched until a person confirms.
 *
 * An outflow and an inflow of the same size, in two different accounts, both
 * posted, unmatched and not removed, at most `windowDays` apart (4 by
 * default; either may come first). Several candidates: the nearest date wins;
 * a tie gives no proposal. Each row is in at most one proposal. Rows come as
 * Directus returns them (dollars); amounts come back in cents.
 *
 * With `refOf` (the bank's transaction number) two rows with the same number
 * pair first, whatever their dates and however many look alike; two rows with
 * different numbers never pair. With `maskOf`, a row that names an account's
 * last four pairs only with a row on that account.
 */
import { cents } from "../money/charge-corrections";

type Ref = string | { id: string } | null | undefined;
export const refId = (r: Ref): string | null => (r == null ? null : typeof r === "string" ? r : (r.id ?? null));

/** A `bank_transactions` row, as Directus returns it. */
export interface FeedRow {
  id: string;
  account: Ref;
  /** Dollars; positive is money in. */
  amount: unknown;
  date: string;
  pending?: boolean | null;
  removed_at?: string | null;
  match_kind?: string | null;
}
export type PairRow = FeedRow;

const DAY_MS = 86_400_000;
/** Whole days from `a` to `b` (YYYY-MM-DD, timestamps cut to the date). */
export function daysBetween(a: string, b: string): number {
  const ms = (d: string) => {
    const [y, m, dd] = String(d).slice(0, 10).split("-").map(Number);
    return Date.UTC(y!, (m ?? 1) - 1, dd ?? 1);
  };
  return Math.round((ms(b) - ms(a)) / DAY_MS);
}

/** Posted, not removed, not matched to anything. */
export const isOpenRow = (r: FeedRow) => !r.pending && !r.removed_at && (r.match_kind ?? "none") === "none";

/**
 * Pick edges between two sides so that each picked edge is the strictly best
 * (lowest rank) edge of both its ends; repeat with the picked ends taken out
 * until nothing more is picked. A tie at an end gives that end no pick in
 * that round.
 */
export function mutualBest<E extends { a: string; b: string; rank: number }>(edges: readonly E[]): E[] {
  const picked: E[] = [];
  const done = new Set<string>();
  const key = (side: "a" | "b", id: string) => `${side}:${id}`;
  for (;;) {
    const live = edges.filter((e) => !done.has(key("a", e.a)) && !done.has(key("b", e.b)));
    const best = new Map<string, { rank: number; edge: E | null }>();
    for (const e of live) {
      for (const k of [key("a", e.a), key("b", e.b)]) {
        const cur = best.get(k);
        if (!cur || e.rank < cur.rank) best.set(k, { rank: e.rank, edge: e });
        else if (e.rank === cur.rank) cur.edge = null; // a tie
      }
    }
    const round = live.filter((e) => best.get(key("a", e.a))?.edge === e && best.get(key("b", e.b))?.edge === e);
    if (!round.length) return picked;
    for (const e of round) {
      picked.push(e);
      done.add(key("a", e.a));
      done.add(key("b", e.b));
    }
  }
}

export interface TransferPair {
  outId: string;
  inId: string;
  amountCents: number;
  days: number;
}

export interface PairOptions {
  windowDays?: number;
  refOf?: (row: PairRow) => string | null;
  /** The last four of the row's own account, and of the account its wording names. */
  maskOf?: (row: PairRow) => { own: string | null; named: string | null };
}

export function proposeTransferPairs(rows: readonly PairRow[], opts?: PairOptions): TransferPair[] {
  const windowDays = opts?.windowDays ?? 4;
  const open = rows.filter(isOpenRow).map((r) => ({ r, c: cents(r.amount), account: refId(r.account) }));
  const outs = open.filter((x) => x.c < 0 && x.account);
  const ins = open.filter((x) => x.c > 0 && x.account);
  const byAmount = new Map<number, typeof ins>();
  for (const i of ins) byAmount.set(i.c, [...(byAmount.get(i.c) ?? []), i]);

  const refs = new Map(open.map((x) => [x.r.id, opts?.refOf?.(x.r) ?? null]));
  const masks = new Map(open.map((x) => [x.r.id, opts?.maskOf?.(x.r) ?? null]));
  const otherAccount = (a: string, b: string) => {
    const [x, y] = [masks.get(a), masks.get(b)];
    return (!!x?.named && y?.own !== x.named) || (!!y?.named && x?.own !== y.named);
  };

  type Edge = { a: string; b: string; rank: number; amountCents: number; date: string };
  const byNumber: Edge[] = [];
  const rest: Edge[] = [];
  for (const o of outs) {
    for (const i of byAmount.get(-o.c) ?? []) {
      if (i.account === o.account) continue;
      const [mine, theirs] = [refs.get(o.r.id), refs.get(i.r.id)];
      const days = Math.abs(daysBetween(o.r.date, i.r.date));
      const edge = { a: o.r.id, b: i.r.id, rank: days, amountCents: i.c, date: String(o.r.date).slice(0, 10) };
      if (mine && theirs) {
        if (mine === theirs) byNumber.push(edge);
        continue;
      }
      if (days > windowDays || otherAccount(o.r.id, i.r.id)) continue;
      rest.push(edge);
    }
  }
  const first = mutualBest(byNumber);
  const used = new Set(first.flatMap((e) => [e.a, e.b]));
  return [...first, ...mutualBest(rest.filter((e) => !used.has(e.a) && !used.has(e.b)))]
    .sort((x, y) => (x.date < y.date ? -1 : x.date > y.date ? 1 : x.a < y.a ? -1 : x.a > y.a ? 1 : 0))
    .map((e) => ({ outId: e.a, inId: e.b, amountCents: e.amountCents, days: e.rank }));
}
