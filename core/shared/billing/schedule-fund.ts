/**
 * The fund a generated charge lands in (docs/spec-funds.md §4, Q4, Q7). Pure,
 * so the standalone billing worker (no Nuxt auto-imports, so no
 * core/server/utils/funds.ts) and its tests share one rule:
 *
 *   a schedule's charges   that schedule's fund; none set reads as Operating.
 *                          A closed fund, or one that is not the community's,
 *                          generates nothing.
 *   a late fee             Operating, whatever the parent charge's fund (Q4).
 */
interface FundLike {
  id: string;
  organization?: unknown;
  kind?: string | null;
  status?: string | null;
}

const idOf = (v: unknown): string | null =>
  v == null ? null : typeof v === "object" ? String((v as { id?: unknown }).id ?? "") || null : String(v);

export type ScheduleFund = { ok: true; fund: string | null } | { ok: false; reason: string };

/** The fund a schedule's generated charges take, or why it generates none. */
export function scheduleFundFor(orgId: string, funds: readonly FundLike[], scheduleFund: unknown): ScheduleFund {
  const wanted = idOf(scheduleFund);
  if (!wanted) return { ok: true, fund: null };
  const fund = funds.find((f) => f.id === wanted && (idOf(f.organization) ?? orgId) === orgId);
  if (!fund) return { ok: false, reason: "its fund is not in this community" };
  if (fund.status === "closed") return { ok: false, reason: "its fund is closed" };
  return { ok: true, fund: fund.id };
}

/** Operating's id (active first), or null when the community has no funds yet (null reads as Operating). */
export function lateFeeFundFor(funds: readonly FundLike[]): string | null {
  const ops = funds.filter((f) => f.kind === "operating");
  return (ops.find((f) => (f.status ?? "active") === "active") ?? ops[0])?.id ?? null;
}
