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
  requested_by?: { first_name?: string; last_name?: string } | null;
  approved_by?: { first_name?: string; last_name?: string } | null;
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

  async function fetchActions(opts: { status?: string; entityType?: string; entityId?: string } = {}) {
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

  const pending = computed(() => actions.value.filter((a) => a.status === "pending"));

  return {
    pendingCount,
    actions,
    pending,
    loading,
    busyId,
    isBusy,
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
