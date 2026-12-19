/**
 * The Board hub (docs/plan-community-simple.md §2.4): which version of a tab a viewer gets, and when
 * the `/board` route opens. Pure, so the per-role rules are tested without a page.
 */
import { FINANCE_FEATURES } from "#core/shared/finance/levels";
import { meets, navEntry, type NavContext } from "#core/shared/nav/registry";

/** Who handles what: a seat, an admin or a manager with the area gets the working register; others the published one. */
export function boardHandlesWorking(ctx: NavContext): boolean {
  return ["responsibilities-register", "responsibilities-mgr"].some((id) => {
    const e = navEntry(id);
    return !!e && meets(e, ctx);
  });
}

/** The Ledger an admin sees marks board-only entries; everyone else (a seat included) gets the owner's view with the ask box. */
export function boardLedgerAdmin(ctx: NavContext): boolean {
  return ctx.admin;
}

/**
 * `/board` also holds Who handles what and the Ledger, so the route opens while the board, responsibilities
 * or any finance switch is on, though the board switch alone is off. The page hides the tabs that are off.
 */
export function boardRouteOpen(rel: string, isEnabled: (module: string) => boolean): boolean {
  if (!/^\/board\/?$/.test(rel)) return false;
  return isEnabled("responsibilities") || FINANCE_FEATURES.some((m) => isEnabled(m));
}
