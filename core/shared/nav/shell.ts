/**
 * The calm shell's rail and page list as data (calm shell P4b). Pure, so the
 * grouping and the "which page am I on" rule are tested without a router.
 */

import { linkMatchScore, type Here } from "./link-match";
import type { AppPageList, NavAppId, NavEntry } from "./registry";

/** One app on the rail. */
export interface RailItem {
  id: NavAppId;
  label: string;
  /** lucide name, without the i-lucide- prefix. */
  icon: string;
  to: string;
  /** Sits at the rail's foot (Setup). */
  foot?: boolean;
  badge?: number;
}

/** One page in the list. */
export interface FloorItem {
  id: string;
  label: string;
  to: string;
  badge?: number;
}

/** A heading and its pages; pages with no group have no heading. */
export interface FloorGroup {
  id: string;
  label: string | null;
  items: FloorItem[];
}

const entriesOf = (list: AppPageList): NavEntry[] => [...list.ungrouped, ...list.groups.flatMap((g) => g.entries)];

/**
 * The page the route is on, across every app: a query it names wins, then the
 * longest matching prefix ("__root__" is the org root alone).
 */
export function activePage(
  lists: readonly AppPageList[],
  here: Here,
  toHref: (path: string) => string,
): { app: NavAppId; entry: string } | null {
  const root = toHref("/");
  let best: { app: NavAppId; entry: string } | null = null;
  let bestScore = 0;
  for (const list of lists) {
    for (const e of entriesOf(list)) {
      for (const m of [e.path, ...(e.match ?? [])]) {
        const href = toHref(m === "__root__" ? "/" : m);
        const hit = linkMatchScore(href, here, root);
        if (!hit) continue;
        const score = hit * 10_000 + href.length;
        if (score > bestScore) {
          bestScore = score;
          best = { app: list.app.id, entry: e.id };
        }
      }
    }
  }
  return best;
}

/** Each app opens on its first page, badged with what the dock counts for it. */
export function railItems(
  lists: readonly AppPageList[],
  toHref: (path: string) => string,
  badges: Readonly<Record<string, number>> = {},
): RailItem[] {
  return lists.map((list) => {
    const entries = entriesOf(list);
    // The dock counts by hub ("requests", "payments", "people") or, for a member,
    // by page, and one notice can count under both: take the larger, not the sum.
    const sum = (keys: Iterable<string>) => [...new Set(keys)].reduce((n, k) => n + (badges[k] ?? 0), 0);
    const hubs = [list.app.id as string, ...entries.flatMap((e) => (e.section ? [e.section] : []))];
    const badge = Math.max(sum(hubs), sum(entries.map((e) => e.id).filter((id) => !hubs.includes(id))));
    return {
      id: list.app.id,
      label: list.app.label,
      icon: list.app.icon,
      to: toHref(entries[0]!.path),
      ...(list.app.foot ? { foot: true } : {}),
      ...(badge ? { badge } : {}),
    };
  });
}

export function floorGroups(
  list: AppPageList,
  toHref: (path: string) => string,
  badges: Readonly<Record<string, number>> = {},
): FloorGroup[] {
  const item = (e: NavEntry): FloorItem => ({
    id: e.id,
    label: e.label,
    to: toHref(e.path),
    ...(badges[e.id] ? { badge: badges[e.id] } : {}),
  });
  return [
    ...(list.ungrouped.length ? [{ id: "", label: null, items: list.ungrouped.map(item) }] : []),
    ...list.groups.map((g) => ({ id: g.group.id, label: g.group.label, items: g.entries.map(item) })),
  ];
}
