/**
 * The fund a generated charge lands in (docs/spec-funds.md §4, Q4, Q7). Pure,
 * so the standalone billing worker (no Nuxt auto-imports, so no
 * core/server/utils/funds.ts) and its tests share one rule:
 *
 *   a schedule's charges   that schedule's fund; none set reads as Operating.
 *                          A closed fund, or one that is not the community's,
 *                          generates nothing.
 *   a late fee             Operating, whatever the parent charge's fund (Q4).
 *
 * With the funds feature off (the finance level is Collect, say), a line that
 * bills another fund than Operating is paused (plan-payments-easy Decided 13):
 * `linePaused`.
 */
interface FundLike {
  id: string;
  organization?: unknown;
  kind?: string | null;
  status?: string | null;
  date_created?: string | null;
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

/**
 * Operating's id, or null when the community has no funds yet (null reads as
 * Operating). The same pick as `operatingFundOf` (core/shared/funds/balances.ts:
 * active first, then the oldest, then the lowest id), kept here because the
 * worker cannot load that module's `#core` imports.
 */
export function lateFeeFundFor(funds: readonly FundLike[]): string | null {
  const ops = funds.filter((f) => f.kind === "operating");
  const rank = (f: FundLike) => ((f.status ?? "active") === "active" ? 0 : 1);
  const sorted = [...ops].sort((a, b) => {
    if (rank(a) !== rank(b)) return rank(a) - rank(b);
    const ca = a.date_created ?? "";
    const cb = b.date_created ?? "";
    if (ca !== cb) return !ca ? 1 : !cb ? -1 : ca < cb ? -1 : 1;
    return String(a.id) < String(b.id) ? -1 : String(a.id) > String(b.id) ? 1 : 0;
  });
  return sorted[0]?.id ?? null;
}

/**
 * Whether a schedule line bills a fund the community no longer offers: funds
 * are off (`featureOn(modules, "funds")`) and its fund is not Operating.
 * Such a line posts nothing until funds are back.
 */
export function linePaused(funds: readonly FundLike[], scheduleFund: unknown, fundsOn: boolean | undefined): boolean {
  const wanted = idOf(scheduleFund);
  return fundsOn === false && !!wanted && wanted !== lateFeeFundFor(funds);
}

/**
 * The dues lines that would pause if funds went off, counted by fund name, for
 * the warning on a lower finance level. Only active lines bill.
 */
export function linesToPause(
  funds: ReadonlyArray<FundLike & { name?: string | null }>,
  schedules: ReadonlyArray<{ status?: string | null; fund?: unknown }>
): Array<{ name: string; lines: number }> {
  const byName = new Map<string, number>();
  for (const s of schedules) {
    if ((s.status ?? "active") !== "active" || !linePaused(funds, s.fund, false)) continue;
    const name = String(funds.find((f) => f.id === idOf(s.fund))?.name ?? "another fund");
    byName.set(name, (byName.get(name) ?? 0) + 1);
  }
  return [...byName].map(([name, lines]) => ({ name, lines }));
}
