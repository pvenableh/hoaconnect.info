/**
 * Which page transition a navigation plays — pure, so the rules are testable
 * without a router. `core/app/middleware/page-transition.global.ts` calls it
 * before every navigation and stores the name `<NuxtPage :transition>` reads.
 *
 * Three kinds of move, three motions (CSS in core/app/assets/css/main.css):
 *
 *   - ACROSS APPS (Homes → Money): a full lateral slide whose direction is the
 *     apps' order on the rail — later app in from the right (`page-forward`),
 *     earlier app in from the left (`page-back`). The rail is a row along the
 *     bottom of the window (and the tab bar below 1024px), so the page moves the
 *     way the rail reads, left to right, whatever the history says.
 *   - ACROSS FLOORS of one app (its page list: Members → Units): the
 *     floor-strip variant, a short slide in the list's order (`floor-forward`
 *     / `floor-back`). Same app, so the page only shifts, it does not leave.
 *   - EVERYTHING ELSE (a drill-down into a record and back out of it): the
 *     iOS navigation-stack push or pop the caller worked out from history.
 *
 * Same path (a tab or query change) is the neutral `page` fade. And some
 * navigations do not animate at all — they CUT (`shouldCutPageTransition`).
 */

export type PageTransitionName =
  | "page"
  | "page-forward"
  | "page-back"
  | "floor-forward"
  | "floor-back"
  | typeof PAGE_CUT;

/**
 * The instant swap: no CSS, `mode: "default"`, and app.vue ends both phases at
 * once. It exists because `out-in` can strand the whole app:
 *
 * Navigate while the page on screen is still awaiting its setup and Nuxt
 * re-keys NuxtPage's <Suspense> (page.js: `isSuspensePending` → `suspenseKey++`).
 * The <Transition mode="out-in"> around it then leaves the old Suspense and
 * renders an empty placeholder until that leave reports back — a hand-off Vue
 * never makes for a Suspense child. The placeholder stays for the rest of the
 * session: every later page lands in a blank <main>. In default mode nothing
 * waits on that hand-off, so the next page simply mounts.
 */
export const PAGE_CUT = "page-cut";

/**
 * Whether a navigation cuts instead of animating.
 *
 * @param leavingPending  the page being left has not finished loading (Nuxt's
 *                        `page:start` fired without its `page:finish`).
 * @param fromOptsOut / toOptsOut  the route declares
 *                        `definePageMeta({ pageTransition: false })`. Both ends
 *                        must opt out (channel → channel); arriving at or leaving
 *                        such a page from elsewhere still plays the app slide.
 *                        app.vue's explicit :transition would otherwise override
 *                        the meta, which NuxtPage merges away when false.
 */
export function shouldCutPageTransition(opts: {
  leavingPending: boolean;
  fromOptsOut: boolean;
  toOptsOut: boolean;
}): boolean {
  return opts.leavingPending || (opts.fromOptsOut && opts.toOptsOut);
}

export interface NavApp {
  key: string;
  /** Org-relative route prefixes; "__root__" means exactly "/". */
  match: readonly string[];
}

export interface AppOrder {
  /** The rail's apps, in rail order. */
  apps: readonly NavApp[];
  /** App key → its pages, in list order (org-relative paths). */
  sections: Readonly<Partial<Record<string, readonly { path: string }[]>>>;
}

export interface NavOrder {
  admin: AppOrder;
  member: AppOrder;
}

/** The app a path belongs to (longest matching prefix wins), with its index. */
export function appFor(rel: string, apps: readonly NavApp[]): { key: string; index: number } | null {
  let best: { key: string; index: number; len: number } | null = null;
  for (let index = 0; index < apps.length; index++) {
    for (const m of apps[index]!.match) {
      const hit = m === "__root__" ? rel === "/" : rel.startsWith(m);
      const len = m === "__root__" ? 1 : m.length;
      if (hit && (!best || len > best.len)) best = { key: apps[index]!.key, index, len };
    }
  }
  return best && { key: best.key, index: best.index };
}

/** The page (floor) of its app a path is on, by longest prefix; -1 for none. */
export function floorFor(rel: string, links: readonly { path: string }[]): number {
  let best = -1;
  let bestLen = -1;
  links.forEach((link, i) => {
    const base = link.path.split("?")[0].replace(/\/$/, "") || "/";
    const hit = base === "/" ? rel === "/" : rel === base || rel.startsWith(`${base}/`);
    if (hit && base.length > bestLen) {
      best = i;
      bestLen = base.length;
    }
  });
  return best;
}

/**
 * @param fromRel / toRel  org-relative paths (slug stripped, no query).
 * @param stack            the push/pop the caller read from its history stack.
 */
export function pickPageTransition(
  fromRel: string,
  toRel: string,
  order: NavOrder,
  stack: "forward" | "back"
): PageTransitionName {
  if (fromRel === toRel) return "page";

  // Admin routes read the admin order; everything else the member order.
  const { apps, sections } =
    fromRel.startsWith("/admin") || toRel.startsWith("/admin") ? order.admin : order.member;
  const from = appFor(fromRel, apps);
  const to = appFor(toRel, apps);

  if (from && to && from.key !== to.key) {
    return to.index > from.index ? "page-forward" : "page-back";
  }

  if (from && to && from.key === to.key) {
    const links = sections[to.key] ?? [];
    const a = floorFor(fromRel, links);
    const b = floorFor(toRel, links);
    // Two different floors, and the destination IS the floor (not a record
    // under it): a pill change, not a drill-down.
    if (a !== -1 && b !== -1 && a !== b && floorRoot(toRel, links[b]!.path)) {
      return b > a ? "floor-forward" : "floor-back";
    }
  }

  // A record under the page you came from is a push, and the way out of it a
  // pop, whatever the history says: a deep link followed by the breadcrumb must
  // still read as "up". History decides only when depth does not.
  const depth = pushOrPopByDepth(fromRel, toRel);
  if (depth) return depth;

  return stack === "back" ? "page-back" : "page-forward";
}

/** `/a/b` → `/a/b/c` is a push; the reverse a pop; anything else undecided. */
export function pushOrPopByDepth(fromRel: string, toRel: string): "page-forward" | "page-back" | null {
  const strip = (p: string) => (p.split("?")[0] ?? p).replace(/\/+$/, "");
  const a = strip(fromRel);
  const b = strip(toRel);
  if (!a || !b) return null;
  if (b.startsWith(`${a}/`)) return "page-forward";
  if (a.startsWith(`${b}/`)) return "page-back";
  return null;
}

function floorRoot(rel: string, linkPath: string): boolean {
  const base = linkPath.split("?")[0].replace(/\/$/, "") || "/";
  return rel === base;
}
