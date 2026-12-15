/**
 * useProfileChangeDecide — Approve and Decline on residents' profile changes
 * (`admin/approvals`, docs/plan-ux-rollout.md W6.2, §2.3).
 *
 * Approve is an instant verb, shaped as useTaskQuickDone: the row leaves at
 * once, the POST waits out the 6 s Undo window (`createDeferredQueue`), so
 * Undo makes no call; what is waiting is written when the page hides or the
 * list unmounts. Decline always comes from a sheet with the reason, and is
 * written at once. `approveMany` is the selection's verb: the bar's confirm
 * names the count first, then each is written in turn.
 *
 * None of these is money: profile changes are names, contact details,
 * addresses, vehicles, pets and reported leases.
 */
import { toast } from "vue-sonner";
import { createDeferredQueue } from "#core/shared/undo/deferred-commit";
import { showUndoToast } from "#core/app/utils/undo-toast";
import { changeLine, memberName, type ChangeRequestRow } from "#core/shared/units/profile-change-summary";
import { failureReason } from "#core/shared/failure-reason";

type DecideResult = { success: boolean; status: string; lease?: { tenant: string; tenantName: string; unitNumber: string | null } };

/** What an approved lease did, in words, or null. */
export function leaseToast(res: DecideResult | null | undefined): { title: string; description: string } | null {
  const lease = res?.lease;
  if (!lease) return null;
  const unit = lease.unitNumber ? `Unit ${lease.unitNumber}` : "the unit";
  return {
    title: `Lease recorded on ${unit}`,
    description:
      lease.tenant === "invited"
        ? `${lease.tenantName} was sent an invitation as its tenant.`
        : lease.tenant === "already_invited"
          ? `${lease.tenantName} already has an invitation; they become its tenant when they join.`
          : `${lease.tenantName} is its tenant.`,
  };
}

export function useProfileChangeDecide(opts: { orgId: MaybeRefOrGetter<string | null | undefined>; onCommitted?: () => unknown }) {
  /** Approved inside the Undo window: out of the list meanwhile. */
  const held = ref(new Set<string>());
  /** Written (or being written) here: out of the list until the refresh lands. */
  const gone = ref(new Set<string>());
  let leaving = false;
  const queue = createDeferredQueue({ onError: (k) => console.warn("[approvals] deferred write failed", k) });

  const drop = (set: typeof held, id: string) => {
    const next = new Set(set.value);
    next.delete(id);
    set.value = next;
  };
  const add = (set: typeof held, id: string) => (set.value = new Set(set.value).add(id));

  const post = (id: string, decision: "approve" | "reject", note?: string) =>
    $fetch<DecideResult>(`/api/org/change-requests/${id}/decide`, {
      method: "POST",
      body: { orgId: toValue(opts.orgId), decision, note },
      ...(leaving ? { keepalive: true } : {}),
    });

  /** The rows as the reviewer sees them: approved-and-waiting and decided ones left out. */
  function view<T extends ChangeRequestRow>(rows: readonly T[]): T[] {
    if (!held.value.size && !gone.value.size) return [...rows];
    return rows.filter((r) => !held.value.has(r.id) && !gone.value.has(r.id));
  }

  function approve(r: ChangeRequestRow) {
    if (held.value.has(r.id) || gone.value.has(r.id)) return;
    add(held, r.id);
    const handle = queue.defer(`approve:${r.id}`, async () => {
      add(gone, r.id);
      drop(held, r.id);
      try {
        const res = await post(r.id, "approve");
        const lease = leaseToast(res);
        if (lease) toast.success(lease.title, { description: lease.description });
        await opts.onCommitted?.();
      } catch (e: any) {
        drop(gone, r.id);
        toast.error(failureReason(e, "Couldn't approve"));
      }
    });
    // Inside the window nothing was written: the row comes back as it was.
    showUndoToast(`Approved: ${memberName(r)}`, { handle, description: changeLine(r), onUndone: () => drop(held, r.id), tooLate: "The change was already approved." });
  }

  async function decline(r: ChangeRequestRow, note?: string): Promise<boolean> {
    add(gone, r.id);
    try {
      await post(r.id, "reject", note?.trim() || undefined);
      toast.success(`Declined: ${memberName(r)}`);
      await opts.onCommitted?.();
      return true;
    } catch (e: any) {
      drop(gone, r.id);
      toast.error(failureReason(e, "Couldn't decline"));
      return false;
    }
  }

  /** Approve several at once (the selection bar's verb, after its confirm). */
  async function approveMany(rows: readonly ChangeRequestRow[]): Promise<number> {
    let done = 0;
    for (const r of rows) {
      if (held.value.has(r.id) || gone.value.has(r.id)) continue;
      add(gone, r.id);
      try {
        const res = await post(r.id, "approve");
        const lease = leaseToast(res);
        if (lease) toast.success(lease.title, { description: lease.description });
        done++;
      } catch (e: any) {
        drop(gone, r.id);
        toast.error(`${memberName(r)}: ${failureReason(e, "couldn't approve")}`);
      }
    }
    if (done) toast.success(done === 1 ? "Approved 1 change" : `Approved ${done} changes`);
    await opts.onCommitted?.();
    return done;
  }

  /** After a refresh: forget what the server no longer lists. */
  function settle(ids: readonly string[]) {
    const live = new Set(ids);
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

  return { view, approve, decline, approveMany, settle, flush, held, pending: queue.pending };
}
