/**
 * The pages Spotlight offers under "Go to", as data (docs/plan-community-simple.md §3.1). Pure, so a
 * test can hold the rail, the phone sheet and Search to the same Community pages. A hub stands for its
 * pills; a Community page stands for itself and then each tab it opens by name ("Ledger" → Board ›
 * Ledger), the first tab being the page itself.
 */
import { isHub, navEntry, tabDestinations, visiblePills, type AppPageList, type NavContext, type NavEntry } from "./registry";

export interface GoToDestination {
  label: string;
  /** The hub or page a destination sits under, for telling two of one name apart. */
  hub?: string;
  description?: string;
  icon: string;
  path: string;
  /** The entry it came from. */
  entry: string;
}

export function goToDestinations(lists: readonly AppPageList[], ctx: NavContext, opts: { checklist?: boolean } = {}): GoToDestination[] {
  const out: GoToDestination[] = [];
  const seen = new Set<string>();
  const add = (e: NavEntry, hub?: string, over: Partial<GoToDestination> = {}) => {
    const path = over.path ?? e.path;
    if (seen.has(path)) return;
    seen.add(path);
    out.push({ label: e.label, hub, description: e.description, icon: e.icon, path, entry: e.id, ...over });
  };
  // The rail leaves the setup checklist out (it is the root); Search keeps it.
  const checklist = opts.checklist ? navEntry("setup-home") : undefined;
  if (checklist && lists.length) add(checklist);
  for (const list of lists) {
    for (const e of [...list.ungrouped, ...list.groups.flatMap((g) => g.entries)]) {
      // A board seat's Money is one page on the rail; Search offers each of its pills.
      if (isHub(e.id)) for (const p of visiblePills(e.id, ctx)) add(p, e.label);
      else if (e.tabHub) {
        add(e);
        for (const t of tabDestinations(e.id, ctx).slice(1)) add(e, e.label, { label: `${e.label} › ${t.label}`, path: t.path, description: undefined });
      } else add(e, e.section ? navEntry(e.section)?.label : undefined);
    }
  }
  return out;
}
