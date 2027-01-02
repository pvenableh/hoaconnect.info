/**
 * useHomeNeeds — the home's stack: the role's sources (ROLE_HOMES[role].sources)
 * as `NeedSource`s for useNeeds, each a read the app already makes, mapped
 * through the adapters in core/shared/home/need-sources.ts
 * (docs/plan-home-hybrid.md (a), steps 8 and 13).
 *
 * Reads: only the sources the person's hats need, each once per visit (Directus
 * serves concurrent reads nearly in turn, so a hat that is not held costs
 * nothing). A source that fails becomes the stack's Retry card; it never reads
 * as caught up. Nothing here writes on load; instant verbs commit through
 * useNeeds' deferred queue (acknowledge, mark a task done).
 */
import { homeFor, homeRoles, type NeedSourceKey } from "#core/shared/home/roles";
import {
  fromAcknowledgments,
  fromApprovals,
  fromContracts,
  fromProjectDates,
  fromForms,
  fromManagerQueue,
  fromSetupIssues,
  fromStackItems,
  fromTasks,
  fromTeamQueue,
  fromTracking,
  fromUpNext,
} from "#core/shared/home/need-sources";
import { setupIssues } from "#core/shared/home/setup-health";
import { delegatedQueue, type ManagerRequest } from "#core/shared/home/manager-home";
import { overdueProjectCount, teamQueueRows, unassignedJobCount } from "#core/shared/home/team-queue";
import type { AckNotice } from "#core/shared/home/acknowledgments";
import type { OwedForm } from "#core/shared/home/forms";
import type { NeedItem } from "#core/shared/home/needs";
import { buildUpNext, type UpNextInput } from "#core/shared/home/up-next";
import { orgTimeZone } from "#core/shared/org-timezone";
import { personTimeZone } from "#core/shared/user-locale";
import { entitlementFields, resolveEntitlement } from "#core/shared/utils/entitlement";
import type { RoleContext } from "#core/shared/roles/role-context";
import type { NeedSource } from "./useNeeds";

export interface HomeNeedsWho {
  orgId: string | null;
  roleContext: RoleContext | null | undefined;
  userId: string | null;
  /** hoa_members id here (what payment_requests.member points at). */
  memberId: string | null;
  /** The caller's capabilities here (role-context). */
  capabilities: readonly string[];
  /** A tenant has been charged here (role-context `billed`). */
  billed: boolean | null;
}

const LABEL: Record<NeedSourceKey, string> = {
  "setup-health": "setup",
  approvals: "approvals",
  "decide-do": "your assistant's list",
  "ack-tracking": "acknowledgments",
  "form-tracking": "forms",
  contracts: "vendor contracts",
  "project-dates": "project dates",
  "delegated-queue": "the queue",
  proposals: "your assistant",
  "my-tasks": "your tasks",
  "area-queue": "your areas",
  "up-next": "dues and votes",
  notices: "notices",
  "forms-to-sign": "forms to sign",
};

