// The community's setup checklist and its two states (docs/spec-setup-progress.md,
// docs/plan-operate-first-ux.md §3.1). Pure: every step is derived from data the
// community already has; the one stored fact is `launched_at`, stamped by Go live.
// `setupIssues` (setup-health.ts) stays the running admin's Setup health item.

import { featureOn } from "../finance/levels";

export type SetupStepKey = "units" | "members" | "board" | "features" | "payouts" | "dues" | "site";

export interface SetupStep {
  key: SetupStepKey;
  label: string;
  /** What is left, or that it is done, in words. */
  detail: string;
  required: boolean;
  done: boolean;
  /** Org-relative path that completes it. */
  path: string;
  /** Units only: rows entered and the count they are measured against. */
  count?: number;
  target?: number;
}

/** The org fields the checklist reads. `settings` is the org's site settings row. */
export interface SetupProgressOrg {
  declared_units?: number | null;
  modules?: Record<string, unknown> | null;
  connect_onboarding_status?: string | null;
  hero?: unknown;
  launched_at?: string | null;
  settings?: { logo?: unknown; description?: string | null } | string | null;
}

/** Row counts for the community, read by the route in one batch. */
export interface SetupCounts {
  units: number;
  /** Member rows, the first admin included. */
  members: number;
  /** Pending or accepted invitations. */
  invitations: number;
  /** Current, published board terms. */
  boardSeats: number;
  /** Active or paused payment schedules. */
  duesSchedules: number;
}

export interface Tally {
  done: number;
  of: number;
}

export interface SetupProgress {
  steps: SetupStep[];
  required: Tally;
  optional: Tally;
  /** Every required step is done and the community is not launched yet. */
  canGoLive: boolean;
  launched: boolean;
  launchedAt: string | null;
  state: "setting_up" | "running";
}

/** Which steps block Go live. Payouts and dues appear only when payments is on. */
export const REQUIRED: Readonly<Record<SetupStepKey, boolean>> = {
  units: true,
  members: true,
  board: false,
  features: false,
  payouts: true,
  dues: true,
  site: false,
};

/** As useModules().isEnabled: missing or null is on, only `false` is off, and a
 *  finance feature also needs the community's finance level (a Records community
 *  has no payments to set up, whatever the stored toggle says). */
export function moduleOn(modules: Record<string, unknown> | null | undefined, key: string): boolean {
  return featureOn(modules, key);
}

const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

export function setupProgress(org: SetupProgressOrg | null | undefined, counts: SetupCounts): SetupProgress {
  const o = org ?? {};
  const settings = o.settings && typeof o.settings === "object" ? o.settings : null;
  const paymentsOn = moduleOn(o.modules, "payments");
  const steps: SetupStep[] = [];
  const step = (s: Omit<SetupStep, "required">) => steps.push({ ...s, required: REQUIRED[s.key] });

  const declared = Number(o.declared_units) > 0 ? Number(o.declared_units) : 0;
  const target = Math.max(declared, 1);
  const units = Math.max(counts.units, 0);
  step({
    key: "units",
    label: "Units entered",
    detail:
      units >= target
        ? plural(units, "unit") + " entered"
        : declared
          ? `${units} of ${declared} entered`
          : "No units yet",
    done: units >= target,
    // Setup's own Building step page: the homes import, a pattern or a list, and the units entered.
    path: "/admin/settings/building",
    count: units,
    target: declared || units || 1,
  });

  const others = Math.max(counts.members - 1, 0);
  const invited = others > 0 || counts.invitations > 0;
  step({
    key: "members",
    // "Added", not "invited": an import adds members and invites nobody (D-158).
    label: "Members added",
    // Everyone, you included: the Members lists beside it count you too ("5 members" beside six names read wrong).
    detail: invited ? `${plural(counts.members, "member")}, ${counts.invitations} invited` : "Only you so far",
    done: invited,
    // Setup's own Members step page.
    path: "/admin/settings/members",
  });

  step({
    key: "board",
    label: "Board seated",
    detail: counts.boardSeats > 0 ? plural(counts.boardSeats, "seat") + " filled" : "No board seats filled",
    done: counts.boardSeats > 0,
    path: "/admin/settings/board",
  });

  step({
    key: "features",
    label: "Features chosen",
    detail: o.modules != null ? "Picked · change them any time" : "Pick what your community uses",
    done: o.modules != null,
    path: "/admin/settings/features",
  });

  if (paymentsOn) {
    const status = o.connect_onboarding_status || "none";
    step({
      key: "payouts",
      label: "Payouts connected",
      detail:
        status === "active"
          ? "Stripe pays into your bank"
          : status === "pending"
            ? "Stripe still needs details"
            : status === "restricted"
              ? "Stripe needs more information"
              : "Not connected",
      done: status === "active",
      path: "/admin/settings/payments",
    });
    step({
      key: "dues",
      label: "First dues schedule",
      detail: counts.duesSchedules > 0 ? plural(counts.duesSchedules, "schedule") : "No dues schedule yet",
      done: counts.duesSchedules > 0,
      path: "/admin/settings/dues",
    });
  }

  const logo = !!settings?.logo;
  const site = !!o.hero || !!settings?.description?.trim();
  step({
    key: "site",
    label: "Public site and branding",
    detail: logo && site ? "Ready" : !logo && !site ? "Add a logo and a description" : !logo ? "Add a logo" : "Add a description",
    done: logo && site,
    path: "/admin/settings/public-site",
  });

  const tally = (req: boolean): Tally => {
    const s = steps.filter((x) => x.required === req);
    return { done: s.filter((x) => x.done).length, of: s.length };
  };
  const required = tally(true);
  const launchedAt = o.launched_at || null;
  const launched = !!launchedAt;
  return {
    steps,
    required,
    optional: tally(false),
    canGoLive: !launched && required.done === required.of,
    launched,
    launchedAt,
    state: launched ? "running" : "setting_up",
  };
}

/** The required steps still open, for a refusal that names them. */
export function missingRequired(p: SetupProgress): SetupStep[] {
  return p.steps.filter((s) => s.required && !s.done);
}

/**
 * The line under a disabled Go live button: how many required steps are open
 * and which. Null when nothing blocks it (or the community already runs).
 */
export function goLiveHint(p: SetupProgress): string | null {
  if (p.launched) return null;
  const open = missingRequired(p);
  if (!open.length) return null;
  return `${plural(open.length, "step")} left: ${open.map((s) => s.label).join(", ")}`;
}

export type WorkspaceHome = "checklist" | "dashboard" | "member" | "public";

/**
 * Which home `/{slug}` renders (docs/plan-operate-first-ux.md §3.1). An admin of
 * a community that is setting up gets the checklist; once it runs, or when the
 * progress cannot be read, the dashboard. Members and an admin previewing the
 * member view are unaffected by the state.
 */
export function workspaceHome(v: {
  workspaceUser: boolean;
  admin: boolean;
  previewingMember: boolean;
  state?: SetupProgress["state"] | null;
}): WorkspaceHome {
  if (!v.workspaceUser) return "public";
  if (!v.admin || v.previewingMember) return "member";
  return v.state === "setting_up" ? "checklist" : "dashboard";
}
