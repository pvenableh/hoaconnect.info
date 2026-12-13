/**
 * Panel registry — type → panel entry for `<AppSlideOverStack>`
 * (docs/spec-resource-scaffold.md).
 *
 * Each panel is a single-file Vue component under this directory that takes
 * `{ id, mode?, flipFrom?, page? }` and fetches its own data. Panels are
 * dynamically imported so unused ones stay out of the bundle.
 *
 * A RESOURCE's panel (the detail moment of plan §2.3) also names the
 * `useResource` key whose rows it shows, its index, and its full-page route.
 * One component, two presentations: a slide-over from the index
 * (`?slide=<type>:<id>`; full width on phones), and a full page for deep links
 * (`recordPath()`), where `AppResourceRecordPage` renders it with `page` set so
 * `AppSlideOverShell` draws `AppPageHeader` instead of its slide-over header.
 *
 * Adding a resource panel:
 *   1. Create `panels/<Entity>Panel.vue` with
 *      `defineProps<{ id: string; mode?: string; flipFrom?: FlipFromPayload | null; page?: string | null }>()`.
 *   2. Wrap its content in `<AppSlideOverShell :title="…" :page="page">`.
 *   3. Add an entry below: `load`, and for a resource `resource`, `index`, `page`.
 *   4. For `page`, add the route file with the index's middleware
 *      (tests/components/panel-registry.test.ts checks the nav registry gates
 *      it as it gates the index).
 *   5. The index opens it through `useResource({ panel: "<type>" }).open(row)`.
 *
 * On a phone (below 768 px, docs/plan-ux-rollout.md 2.2 and W5.4) a record is
 * always a page: a panel with a `page` is not drawn as a slide-over there; the
 * stack replaces the `?slide=` entry with the record's route, so Back returns
 * to the list. A panel with no route of its own that is a verb (`sheet`:
 * approval, task) rises as a bottom sheet instead of pushing in from the side.
 * `phoneDestination` says which.
 */
import type { Component } from "vue";
import { defineAsyncComponent } from "vue";

type PanelLoader = () => Promise<{ default: Component }>;

export interface PanelEntry {
  load: PanelLoader;
  /** The `useResource` key whose rows this panel shows. */
  resource?: string;
  /** Org-relative path of the resource's index ("/admin/payments"). */
  index?: string;
  /** Org-relative full-page route, with `:id` ("/admin/payments/charges/:id"). */
  page?: string;
  /** No route of its own and a verb, not a record: a bottom sheet on a phone. */
  sheet?: boolean;
}

export const PANELS: Record<string, PanelEntry> = {
  request: { load: () => import("./RequestPanel.vue") },
  task: { load: () => import("./TaskPanel.vue"), sheet: true },
  approval: { load: () => import("./ApprovalPanel.vue"), sheet: true },
  charge: {
    load: () => import("./ChargePanel.vue"),
    resource: "charges",
    index: "/admin/payments",
    page: "/admin/payments/charges/:id",
  },
  // A member's record (docs/plan-ux-rollout.md W8.3): on a phone the roster's
  // row opens it as this page; the desk keeps the roster's edit sheet.
  member: {
    load: () => import("./MemberPanel.vue"),
    index: "/admin/members",
    page: "/admin/members/:id",
  },
  // A Stripe payout (spec-payments-desk §7.3): a slide-over from Receivables and
  // the bank row, a page on a phone.
  payout: {
    load: () => import("./PayoutPanel.vue"),
    index: "/admin/receivables",
    page: "/admin/payouts/:id",
  },
  responsibility: {
    load: () => import("./ResponsibilityPanel.vue"),
    resource: "responsibilities",
    index: "/admin/responsibilities",
    page: "/admin/responsibilities/:id",
  },
};

const componentCache = new Map<string, Component>();

export function getPanelEntry(type: string): PanelEntry | null {
  return PANELS[type] ?? null;
}

export function getPanelComponent(type: string): Component | null {
  const entry = PANELS[type];
  if (!entry) return null;
  let comp = componentCache.get(type);
  if (!comp) {
    comp = defineAsyncComponent({
      loader: entry.load,
      loadingComponent: undefined,
      delay: 60,
    });
    componentCache.set(type, comp);
  }
  return comp;
}

export function hasPanel(type: string): boolean {
  return type in PANELS;
}

/** Org-relative full-page path of one record, or null when the panel has no page. */
export function recordPath(type: string, id: string): string | null {
  const page = PANELS[type]?.page;
  return page ? page.replace(":id", encodeURIComponent(id)) : null;
}

/**
 * Where a panel opens on a phone (below 768 px): its record page, a bottom
 * sheet, or the side panel (full width) as at the desk. Only the bottom panel
 * of the stack goes to a page: one pushed from inside another stays a panel.
 */
export type PhoneDestination = { kind: "page"; path: string } | { kind: "sheet" } | { kind: "panel" };

export function phoneDestination(type: string, id: string, depth = 1): PhoneDestination {
  const entry = PANELS[type];
  if (!entry) return { kind: "panel" };
  const path = recordPath(type, id);
  if (path && depth === 1) return { kind: "page", path };
  if (entry.sheet) return { kind: "sheet" };
  return { kind: "panel" };
}
