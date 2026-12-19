/**
 * useHomeTileValues — the number under each tile the person chose
 * (docs/plan-home-hybrid.md (a), (c)). Only the tiles on the home are read, and
 * a read two tiles share (charges, requests, tasks, my charges, meetings,
 * tracking) is made once per refresh. A tile whose read fails says "—" with a
 * Retry; it never disappears (the layout is the person's, not the data's).
 *
 * It also answers the caught-up card's facts (open requests, past due, next
 * dues…) from the same reads, so the empty stack costs no extra request when
 * the matching tile is shown.
 */
import { TILE_CATALOG, type TileKey } from "#core/shared/home/tiles";
import { memberStanding } from "#core/shared/money/member-balance";
import { money, requestBuckets, staleRequests, summariseOccupancy } from "#core/shared/home/glances";
import { paidThisYear, openRequests, type HomeCharge, type HomeRequest } from "#core/shared/home/member-home";
import { teamProgress, weekStrip, type HomeTask } from "#core/shared/home/board-team-home";
import { delegatedQueue, isOpenStatus, responseHoursSeries, type ManagerRequest } from "#core/shared/home/manager-home";
import { overdueProjectCount, teamQueueRows, unassignedJobCount } from "#core/shared/home/team-queue";
import { vendorEndsOn } from "#core/shared/vendors/contract-end";
import { residencyFor } from "#core/shared/members/residency";
import { RESIDENCY_UNIT_FIELDS } from "#core/shared/members/residency";
import type { RoleContext } from "#core/shared/roles/role-context";
import type { CaughtUpFacts } from "#core/shared/home/needs";

export type TileMarkData =
  | { kind: "sparkline"; values: number[] }
  | { kind: "ring"; value: number; max: number }
  // `money`: the meter's words are dollars ("$0 of $940.50"), not a bare "0 of 940.5".
  | { kind: "meter"; value: number; limit: number; money?: boolean }
  | { kind: "bars"; values: { label: string; value: number }[] }
  | { kind: "strip"; values: { label: string; value: number }[] };

export interface TileValue {
  value: string;
  sub?: string;
  tone?: "bad" | "warn" | "good" | null;
  mark?: TileMarkData | null;
}

export interface TileState extends Partial<TileValue> {
  key: TileKey;
  value: string;
  label: string;
  route: string;
  loading: boolean;
  error: boolean;
}

export interface TileWho {
  orgId: string | null;
  userId: string | null;
  memberId: string | null;
  roleContext: RoleContext | null | undefined;
}

const DAY = 86_400_000;
const short = (d: string | number) => new Date(d).toLocaleDateString("en-US", { month: "short", day: "numeric" });
const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

