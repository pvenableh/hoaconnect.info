/**
 * useEmailDraft — the composer's draft saves itself (ported from Earnest's
 * BlockBuilder autosave).
 *
 *   const draft = useEmailDraft({ emailId, payload, save, enabled, askToLeave });
 *   <div @keydown.capture="draft.touch" @pointerdown.capture="draft.touch" …>
 *   onBeforeRouteLeave(draft.confirmLeave);
 *   draft.hold(async () => { …send, schedule, save and go… ; draft.finish(); });
 *
 * What a save would write (`payload`, as JSON) is compared with what the last
 * save wrote, so an edit made while a save is on its way is still an edit when
 * it lands. Saves never overlap: one is in flight at a time, and Send,
 * Schedule, the test send and Save Draft run inside `hold`, which waits for it
 * and starts no other until they are done.
 *
 * Until the first `touch` nothing is an edit: opening an email fills the form
 * and the editor may tidy the HTML, and neither should write the draft.
 *
 * Leaving: a route change waits for the save and asks only if it failed. A
 * closing tab can't wait, so the save is sent with `keepalive`; when that can't
 * carry the last edits (too large, or an older save is still in flight) the
 * browser's own "Leave site?" is shown.
 */
import { computed, nextTick, onBeforeUnmount, onMounted, ref, watch, type Ref } from "vue";
import { useUnsavedWork } from "./useUnsavedWork";

export const AUTOSAVE_DELAY_MS = 1500;
/** Browsers cap the bodies of keepalive requests at 64 KB; this leaves room for the ids around the draft. */
export const KEEPALIVE_MAX_BYTES = 60_000;

export type DraftSaveState = "idle" | "edited" | "saving" | "saved" | "failed";

export interface EmailDraftOptions<P extends object> {
  /** The stored draft's id, once there is one. `save` sets it. */
  emailId: Ref<string | undefined>;
  /** Everything a save writes. */
  payload: () => P;
  /** Write it. Resolve `false` when nothing was written because the form was reloaded instead. */
  save: (payload: P, opts: { keepalive: boolean }) => Promise<boolean>;
  /** A draft, open in an editor that can change it. */
  enabled: () => boolean;
  /** Is there anything in it yet? Asked only while it has never been stored. */
  hasContent: () => boolean;
  /** The last edits couldn't be saved: leave without them? */
  askToLeave: () => Promise<boolean>;
}

