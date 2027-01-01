// useAiActions — client state for the assistant's HITL action queue (Phase 4).
// Lists proposals + history, drives approve/reject/edit/undo, and keeps a shared
// pending-count for the launcher badge. All authorization + execution is
// server-side; this reads the queue and posts decisions.

export interface AiActionRow {
  id: string;
  action_type: string;
  status: "pending" | "approved" | "rejected" | "executed" | "failed";
  category?: string | null;
  risk?: string | null;
  outbound?: boolean | null;
  payload?: Record<string, any> | null;
  preview?: Record<string, any> | null;
  result?: Record<string, any> | null;
  error_message?: string | null;
  title?: string | null;
  entity_type?: string | null;
  entity_id?: string | null;
  date_created?: string | null;
  date_updated?: string | null;
  conversation?: string | null;
  requested_by?: { first_name?: string; last_name?: string } | null;
  approved_by?: { first_name?: string; last_name?: string } | null;
}

/** What a batch approval answered, one entry per card, so a partial result can be told as it was. */
export interface AiBulkResult {
  approved: number;
  rejected: number;
  failed: number;
  /** Outbound cards an approve batch left for their own card. */
  held: number;
  results: { id: string; status: string; error?: string }[];
}

export function useAiActions(orgId: Ref<string | null | undefined>) {
  // Shared across the badge + the panel so a decision updates both.
  const badge = useAiPendingBadge();
  const pendingCount = useAiPendingCount();
  const actions = ref<AiActionRow[]>([]);
  const loading = ref(false);
  // Every decision on its way, by proposal. One shared id let a press on card B
  // unlock card A while A was still being approved, so A could be sent twice.
  const busyIds = ref<string[]>([]);
  const isBusy = (id: string) => busyIds.value.includes(id);
  /** The latest one running; `isBusy(id)` is the one to ask about a card. */
  const busyId = computed<string | null>(() => busyIds.value.at(-1) ?? null);
  const { can, load: loadAiAccess } = useAiAccess();

  // The panel outlives the page: the last community's cards go with it.
  watch(
    () => orgId.value,
    () => {
      actions.value = [];
    },
  );

  // A page that was left does not take the shared badge back.
  let left = false;
  if (getCurrentScope()) onScopeDispose(() => (left = true));

  async function refreshPendingCount() {
    if (left) return;
    const org = orgId.value ?? null;
    badge.claim(org);
    await loadAiAccess();
    // The queue is a notices surface: nothing to count for someone without it.
    if (!can("notices")) {
      badge.put(org, 0);
      return;
    }
    if (!org) return;
    try {
      const res = await $fetch<{ count: number }>("/api/ai/actions/pending-count", {
        query: { orgId: org },
      });
      badge.put(org, res.count ?? 0);
    } catch {
      /* leave as-is */
    }
  }

  async function fetchActions(opts: { status?: string; entityType?: string; entityId?: string; limit?: number } = {}) {
    const org = orgId.value;
    await loadAiAccess();
    if (orgId.value !== org) return;
    if (!can("notices")) {
      actions.value = [];
      return;
    }
    if (!org) return;
    loading.value = true;
    try {
      const res = await $fetch<{ actions: AiActionRow[] }>("/api/ai/actions", {
        query: { orgId: org, ...opts },
      });
      if (orgId.value === org) actions.value = res.actions || [];
    } catch {
      if (orgId.value === org) actions.value = [];
    } finally {
      loading.value = false;
    }
  }

  /** One write per proposal at a time; a second press on the same one does nothing. */
  async function post(id: string, verb: string, extra: Record<string, any>, reread: () => Promise<unknown>) {
    if (!orgId.value || isBusy(id)) return;
    busyIds.value = [...busyIds.value, id];
    try {
      await $fetch(`/api/ai/actions/${id}/${verb}`, {
        method: "POST",
        body: { orgId: orgId.value, ...extra },
      });
      await reread();
    } finally {
      busyIds.value = busyIds.value.filter((x) => x !== id);
    }
  }

  const decide = (id: string, decision: "approve" | "reject") =>
    post(id, decision, {}, () => Promise.all([fetchActions(), refreshPendingCount()]));
  const edit = (id: string, payload: Record<string, any>) => post(id, "edit", { payload }, () => fetchActions());
  const undo = (id: string) => post(id, "undo", {}, () => fetchActions());

  /**
   * Approve several cards in one request. The server holds outbound ones back
   * whatever is sent; the answer says, card by card, what happened. A request
   * that fails as a whole throws and changes nothing here.
   */
  const bulkBusy = ref(false);
  async function approveMany(ids: string[]): Promise<AiBulkResult | null> {
    if (!orgId.value || !ids.length || bulkBusy.value) return null;
    bulkBusy.value = true;
    busyIds.value = [...busyIds.value, ...ids];
    try {
      const res = await $fetch<AiBulkResult>("/api/ai/actions/bulk", {
        method: "POST",
        body: { orgId: orgId.value, ids, decision: "approve" },
      });
      return { held: 0, ...res };
    } finally {
      busyIds.value = busyIds.value.filter((x) => !ids.includes(x));
      bulkBusy.value = false;
      await Promise.all([fetchActions(), refreshPendingCount()]).catch(() => {});
    }
  }

  const pending = computed(() => actions.value.filter((a) => a.status === "pending"));

  return {
    pendingCount,
    actions,
    pending,
    loading,
    busyId,
    isBusy,
    bulkBusy,
    approveMany,
    refreshPendingCount,
    fetchActions,
    approve: (id: string) => decide(id, "approve"),
    reject: (id: string) => decide(id, "reject"),
    edit,
    undo,
  };
}

/**
 * Writing the shared badge: a read claims it for its community first (another's
 * count goes at once), and its answer counts only while that claim stands.
 */
export function useAiPendingBadge() {
  const count = useAiPendingCount();
  const heldFor = useState<string | null>("aiPendingOrg", () => null);
  return {
    claim(org: string | null) {
      if (heldFor.value === org) return;
      heldFor.value = org;
      count.value = 0;
    },
    put(org: string | null, n: number) {
      if (heldFor.value === org) count.value = n;
    },
  };
}

/** Read-only accessor for just the shared badge count (no fetch wiring). */
export function useAiPendingCount() {
  return useState<number>("aiPendingCount", () => 0);
}