export function useHomeTileValues(keys: MaybeRefOrGetter<readonly TileKey[]>, who: MaybeRefOrGetter<TileWho>) {
  const w = computed(() => toValue(who));
  const { isEnabled } = useModules();
  const requestItems = useDirectusItems("hoa_requests");
  const memberItems = useDirectusItems("hoa_members");
  const unitItems = useDirectusItems("hoa_units");
  const vendorItems = useDirectusItems("hoa_vendors");
  const docItems = useDirectusItems("hoa_documents");
  const orgItems = useDirectusItems("hoa_organizations");
  const { list: listTasks } = useTasks();
  const unread = useChannelUnread();

  // One read per refresh, shared by every tile that needs it.
  let memo = new Map<string, Promise<any>>();
  const once = <T>(name: string, read: () => Promise<T>): Promise<T> => {
    if (!memo.has(name)) memo.set(name, read());
    return memo.get(name)!;
  };
  const orgId = () => w.value.orgId!;
  const q = () => ({ orgId: orgId() });

  // The Money hub's own summary (B.2): collected by month and the aging, over every open charge, not a page of them.
  type HubSummary = { months?: Array<{ amount: number }>; outstanding?: { amount?: number }; aging?: { pastDue?: number; pastDueCount?: number; outstanding?: number } };
  const hub = () =>
    once("money-summary", async () =>
      isEnabled("payments") ? (await $fetch<HubSummary>("/api/org/money/summary", { query: q() }).catch(() => null)) ?? {} : ({} as HubSummary),
    );
  const collectedMonths = async () => (await hub()).months ?? [];
  const openReqs = () =>
    once("open-requests", async () =>
      (await requestItems.list({
        fields: ["id", "status", "date_created", "type", "title"],
        filter: { organization: { _eq: orgId() }, status: { _nin: ["resolved", "closed"] } },
        sort: ["date_created"],
        limit: 500,
      })) as any[],
    );
  const managerReqs = () =>
    once("manager-requests", async () =>
      (await requestItems.list({
        fields: ["id", "status", "type", "date_created", "date_updated"],
        filter: { organization: { _eq: orgId() } },
        sort: ["-date_updated"],
        limit: 500,
      })) as ManagerRequest[],
    );
  const members = () =>
    once("members", async () =>
      (await memberItems.list({
        fields: ["id", "member_type", ...RESIDENCY_UNIT_FIELDS],
        filter: { organization: { _eq: orgId() }, status: { _in: ["active", "inactive"] } },
        limit: -1,
      })) as any[],
    );
  const myRead = () => once("my-charges", async () => await $fetch<{ charges: HomeCharge[]; credit?: number }>("/api/org/money/my-charges", { query: q() }));
  const myCharges = async () => (await myRead()).charges ?? [];
  // The owner's held credit comes from the same read as their charges (the route works it out).
  const myCredit = async () => (await myRead()).credit ?? 0;
  const myTasks = () => once("my-tasks", async () => (await listTasks({ assignee: "me", parent: "none" })) as HomeTask[]);
  const meetings = () =>
    once("meetings", async () =>
      ((await $fetch<{ meetings: any[] }>("/api/org/meetings/mine", { query: q() })).meetings ?? [])
        .filter((m) => m.status !== "completed" && m.meeting_date && Date.parse(m.meeting_date) >= Date.now())
        .sort((a, b) => Date.parse(a.meeting_date) - Date.parse(b.meeting_date)),
    );
  const ackPending = () => once("ack-pending", async () => (await $fetch<{ notices: { pending: unknown[] }[] }>("/api/org/acknowledgments/pending", { query: q() })).notices ?? []);
  const formPending = () =>
    once("form-pending", async () => (await $fetch<{ forms: { reached: number; signed: unknown[]; pending: unknown[] }[] }>("/api/org/forms/pending", { query: q() })).forms ?? []);

  const nextMeetingValue = async (): Promise<TileValue> => {
    const m = (await meetings())[0];
    return m ? { value: short(m.meeting_date), sub: [m.title, m.location].filter(Boolean).join(" · ") } : { value: "None", sub: "Nothing scheduled" };
  };

  const READ: Record<TileKey, () => Promise<TileValue>> = {
    "past-due": async () => {
      const h = await hub();
      const pd = { total: h.aging?.pastDue ?? 0, count: h.aging?.pastDueCount ?? 0 };
      const owed = h.aging?.outstanding ?? 0;
      return { value: money(pd.total), sub: pd.count ? `${plural(pd.count, "charge")} · of ${money(owed)} owed` : "Every account is current", tone: pd.total > 0 ? "bad" : "good", mark: owed > 0 ? { kind: "meter", value: pd.total, limit: owed, money: true } : null };
    },
    collected: async () => {
      const months = await collectedMonths();
      return { value: money(months.at(-1)?.amount ?? 0), sub: "This month", mark: { kind: "sparkline", values: months.map((m) => m.amount) } };
    },
    "open-requests": async () => {
      const rows = await openReqs();
      const stale = staleRequests(rows);
      return { value: String(rows.length), sub: stale ? `${stale} over 30 days` : "None over 30 days", tone: stale ? "warn" : null, mark: { kind: "bars", values: requestBuckets(rows).map((b) => ({ label: b.short, value: b.count })) } };
    },
    members: async () => ({ value: String((await members()).length), sub: "In the directory" }),
    "owners-tenants": async () => {
      const rows = await members();
      const owners = rows.filter((m) => residencyFor(m) === "owner").length;
      const tenants = rows.filter((m) => residencyFor(m) === "tenant").length;
      return { value: `${owners} / ${tenants}`, sub: "Owners / tenants", mark: owners + tenants ? { kind: "meter", value: owners, limit: owners + tenants } : null };
    },
    occupancy: async () => {
      const units = (await unitItems.list({ fields: ["id", "status", "occupancy"], filter: { organization: { _eq: orgId() }, status: { _in: ["active", "inactive"] } }, limit: -1 })) as any[];
      const s = summariseOccupancy(units);
      return s.ownerPct == null ? { value: String(units.length), sub: "Homes, occupancy not recorded" } : { value: `${Math.round(s.ownerPct)}%`, sub: "Owner-occupied", mark: { kind: "ring", value: Math.round(s.ownerPct), max: 100 } };
    },
    "email-engagement": async () => {
      const res = await $fetch<{ chartData: { delivered: number; opened: number }[] }>("/api/email/dashboard-activity", { query: { organizationId: orgId() } });
      const days = res?.chartData ?? [];
      const delivered = days.reduce((s, d) => s + (d.delivered || 0), 0);
      const opened = days.reduce((s, d) => s + (d.opened || 0), 0);
      return { value: delivered ? `${Math.round((opened / delivered) * 100)}%` : "—", sub: delivered ? "Opened, last 7 days" : "Nothing sent lately", mark: { kind: "sparkline", values: days.map((d) => d.opened || 0) } };
    },
    "acks-outstanding": async () => {
      const n = (await ackPending()).reduce((s, x) => s + x.pending.length, 0);
      return { value: String(n), sub: n ? "Still to acknowledge" : "Everyone has acknowledged" };
    },
    "forms-outstanding": async () => {
      const n = (await formPending()).reduce((s, x) => s + x.pending.length, 0);
      return { value: String(n), sub: n ? "Signatures still owed" : "Everyone has signed" };
    },
    "ai-briefing": async () => {
      const res = await $fetch<{ briefing: { points?: string[]; savedAt?: string | null } | null }>("/api/ai/director/briefing", { query: q() });
      const n = res?.briefing?.points?.length ?? 0;
      return { value: n ? plural(n, "point") : "None yet", sub: res?.briefing?.savedAt ? `Saved ${short(res.briefing.savedAt)}` : "No saved briefing" };
    },
    payments: async () => {
      const months = await collectedMonths();
      return { value: money(months.at(-1)?.amount ?? 0), sub: "Paid this month", mark: { kind: "sparkline", values: months.map((m) => m.amount) } };
    },
    unread: async () => {
      await unread.refresh();
      const n = unread.total.value;
      return { value: String(n), sub: n ? "Unread messages" : "All read" };
    },
    "open-communities": async () => {
      const ctx = w.value.roleContext;
      const queue = delegatedQueue(await managerReqs(), (a) => !!ctx?.areas?.[a]?.canWork);
      return { value: String(queue.length), sub: "Open in your queue" };
    },
    "hours-to-finish": async () => {
      const series = responseHoursSeries(await managerReqs(), new Date());
      return { value: `${series.at(-1) ?? 0} h`, sub: "Average, last week", mark: { kind: "sparkline", values: series } };
    },
    "oldest-open": async () => {
      const ctx = w.value.roleContext;
      const oldest = delegatedQueue(await managerReqs(), (a) => !!ctx?.areas?.[a]?.canWork)[0];
      if (!oldest) return { value: "None", sub: "Nothing open" };
      const days = Math.floor((Date.now() - Date.parse(oldest.date_created ?? "")) / DAY);
      return { value: plural(days, "day"), sub: oldest.title ?? "Request", tone: days > 3 ? "warn" : null };
    },
    "open-by-community": async () => {
      const rows = (await managerReqs()).filter((r) => isOpenStatus(r.status));
      const by = new Map<string, number>();
      for (const r of rows) by.set(r.type ?? "other", (by.get(r.type ?? "other") ?? 0) + 1);
      return { value: String(rows.length), sub: "Open, by type", mark: { kind: "bars", values: [...by].map(([label, value]) => ({ label, value })) } };
    },
    "contracts-ending": async () => {
      const vendors = (await vendorItems.list({ fields: ["id", "status", "contract_end", "active_until"], filter: { organization: { _eq: orgId() } }, limit: -1 })) as any[];
      const soon = vendors.filter((v) => {
        const d = vendorEndsOn(v);
        if (v.status === "archived" || !d) return false;
        const t = Date.parse(`${d}T00:00:00Z`) - Date.now();
        return t >= -DAY && t <= 90 * DAY;
      }).length;
      return { value: String(soon), sub: "Ending in 90 days", tone: soon ? "warn" : null };
    },
    signatures: async () => {
      const forms = await formPending();
      const reached = forms.reduce((s, f) => s + f.reached, 0);
      const signed = forms.reduce((s, f) => s + f.signed.length, 0);
      return { value: reached ? `${signed} of ${reached}` : "None open", sub: "Signed", mark: reached ? { kind: "ring", value: signed, max: reached } : null };
    },
    "next-meeting": nextMeetingValue,
    "budget-used": async () => ({ value: "Open", sub: "This year's budget" }),
    "tasks-done": async () => {
      const p = teamProgress(await myTasks());
      return { value: `${p.done} of ${p.total}`, sub: "Tasks done", mark: p.total ? { kind: "ring", value: p.done, max: p.total } : null };
    },
    "due-this-week": async () => {
      const days = weekStrip(await myTasks(), new Date());
      const n = days.reduce((s, d) => s + d.due, 0);
      return { value: String(n), sub: "Due in 7 days", mark: { kind: "strip", values: days.map((d) => ({ label: d.label, value: d.due })) } };
    },
    "area-queue": async () => {
      const helps = w.value.roleContext?.helps ?? [];
      const counts: Record<string, number> = {};
      const today = new Date().toISOString().slice(0, 10);
      if (helps.includes("documents")) counts.documents = ((await docItems.list({ fields: ["id"], filter: { organization: { _eq: orgId() }, status: { _eq: "draft" } }, limit: 200 })) as any[]).length;
      if (helps.includes("projects")) counts.projects = overdueProjectCount(await $fetch<any[]>("/api/org/projects", { query: { orgId: orgId(), parent: "none" } }), today);
      if (helps.includes("responsibilities")) counts.responsibilities = unassignedJobCount((await $fetch<{ responsibilities: any[] }>("/api/org/responsibilities", { query: q() })).responsibilities);
      const n = teamQueueRows(helps, counts).reduce((s, r) => s + r.count, 0);
      return { value: String(n), sub: n ? "Waiting in your areas" : "Nothing waiting" };
    },
    balance: async () => {
      const mine = await myCharges();
      // One owner's standing: due now, net of the credit they hold (`memberStanding`).
      const { open: rows, owedNow: owed } = memberStanding(mine as any[], await myCredit());
      if (owed > 0) return { value: money(owed), sub: "Due now", tone: "bad" };
      const next = rows[0];
      return { value: "Paid up", sub: next ? `Next ${money(Number(next.amount_remaining))} ${short(next.due_date!)}` : "Nothing due", tone: "good" };
    },
    "my-requests": async () => {
      const rows = openRequests(
        (await requestItems.list({
          fields: ["id", "title", "status", "type", "metadata"],
          filter: { organization: { _eq: orgId() }, submitted_by: { _eq: w.value.userId } },
          sort: ["-date_updated"],
          limit: 20,
        })) as HomeRequest[],
      );
      const latest = rows[0];
      const state = latest ? String(latest.metadata?.workflow_state ?? latest.status ?? "").replace(/[_-]+/g, " ") : "";
      return { value: String(rows.length), sub: latest ? `${latest.title ?? "Latest"}: ${state}` : "None open" };
    },
    "paid-this-year": async () => {
      const p = paidThisYear(await myCharges(), new Date().getFullYear());
      return { value: money(p.paid), sub: `of ${money(p.charged)} this year`, mark: p.charged ? { kind: "ring", value: p.paid, max: p.charged } : null };
    },
    "management-contact": async () => {
      const org = (await orgItems.get(orgId(), { fields: ["phone", "email"] })) as any;
      return { value: org?.phone || org?.email || "—", sub: org?.phone && org?.email ? org.email : "Management" };
    },
    "next-in-building": nextMeetingValue,
    "recent-documents": async () => {
      const docs = (await docItems.list({ fields: ["id", "title", "date_created"], filter: { organization: { _eq: orgId() }, status: { _eq: "published" } }, sort: ["-date_created"], limit: 1 })) as any[];
      return docs[0] ? { value: short(docs[0].date_created), sub: docs[0].title } : { value: "None", sub: "No documents yet" };
    },
  };

  const values = ref<Record<string, TileValue>>({});
  const failed = ref<Record<string, boolean>>({});
  const loadingKeys = ref<Record<string, boolean>>({});

  async function readOne(key: TileKey) {
    if (!w.value.orgId) return;
    loadingKeys.value = { ...loadingKeys.value, [key]: true };
    try {
      const v = await READ[key]();
      values.value = { ...values.value, [key]: v };
      failed.value = { ...failed.value, [key]: false };
    } catch {
      failed.value = { ...failed.value, [key]: true };
    } finally {
      loadingKeys.value = { ...loadingKeys.value, [key]: false };
    }
  }

  async function refresh() {
    memo = new Map();
    await Promise.all(toValue(keys).map(readOne));
  }

  /** Retry one tile: its shared read is made again. */
  function retry(key: TileKey) {
    memo = new Map();
    return readOne(key);
  }

  watch(
    () => [w.value.orgId, toValue(keys).join("|")] as const,
    ([org], before) => {
      if (!import.meta.client && typeof window === "undefined") return;
      if (!org) return;
      if (before && before[0] === org) {
        // Layout changed: read only what is new.
        for (const k of toValue(keys)) if (!values.value[k] && !loadingKeys.value[k]) void readOne(k);
        return;
      }
      values.value = {};
      void refresh();
    },
    { immediate: true },
  );

  const tiles = computed<TileState[]>(() =>
    toValue(keys).map((key) => ({
      key,
      label: TILE_CATALOG[key].label,
      route: TILE_CATALOG[key].route,
      ...(values.value[key] ?? { value: "" }),
      loading: !values.value[key] && !failed.value[key],
      error: !!failed.value[key],
    })),
  );

  /** The caught-up card's facts, from reads already made (or made now, once). */
  async function caughtUpFacts(roles: readonly string[]): Promise<CaughtUpFacts> {
    const facts: CaughtUpFacts = {};
    const quiet = <T>(p: Promise<T>) => p.catch(() => null);
    if (roles.includes("admin")) facts.openRequests = (await quiet(openReqs()))?.length ?? null;
    else if (roles.includes("manager")) facts.medianHours = (await quiet(managerReqs())) ? responseHoursSeries(await managerReqs(), new Date()).at(-1) ?? null : null;
    else if (roles.includes("board")) {
      const h = await quiet(hub());
      facts.pastDue = h?.aging ? (h.aging.pastDue ?? 0) : null;
    } else if (roles.includes("team")) {
      const tasks = await quiet(myTasks());
      if (tasks) {
        const start = new Date(Date.now() + 7 * DAY);
        facts.dueNextWeek = weekStrip(tasks, start).reduce((s, d) => s + d.due, 0);
      }
    } else if (roles.includes("owner") && isEnabled("payments")) {
      const rows = await quiet(myCharges());
      const next = (rows ?? [])
        .filter((c) => c.counted !== false && Number(c.amount_remaining) > 0 && c.due_date && Date.parse(c.due_date) > Date.now())
        .sort((a, b) => String(a.due_date).localeCompare(String(b.due_date)))[0];
      if (next) facts.nextDues = { amount: Number(next.amount_remaining), date: next.due_date!.slice(0, 10) };
    }
    return facts;
  }

  return { tiles, refresh, retry, caughtUpFacts };
}
