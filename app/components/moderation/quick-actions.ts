/**
 * useModerationQuickActions — Hide and Keep on reported comments
 * (docs/plan-ux-rollout.md 2.3, 2.9 and W6.3): the row's swipe, its ⋯, the
 * desk's buttons and the preview sheet all ask for the same verb.
 *
 * Both are instant verbs, shaped as useTaskQuickDone: the report leaves the
 * open queue at once, the write waits out the 6 s Undo window
 * (`createDeferredQueue`), so Undo makes no call, and what is waiting is
 * written when the page hides or the list unmounts.
 *
 * - Hide: `actionHide` (the comment's `is_hidden`, then the report `actioned`).
 * - Keep: `dismiss` (the report `dismissed`, the comment stays up). Also the
 *   verb for "Mark handled" on a report whose comment is already hidden.
 */
import { getCurrentInstance, onBeforeUnmount, onMounted, ref } from "vue";
import { toast } from "vue-sonner";
import { createDeferredQueue } from "#core/shared/undo/deferred-commit";
import { showUndoToast } from "#core/app/utils/undo-toast";
import type { CommentReport } from "#core/app/composables/useModeration";
import { failureReason } from "#core/shared/failure-reason";

export type ModerationVerb = "hide" | "keep";

export function useModerationQuickActions(opts: {
  hide: (r: CommentReport) => Promise<unknown>;
  keep: (r: CommentReport) => Promise<unknown>;
  /** After a write lands (the list reloads). */
  onCommitted?: () => unknown;
}) {
  /** Inside the Undo window: what each report shows meanwhile. */
  const held = ref(new Map<string, ModerationVerb>());
  const queue = createDeferredQueue({ onError: (k) => console.warn("[moderation] deferred write failed", k) });

  const release = (id: string) => {
    const next = new Map(held.value);
    next.delete(id);
    held.value = next;
  };

  /** The reports as the admin sees them: held verbs applied, and gone from the open queue. */
  function view(reports: readonly CommentReport[], filter: "open" | "all"): CommentReport[] {
    if (!held.value.size) return [...reports];
    const out: CommentReport[] = [];
    for (const r of reports) {
      const verb = held.value.get(r.id);
      if (!verb) {
        out.push(r);
        continue;
      }
      if (filter === "open") continue;
      const comment = typeof r.comment === "object" && r.comment && verb === "hide" ? { ...r.comment, is_hidden: true } : r.comment;
      out.push({ ...r, status: verb === "hide" ? "actioned" : "dismissed", comment });
    }
    return out;
  }

  function act(r: CommentReport, verb: ModerationVerb, words: string) {
    if (held.value.has(r.id)) return;
    held.value = new Map(held.value).set(r.id, verb);
    const handle = queue.defer(`${verb}:${r.id}`, async () => {
      try {
        await (verb === "hide" ? opts.hide(r) : opts.keep(r));
        await opts.onCommitted?.();
      } catch (e: any) {
        toast.error(failureReason(e, "Couldn't save that. The report is back in the queue."));
      } finally {
        release(r.id);
      }
    });
    // Inside the window: nothing was written, the report comes back. Past it: the toast is gone, or says so.
    showUndoToast(words, { handle, onUndone: () => release(r.id), tooLate: verb === "hide" ? "The comment was already hidden." : "The report was already kept." });
  }

  const hide = (r: CommentReport) => act(r, "hide", "Comment hidden");
  const keep = (r: CommentReport, words = "Comment kept, report closed") => act(r, "keep", words);

  const flush = () => queue.flush();

  if (import.meta.client !== false && getCurrentInstance()) {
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

  return { view, hide, keep, flush, isHeld: (id: string) => held.value.has(id), pending: queue.pending };
}