export function useHomeNeeds(who: MaybeRefOrGetter<HomeNeedsWho>) {
  const w = computed(() => toValue(who));
  const roles = computed(() => homeRoles(w.value.roleContext));
  const keys = computed(() => homeFor(w.value.roleContext).sources);
  const residencyHat = computed(() => (roles.value.includes("owner") ? "owner" : "tenant") as "owner" | "tenant");
  const hatFor = (key: NeedSourceKey) => {
    const r = roles.value;
    if (key === "setup-health" || key === "decide-do") return "admin" as const;
    if (key === "delegated-queue") return "manager" as const;
    if (key === "my-tasks" || key === "area-queue") return "team" as const;
    if (key === "approvals" || key === "ack-tracking" || key === "form-tracking" || key === "contracts" || key === "project-dates" || key === "proposals")
      return r.includes("admin") ? ("admin" as const) : r.includes("board") ? ("board" as const) : ("manager" as const);
    return residencyHat.value;
  };

  const { isEnabled } = useModules();
  const orgItems = useDirectusItems("hoa_organizations");
  const docsApi = useDirectusItems("hoa_documents");
  const { list: listRequests } = useRequests();
  const { list: listTasks, toggleComplete } = useTasks();
  const { listOrgPolls } = usePolls();
  const { acknowledge } = useAcknowledge(() => w.value.orgId);
  // The admin's Decide and Do: created at setup (it holds shared state), loaded only for an admin.
  const stackApi = useStackItems(() => w.value.orgId);
  // The person's own time zone (app_prefs.timeZone), shared and read once per person.
  const account = useAccountAppPrefs();

  const now = () => new Date();
  const q = () => ({ orgId: w.value.orgId });

  /** Raw rows a sheet needs, by need key (approval detail, tracking names, owed forms). */
  const rows = shallowRef<Record<string, unknown>>({});

  async function load(key: NeedSourceKey): Promise<NeedItem[]> {
    const orgId = w.value.orgId;
    if (!orgId) return [];
    const hat = hatFor(key);
    switch (key) {
      case "setup-health": {
        const org = (await orgItems.get(orgId, {
          fields: ["id", "custom_domain", "domain_verified", "external_url", "connect_onboarding_status", "connect_payouts_enabled", ...entitlementFields()],
        })) as any;
        const ent = org ? resolveEntitlement(org, now()) : null;
        const trialLeft =
          ent?.subscription_status === "trial" && ent.trial_ends_at ? Math.ceil((Date.parse(ent.trial_ends_at) - Date.now()) / 86_400_000) : null;
        return fromSetupIssues(setupIssues(org, { paymentsOn: isEnabled("payments") }), { trialDaysLeft: trialLeft });
      }
      case "approvals": {
        if (!isEnabled("payments") && !isEnabled("expenses")) return [];
        if (!w.value.capabilities.includes("money:read")) return [];
        const res = await $fetch<{ approvals: any[] }>("/api/org/money/approvals", { query: { ...q(), view: "open" } });
        return fromApprovals(res.approvals ?? [], hat, w.value.userId, now());
      }
      case "proposals": {
        // An admin's decide-do already deals these.
        if (roles.value.includes("admin")) return [];
        await stackApi.refreshActions();
        return fromStackItems(stackApi.stacks.value.decide.filter((s) => s.kind === "proposal") as any, hat, now());
      }
      case "decide-do": {
        await stackApi.load(true);
        const s = stackApi.stacks.value;
        return fromStackItems([...s.decide, ...s.do] as any, "admin", now());
      }
      case "ack-tracking": {
        const res = await $fetch<{ notices: Array<{ id: string; title: string; ackDue: string | null; pending: unknown[] }> }>(
          "/api/org/acknowledgments/pending",
          { query: q() },
        );
        const out = fromTracking(
          (res.notices ?? []).map((n) => ({ id: n.id, title: n.title, due: n.ackDue, missing: n.pending.length })),
          "ack",
          hat,
          now(),
        );
        for (const n of res.notices ?? []) rows.value = { ...rows.value, [`ack-track:${n.id}`]: n };
        return out;
      }
      case "form-tracking": {
        const res = await $fetch<{ forms: Array<{ id: string; title: string; dueDate: string | null; reached: number; pending: unknown[] }> }>(
          "/api/org/forms/pending",
          { query: q() },
        );
        for (const f of res.forms ?? []) rows.value = { ...rows.value, [`form-track:${f.id}`]: f };
        return fromTracking(
          (res.forms ?? []).map((f) => ({ id: f.id, title: f.title, due: f.dueDate, missing: f.pending.length, reached: f.reached })),
          "form",
          hat,
          now(),
        );
      }
      case "contracts": {
        if (!isEnabled("vendors") || !w.value.capabilities.includes("money:read")) return [];
        const res = await $fetch<{ contracts: Parameters<typeof fromContracts>[0] }>("/api/org/vendors/contracts-due", { query: q() });
        return fromContracts(res.contracts ?? [], hat, now());
      }
      case "project-dates": {
        if (!isEnabled("projects") || !w.value.capabilities.includes("money:read")) return [];
        const res = await $fetch<{ dates: Parameters<typeof fromProjectDates>[0] }>("/api/org/projects/dates-due", { query: q() });
        return fromProjectDates(res.dates ?? [], hat, now());
      }
      case "delegated-queue": {
        const ctx = w.value.roleContext;
        const all = (await listRequests({}, ["date_created"])) as unknown as ManagerRequest[];
        const queue = delegatedQueue(all, (area) => !!ctx?.areas?.[area]?.canWork);
        return fromManagerQueue(queue, "manager", now());
      }
      case "my-tasks": {
        const tasks = (await listTasks({ assignee: "me", parent: "none" })) as any[];
        return fromTasks(tasks, "team", now());
      }
      case "area-queue": {
        const helps = w.value.roleContext?.helps ?? [];
        const counts: Record<string, number> = {};
        const today = new Date().toISOString().slice(0, 10);
        if (helps.includes("documents"))
          counts.documents = ((await docsApi.list({ fields: ["id"], filter: { organization: { _eq: orgId }, status: { _eq: "draft" } }, limit: 200 })) as any[]).length;
        if (helps.includes("feedback"))
          counts.feedback = (await $fetch<{ polls: unknown[] }>("/api/org/polls", { query: { orgId, statuses: "open" } })).polls.length;
        if (helps.includes("projects")) counts.projects = overdueProjectCount(await $fetch<any[]>("/api/org/projects", { query: { orgId, parent: "none" } }), today);
        if (helps.includes("responsibilities"))
          counts.responsibilities = unassignedJobCount((await $fetch<{ responsibilities: any[] }>("/api/org/responsibilities", { query: { orgId } })).responsibilities);
        return fromTeamQueue(teamQueueRows(helps, counts), "team");
      }
      case "up-next": {
        const tenantUnbilled = !roles.value.includes("owner") && w.value.billed !== true;
        // Dates read on the person's own clock when they chose a zone (account page),
        // else on the community's, as before. The account read is shared and runs
        // beside the others; the community's zone is skipped when the account has
        // already answered with a zone of the person's own.
        account.load(w.value.userId);
        const ownKnown = account.settled.value && !!account.prefs.value?.timeZone;
        const [charges, meetings, polls, tz] = await Promise.all([
          isEnabled("payments") && w.value.memberId && !tenantUnbilled
            ? $fetch<{ charges: NonNullable<UpNextInput["charges"]> }>("/api/org/money/my-charges", { query: q() }).then((r) => r.charges ?? [])
            : Promise.resolve([]),
          isEnabled("meetings")
            ? $fetch<{ meetings: any[] }>("/api/org/meetings/mine", { query: q() }).then((r) =>
                (r.meetings ?? [])
                  .filter((m) => m.status !== "completed" && !!m.meeting_date && Date.parse(m.meeting_date) >= Date.now())
                  .map((m) => ({ id: m.id, title: m.title, meeting_date: m.meeting_date, location: m.location ?? null })),
              )
            : Promise.resolve([]),
          isEnabled("polls") && roles.value.includes("owner")
            ? listOrgPolls(["open"]).then((open) =>
                open.flatMap((p: any) =>
                  p.you?.canVote
                    ? [{ id: String(p.id), title: p.title, closes_at: p.closes_at ?? null, voted: p.you.units?.length ? p.you.units.every((u: any) => !!u.vote) : !!p.you.mine }]
                    : [],
                ),
              )
            : Promise.resolve([]),
          ownKnown
            ? Promise.resolve(null)
            : (orgItems.get(orgId, { fields: ["timezone"] }) as Promise<any>).then((o) => (o?.timezone as string | null) ?? null).catch(() => null),
          account.ready(),
        ]);
        const timeZone = personTimeZone(account.prefs.value?.timeZone, orgTimeZone({ timezone: tz }));
        const items = buildUpNext({ charges, meetings, polls }, { asOf: now(), timeZone, limit: 20 });
        return fromUpNext(items, residencyHat.value, now(), timeZone);
      }
      case "notices": {
        const res = await $fetch<{ notices: AckNotice[] }>("/api/org/acknowledgments/mine", { query: q() });
        return fromAcknowledgments(res.notices ?? [], residencyHat.value, now());
      }
      case "forms-to-sign": {
        const res = await $fetch<{ forms: OwedForm[] }>("/api/org/forms/mine", { query: q() });
        const forms = res.forms ?? [];
        const items = fromForms(
          forms.map((f) => ({ id: f.id, organization: orgId, title: f.title, due_date: f.dueDate })),
          residencyHat.value,
          now(),
        );
        // The sign sheet wants the owed form, not the shaped row.
        return items.map((it, i) => ({ ...it, ref: forms[i] }));
      }
    }
  }

  async function commit(item: NeedItem) {
    if (item.source === "acknowledge") return acknowledge(String((item.ref as AckNotice).id), "button");
    if (item.source === "task") return toggleComplete(item.ref as any);
  }

  const sources = computed<NeedSource[]>(() =>
    w.value.orgId
      ? keys.value.map((key) => ({
          id: key,
          label: LABEL[key],
          load: () => load(key),
          commit: key === "notices" || key === "my-tasks" ? commit : undefined,
        }))
      : [],
  );

  return { sources, roles, rows, stackApi };
}
