/**
 * Route middleware for the old Responsibilities and Ledger lists: they redirect to their tab on the
 * Board hub (`/board`), whichever layout the old path was in. The query is kept.
 */
import { boardTarget, type BoardTab } from "#core/shared/nav/board-redirect";

const boardRedirect = (tab: BoardTab) =>
  defineNuxtRouteMiddleware((to) => navigateTo(boardTarget(to.params.slug as string | undefined, tab, to.query), { replace: true }));

export const redirectToHandles = boardRedirect("handles");
export const redirectToLedger = boardRedirect("ledger");
