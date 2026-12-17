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
  const pendingCount = useState<number>("aiPendingCount", () => 0);
  const actions = ref<AiActionRow[]>([]);
  const loading = ref(false);
  // Every decision on its way, by proposal. One shared id let a press on card B
  // unlock card A while A was still being approved, so A could be sent twice.
  const busyIds = ref<string[]>([]);
  const isBusy = (id: string) => busyIds.value.includes(id);
  /** The latest one running; `isBusy(id)` is the one to ask about a card. */
  const busyId = computed<string | null>(() => busyIds.value.at(-1) ?? null);
  const { can, load: loadAiAccess } = useAiAccess();

  async function refreshPendingCount() {
    await loadAiAccess();
    // The queue is a notices surface: nothing to count for someone without it.
    if (!can("notices")) {
      pendingCount.value = 0;
      return;
    }
    if (!orgId.value) return;
    try {
      const res = await $fetch<{ count: number }>("/api/ai/actions/pending-count", {
        query: { orgId: orgId.value },
      });
      pendingCount.value = res.count ?? 0;
    } catch {
      /* leave as-is */
    }
  }

  async function fetchActions(opts: { status?: string; entityType?: string; entityId?: string; limit?: number } = {}) {
    await loadAiAccess();
    if (!can("notices")) {
      actions.value = [];
      return;
    }
    if (!orgId.value) return;
    loading.value = true;
    try {
      const res = await $fetch<{ actions: AiActionRow[] }>("/api/ai/actions", {
        query: { orgId: orgId.value, ...opts },
      });
      actions.value = res.actions || [];
    } catch {
      actions.value = [];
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

/** Read-only accessor for just the shared badge count (no fetch wiring). */
export function useAiPendingCount() {
  return useState<number>("aiPendingCount", () => 0);
}
