/**
 * The Library hub (docs/plan-community-simple.md §2.3): one search box over the first three tabs
 * with results labelled by tab, links out to posted reports and minutes, and the old paths'
 * landing tabs. Pure, so the labels and links are tested without a page.
 */
import { meets, navEntry, tabsOf, type NavContext } from "#core/shared/nav/registry";

/** The tabs one search box covers. Files is a folder browser with its own box. */
export const SEARCHABLE_TABS = ["documents", "governing", "rules"] as const;
export type SearchableTab = (typeof SEARCHABLE_TABS)[number];

export interface LibraryHit {
  tab: SearchableTab;
  /** The tab's name as the strip shows it: the label a result carries. */
  tabLabel: string;
  id: string;
  title: string;
  meta?: string;
  /** Org-relative path, or null when the hit opens in its tab (rules open in a sheet). */
  path: string | null;
}

/** The searchable tabs this viewer has, in strip order (a hidden tab is never searched). */
export function searchableTabsOf(ctx: NavContext): { key: SearchableTab; label: string }[] {
  return tabsOf("library", ctx)
    .filter((t): t is typeof t & { key: SearchableTab } => (SEARCHABLE_TABS as readonly string[]).includes(t.key))
    .map((t) => ({ key: t.key, label: t.label }));
}

export interface TabGroup {
  tab: SearchableTab;
  label: string;
  hits: LibraryHit[];
}

/** Hits grouped under their tab's name, in strip order; a tab with no hits is left out. */
export function groupHits(hits: LibraryHit[], order: { key: SearchableTab; label: string }[]): TabGroup[] {
  return order
    .map((t) => ({ tab: t.key, label: t.label, hits: hits.filter((h) => h.tab === t.key) }))
    .filter((g) => g.hits.length);
}

export const documentHit = (label: string, d: { id: string; title: string; category?: string | null }): LibraryHit => ({
  tab: "documents", tabLabel: label, id: d.id, title: d.title, meta: d.category || undefined, path: `/documents/${d.id}`,
});
export const governingHit = (
  label: string,
  r: { provision: { id: string; citation?: string; heading?: string | null }; document: { title: string } },
): LibraryHit => ({
  tab: "governing", tabLabel: label, id: r.provision.id,
  title: [r.provision.citation, r.provision.heading].filter(Boolean).join(" · ") || r.document.title,
  meta: r.document.title, path: `/governing/provisions/${r.provision.id}`,
});
export const ruleHit = (label: string, r: { id: string; title: string; section_number?: string | null }): LibraryHit => ({
  tab: "rules", tabLabel: label, id: r.id, title: [r.section_number, r.title].filter(Boolean).join(" "), path: null,
});

/** Posted financial reports and meeting minutes stay in Money and Meetings; the Library links to them. */
export function libraryLinks(ctx: NavContext): { key: "reports" | "minutes"; label: string; path: string }[] {
  const first = (ids: string[]) => ids.map((id) => navEntry(id)).find((e) => e && meets(e, ctx));
  const out: { key: "reports" | "minutes"; label: string; path: string }[] = [];
  const reports = first(["financial-reports-admin", "financials"]);
  if (reports) out.push({ key: "reports", label: "Posted financial reports", path: reports.path });
  const meetings = first(["meetings-admin", "meetings-mgr", "meetings"]);
  if (meetings) out.push({ key: "minutes", label: "Meeting minutes", path: `${meetings.path}?tab=past` });
  return out;
}

/**
 * The Library lives at the documents route and also holds Governing documents, House rules and (admin)
 * Files, so that route opens while any of their feature switches is on, though Documents itself is off.
 */
export function libraryRouteOpen(rel: string, isEnabled: (module: string) => boolean): boolean {
  const m = /^(\/admin)?\/documents\/?$/.exec(rel);
  if (!m) return false;
  return isEnabled("governing") || isEnabled("rules") || (!!m[1] && isEnabled("files"));
}