export function useEmailDraft<P extends object>(o: EmailDraftOptions<P>) {
  const snapshotNow = () => JSON.stringify(o.payload());
  const snapshot = computed(snapshotNow);

  const touched = ref(false);
  const baseline = ref(snapshotNow());
  const saving = ref(false);
  const failure = ref<unknown>(null);
  const hasSaved = ref(false);

  let timer: ReturnType<typeof setTimeout> | null = null;
  let inFlight: Promise<void> | null = null;
  let inFlightSave: { snapshot: string; keepalive: boolean } | null = null;
  let holds = 0;
  let stopped = false;
  let leaving = false;
  let unmounted = false;
  let reloads = 0;

  // Functions as well as a computed: a save can outlive the component, whose computeds stop with it.
  const isDirty = () => touched.value && snapshotNow() !== baseline.value && (!!o.emailId.value || o.hasContent());
  const dirty = computed(() => touched.value && snapshot.value !== baseline.value && (!!o.emailId.value || o.hasContent()));
  const canSave = () => !stopped && !holds && o.enabled();

  const state = computed<DraftSaveState>(() => {
    if (saving.value) return "saving";
    if (failure.value) return "failed";
    if (dirty.value) return "edited";
    return hasSaved.value ? "saved" : "idle";
  });

  function clearTimer() {
    if (timer) clearTimeout(timer);
    timer = null;
  }

  function schedule() {
    clearTimer();
    timer = setTimeout(() => {
      timer = null;
      if (canSave() && isDirty()) void start();
    }, AUTOSAVE_DELAY_MS);
  }

  /** The form now shows what is stored (or a fresh start): nothing on it is an edit. */
  function rebase() {
    clearTimer();
    touched.value = false;
    baseline.value = snapshotNow();
    failure.value = null;
  }

  async function write() {
    const before = snapshotNow();
    const keepalive = new TextEncoder().encode(before).length <= KEEPALIVE_MAX_BYTES;
    inFlightSave = { snapshot: before, keepalive };
    saving.value = true;
    try {
      // Parsed back from the snapshot: exactly what was compared, whatever is typed meanwhile.
      if (await o.save(JSON.parse(before) as P, { keepalive })) {
        baseline.value = before;
        failure.value = null;
        hasSaved.value = true;
      } else {
        reloads++;
        await nextTick();
        rebase();
      }
    } catch (e) {
      failure.value = e ?? new Error("Save failed");
    } finally {
      saving.value = false;
      inFlightSave = null;
    }
  }

  /** Save now, or join the save already on its way. */
  function start(): Promise<void> {
    clearTimer();
    inFlight ??= write().finally(() => {
      inFlight = null;
      if (failure.value || !canSave() || !isDirty()) return;
      if (unmounted) void start();
      else schedule();
    });
    return inFlight;
  }

  /** Everything typed so far is saved when this resolves, or `failure` says why not. */
  async function flush() {
    clearTimer();
    if (inFlight) await inFlight;
    // Typing can go on during a save; a few rounds, not forever.
    for (let i = 0; i < 3 && canSave() && isDirty(); i++) {
      await start();
      if (failure.value) return;
    }
  }

  /**
   * Run a save, send or schedule of the page's own with no autosave before it
   * lands or beside it. If the save it waited for ended with someone else's
   * version loaded, the work is dropped: nobody pressed Send on that one.
   */
  async function hold<T>(work: () => Promise<T>): Promise<T | undefined> {
    holds++;
    clearTimer();
    const before = reloads;
    try {
      if (inFlight) await inFlight;
      if (reloads !== before) return undefined;
      return await work();
    } finally {
      holds--;
      if (canSave() && isDirty()) schedule();
    }
  }

  /** The email was sent, scheduled or saved for good: nothing is unsaved and nothing saves again. */
  function finish() {
    stopped = true;
    rebase();
  }

  /** It is no longer a draft (sent or scheduled elsewhere). The edits stay unsaved, and leaving asks. */
  function stop() {
    stopped = true;
    clearTimer();
  }

  function touch() {
    touched.value = true;
  }

  /** For `onBeforeRouteLeave`. */
  async function confirmLeave(): Promise<boolean> {
    if (leaving || holds) return true;
    await flush();
    // Only a failed save is asked about: a scheduled email's edits never save themselves.
    if (!failure.value || !isDirty()) return true;
    leaving = await o.askToLeave();
    return leaving;
  }

  watch(snapshot, () => {
    if (!touched.value) baseline.value = snapshot.value;
    else if (dirty.value && canSave()) schedule();
  });

  // A silent app update must not reload the page under an edit it can still save.
  useUnsavedWork().guardUnsaved(computed(() => saving.value || (dirty.value && (!!failure.value || o.enabled()))));

  const onKeydown = (e: KeyboardEvent) => {
    if (!(e.metaKey || e.ctrlKey) || e.altKey || e.shiftKey || e.key.toLowerCase() !== "s" || !o.enabled()) return;
    e.preventDefault();
    void flush();
  };

  const onBeforeUnload = (e: BeforeUnloadEvent) => {
    if (holds) return;
    if (failure.value && isDirty()) {
      if (canSave()) void start();
      return e.preventDefault();
    }
    if (inFlightSave) {
      if (!inFlightSave.keepalive || snapshotNow() !== inFlightSave.snapshot) e.preventDefault();
      return;
    }
    if (!canSave() || !isDirty()) return;
    void start();
    if (!(inFlightSave as { keepalive: boolean } | null)?.keepalive) e.preventDefault();
  };

  // iPad Safari closes a tab without `beforeunload`; hiding it is the last word there.
  const onVisibility = () => {
    if (document.visibilityState === "hidden" && !failure.value && canSave() && isDirty()) void start();
  };

  onMounted(() => {
    window.addEventListener("keydown", onKeydown);
    window.addEventListener("beforeunload", onBeforeUnload);
    document.addEventListener("visibilitychange", onVisibility);
  });
  onBeforeUnmount(() => {
    window.removeEventListener("keydown", onKeydown);
    window.removeEventListener("beforeunload", onBeforeUnload);
    document.removeEventListener("visibilitychange", onVisibility);
    clearTimer();
    unmounted = true;
    // Not awaited: the save outlives the page, which is the point.
    if (!leaving && canSave() && isDirty() && !inFlight) void start();
  });

  return { state, dirty, failure, touch, rebase, flush, hold, finish, stop, confirmLeave };
}
