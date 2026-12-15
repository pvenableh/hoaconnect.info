/**
 * useRequestQueueActions — the staff queue's verbs on `admin/requests` and
 * `manage/inquiries` (docs/plan-ux-rollout.md W7.1, 2.3, 2.9 Queues).
 *
 * Close is an instant verb, shaped as useProfileChangeDecide's Approve: the row
 * leaves the open queue at once and the write waits out the 6 s Undo window
 * (`createDeferredQueue`), so Undo makes no call; what is waiting is written
 * when the page hides or the list unmounts. Assign always comes from the person
 * sheet (the sheet is the guard) and is written at once. `closeMany` and
 * `assignMany` are the selection's verbs, after the bar's confirm names the count.
 *
 * Both write through the inquiries routes (`/api/org/inquiries/:id/transition`
 * with `close`, `/api/org/inquiries/:id/assign`), which check the caller works
 * requests and that the person does; admins pass the same gate.
 */
import { toast } from "vue-sonner";
import { createDeferredQueue } from "#core/shared/undo/deferred-commit";
import { showUndoToast } from "#core/app/utils/undo-toast";
import { failureReason } from "#core/shared/failure-reason";

export interface RequestAssignee {
  id: string;
  name: string;
  role: string;
}

type Row = { id: string; title?: string | null };

const plural = (n: number, one: string, other: string) => (n === 1 ? `1 ${one}` : `${n} ${other}`);

export function useRequestQueueActions(opts: { orgId: MaybeRefOrGetter<string | null | undefined>; onCommitted?: () => unknown }) {
  /** Closed inside the Undo window: out of the list meanwhile. */
  const held = ref(new Set<string>());
  /** Written (or being written) here: out of the open list until the refresh lands. */
  const gone = ref(new Set<string>());
  let leaving = false;
  const queue = createDeferredQueue({ onError: (k) => console.warn("[requests] deferred close failed", k) });
  const { announce } = useNotifyEvent();

  const drop = (set: typeof held, id: string) => {
    const next = new Set(set.value);
    next.delete(id);
    set.value = next;
  };
  const add = (set: typeof held, id: string) => (set.value = new Set(set.value).add(id));
  const orgId = () => toValue(opts.orgId) || undefined;

  const postClose = async (id: string) => {
    const res = await $fetch<{ commentId: string | null; announce: boolean }>(`/api/org/inquiries/${id}/transition`, {
      method: "POST",
      body: { orgId: orgId(), close: true },
      ...(leaving ? { keepalive: true } : {}),
    });
    if (res?.announce && res.commentId) announce("hoa_comments", res.commentId);
  };
  const postAssign = (id: string, userId: string | null) =>
    $fetch(`/api/org/inquiries/${id}/assign`, { method: "POST", body: { orgId: orgId(), userId } });

  /** The rows as staff see them: closed-and-waiting and closed-here ones left out. */
  function view<T extends Row>(rows: readonly T[]): T[] {
    if (!held.value.size && !gone.value.size) return [...rows];
    return rows.filter((r) => !held.value.has(r.id) && !gone.value.has(r.id));
  }

  function close(r: Row) {
    if (held.value.has(r.id) || gone.value.has(r.id)) return;
    add(held, r.id);
    const handle = queue.defer(`close:${r.id}`, async () => {
      add(gone, r.id);
      drop(held, r.id);
      try {
        await postClose(r.id);
        await opts.onCommitted?.();
      } catch (e: any) {
        drop(gone, r.id);
        toast.error(failureReason(e, "Couldn't close the request"));
      }
    });
    // Inside the window nothing was written: the row comes back as it was.
    showUndoToast("Closed", { handle, description: r.title ?? undefined, onUndone: () => drop(held, r.id), tooLate: "The request was already closed." });
  }

  /** Close several at once (the selection's verb, after its confirm). */
  async function closeMany(rows: readonly Row[]): Promise<number> {
    let done = 0;
    for (const r of rows) {
      if (held.value.has(r.id) || gone.value.has(r.id)) continue;
      add(gone, r.id);
      try {
        await postClose(r.id);
        done++;
      } catch (e: any) {
        drop(gone, r.id);
        toast.error(`${r.title || "A request"}: ${failureReason(e, "couldn't close")}`);
      }
    }
    if (done) toast.success(`Closed ${plural(done, "request", "requests")}`);
    await opts.onCommitted?.();
    return done;
  }

  /** Give one or more requests to `person` (null: unassigned). Written at once. */
  async function assign(rows: readonly Row[], person: RequestAssignee | null): Promise<number> {
    let done = 0;
    for (const r of rows) {
      try {
        await postAssign(r.id, person?.id ?? null);
        done++;
      } catch (e: any) {
        toast.error(`${r.title || "A request"}: ${failureReason(e, "couldn't assign")}`);
      }
    }
    if (done) {
      const what = rows.length === 1 ? rows[0]!.title || "The request" : plural(done, "request", "requests");
      toast.success(person ? `Assigned to ${person.name}` : "Unassigned", { description: what });
    }
    await opts.onCommitted?.();
    return done;
  }

  /** After a refresh: forget what the server no longer lists as open. */
  function settle(openIds: readonly string[]) {
    const live = new Set(openIds);
    gone.value = new Set([...gone.value].filter((id) => live.has(id)));
  }

  const flush = () => {
    leaving = true;
    return queue.flush().finally(() => (leaving = false));
  };

  if (import.meta.client && getCurrentInstance()) {
    const onHide = () => void flush();
    const onVis = () => document.visibilityState === "hidden" && void flush();
    onMounted(() => {
      window.addEventListener("pagehide", onHide);
      document.addEventListener("visibilitychange", onVis);
    });
    onBeforeUnmount(() => {
      window.removeEventListener("pagehide", onHide);
      document.removeEventListener("visibilitychange", onVis);
      void flush();
    });
  }

  return { view, close, closeMany, assign, settle, flush, held, pending: queue.pending };
}

/**
 * The people a request can go to, read once per community when first asked
 * (the person sheet opens, the board's strip mounts): one batched request.
 */
export function useRequestAssignees(orgId: MaybeRefOrGetter<string | null | undefined>) {
  const people = useState<RequestAssignee[] | null>(`request-assignees-${toValue(orgId) ?? ""}`, () => null);
  const loading = ref(false);
  async function load(): Promise<RequestAssignee[]> {
    const id = toValue(orgId);
    if (!id) return [];
    if (people.value) return people.value;
    loading.value = true;
    try {
      const res = await $fetch<{ people: RequestAssignee[] }>("/api/org/inquiries/assignees", { query: { orgId: id } });
      people.value = res.people ?? [];
    } catch {
      toast.error("Couldn't load who can take requests");
      return [];
    } finally {
      loading.value = false;
    }
    return people.value ?? [];
  }
  return { people, loading, load };
}
