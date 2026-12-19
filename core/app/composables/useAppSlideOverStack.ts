/**
 * URL-bound slide-over stack (ported from Earnest, 2026-06).
 *
 * Pages open entity detail panels by type key. Opening pushes the entity
 * onto a global stack serialised on the URL as `?slide=type:id` (or
 * `?slide=type:id/type:id` two-deep). Browser back / swipe-back closes the
 * top panel — the iOS push-and-pop feel.
 *
 * Stack rules:
 *   - Max depth 2. Pushing onto a full stack replaces the top, not the
 *     bottom (the underlying page context stays).
 *   - Same-type push replaces the top entry, so reopening the same panel
 *     with a new id doesn't grow the stack.
 *
 * History semantics:
 *   - `push()` does a `router.push` and tags the new history entry via
 *     `history.state.__slide_pushed`. `pop()` reads that marker: if set →
 *     `router.back()` (iOS back). If the user pasted a slide URL directly
 *     (no marker), `pop()` strips the param in-place with `router.replace()`
 *     so we don't dump them off the page.
 *   - The marker counts the slide entries above the page (1 or 2), so a
 *     docked inspector reset from two deep to one still closes in one step.
 *
 * Inspector (plan-apple-platform-direction session 8, Earnest E§6g): from
 * 1280px the stack docks beside the list. A row of the same type then
 * re-points it with `router.replace` (selection, not navigation), so Close
 * closes it rather than stepping back through every row looked at.
 *
 * Render side: `<AppSlideOverStack>` (mounted ONCE from layouts/auth.vue)
 * reads the stack, resolves each entry in `components/panels/registry.ts`,
 * and renders with iOS push/pop visuals. Pages never render panel markup —
 * they call `useAppSlideOver(type).open(id)` from row-click handlers.
 */

import type { FlipFromPayload } from "./useFlipFromRow";

export type SlidePanel = {
  type: string;
  id: string;
  mode?: string;
};

export type SlideOpenOptions = {
  mode?: string;
  /**
   * Pull-from-anywhere FLIP source. When set, the stack mounts the panel at
   * its open pose (skipping the slide-from-right entrance) and the shell
   * FLIPs a ghost clone of this rect into its `#hero` slot. One-shot —
   * consumed on first mount so URL replays don't re-FLIP.
   */
  flipFrom?: FlipFromPayload;
};

const STACK_KEY = "app-slide-over-stack";
const FLIP_KEY = "app-slide-over-flips";
const TRAP_SUSPEND_KEY = "app-slide-over-trap-suspend";
const DOCKED_KEY = "app-slide-over-docked";
const FULLSCREEN_KEY = "app-slide-over-fullscreen";
const HISTORY_MARKER = "__slide_pushed";
const MAX_DEPTH = 2;

/**
 * Inspector width. The stack sizes its panels to it and the layout pads the
 * page by it plus a 24px gap; one string so the two cannot drift.
 * 1280 → 448px, 1440 → 490px, 1920+ → 640px.
 */
export const INSPECTOR_WIDTH = "min(40rem, max(28rem, 34vw))";
/** Gap between the padded page and the docked column. */
export const INSPECTOR_GAP = "24px";

function useGlobalStack() {
  return useState<SlidePanel[]>(STACK_KEY, () => []);
}

/**
 * True while the stack is open AND docked as an inspector (≥1280px, no
 * fullscreen panel). Written by `AppSlideOverStack` only; read by `push()`
 * (re-point in place) and `pop()` (close in one step).
 */
export function useSlideOverDocked() {
  return useState<boolean>(DOCKED_KEY, () => false);
}

/**
 * True while the Assistant is docked in the right-hand column and showing
 * (ai/AiAssistantPanel.vue). It shares the inspector's column, width and
 * `--inspector-pad`, so `AppSlideOverStack`, which writes that variable, pads
 * the page for either. Written by the panel only.
 */
export function useAssistantColumn() {
  return useState<boolean>("assistant-column", () => false);
}

/**
 * Fullscreen panels by shell instance. `AppSlideOverShell` registers itself
 * while `fullscreen` is set; the stack will not dock while any is present,
 * since a surface that owns its whole chrome cannot live in a 28rem column.
 */
export function useSlideOverFullscreenPanels() {
  return useState<Record<number, true>>(FULLSCREEN_KEY, () => ({}));
}

/**
 * How many slide entries this history entry sits above the page: 1 or 2, 0
 * when the entry was not pushed here (the slide URL was pasted or reloaded).
 * The marker was `true` before session 8, read as 1.
 */
// Gated on `history` alone: the server has none, and vitest has no
// `import.meta.client`, so the counting stays under test.
function slideEntriesAbovePage(): number {
  if (typeof history === "undefined") return 0;
  const v = (history.state as Record<string, unknown> | null)?.[HISTORY_MARKER];
  if (typeof v === "number") return v;
  return v ? 1 : 0;
}

/** Re-stamp the marker after a router navigation, which swaps `history.state`. */
function stampSlideEntries(n: number) {
  if (n > 0 && typeof history !== "undefined") {
    history.replaceState({ ...history.state, [HISTORY_MARKER]: n }, "");
  }
}

/**
 * Trap-suspend counter — incremented while a modal/drawer renders ABOVE the
 * slide-over stack so AppSlideOverStack can flip its FocusScope out of
 * `trapped` mode. reka-ui's FocusScope catches focusin at the document
 * level, so a teleported modal child living at `body` is *outside* the
 * scope and focus gets bounced back the moment the user clicks an input.
 * Counter (not bool) because more than one modal can be open at a time.
 *
 * Call `suspend()` on the modal's mount and the returned release fn on its
 * unmount.
 */
export function useSlideOverFocusTrapSuspend() {
  const count = useState<number>(TRAP_SUSPEND_KEY, () => 0);
  function suspend() {
    count.value++;
    let released = false;
    return () => {
      if (released) return;
      released = true;
      count.value = Math.max(0, count.value - 1);
    };
  }
  return { count: readonly(count), suspend };
}

/**
 * In-memory store of FLIP payloads keyed by `${type}:${id}`. Not URL-bound:
 * a FLIP is ephemeral entry-animation state, not navigation state.
 */
export function useSlideOverFlips() {
  return useState<Record<string, FlipFromPayload>>(FLIP_KEY, () => ({}));
}

function flipKey(type: string, id: string): string {
  return `${type}:${id}`;
}

/**
 * Reconciles the global stack from the URL on every route change. Called
 * once by <AppSlideOverStack> — never from individual pages.
 */
export function useAppSlideOverStackUrlSync() {
  const stack = useGlobalStack();
  const route = useRoute();

  watch(
    () => route.query.slide,
    (slide) => {
      const next = typeof slide === "string" && slide ? parseStack(slide) : [];
      if (!stacksEqual(next, stack.value)) {
        stack.value = next;
      }
    },
    { immediate: true }
  );
}

/**
 * Generic stack accessor — readable state + push/pop. Use this from inside
 * a panel to open another panel type; use the per-type `useAppSlideOver`
 * for page-side row-click handlers.
 */
export function useAppSlideOverStack() {
  const stack = useGlobalStack();
  const route = useRoute();
  const router = useRouter();

  async function push(type: string, id: string, optsOrMode?: string | SlideOpenOptions) {
    const opts: SlideOpenOptions =
      typeof optsOrMode === "string" ? { mode: optsOrMode } : optsOrMode ?? {};
    const mode = opts.mode;
    const next: SlidePanel = { type, id: String(id), ...(mode ? { mode } : {}) };
    const existingTop = stack.value[stack.value.length - 1];
    const docked = useSlideOverDocked().value;

    let newStack: SlidePanel[];
    let swapInPlace = false;
    if (docked && stack.value.length >= MAX_DEPTH && stack.value[0]!.type === type) {
      // Inspector: the list is live beside the stack, so a row of the bottom
      // panel's type clicked while two deep is a new selection, not a deeper
      // push. Start the inspector over on it.
      newStack = [next];
      swapInPlace = true;
    } else if (existingTop?.type === type) {
      // Same type already on top — replace, don't deepen.
      newStack = [...stack.value.slice(0, -1), next];
      swapInPlace = docked;
    } else if (stack.value.length >= MAX_DEPTH) {
      // Stack is full — replace the top, keep the bottom (page context).
      newStack = [stack.value[0]!, next];
    } else {
      newStack = [...stack.value, next];
    }

    // Stash the FLIP payload BEFORE the URL change so the stack render sync
    // sees it the moment the new panel enters the rendered list.
    if (opts.flipFrom) {
      const flips = useSlideOverFlips();
      flips.value = { ...flips.value, [flipKey(type, String(id))]: opts.flipFrom };
    }

    const query = { ...route.query, slide: serializeStack(newStack) };
    const above = stack.value.length > 0 ? slideEntriesAbovePage() : 0;

    if (swapInPlace) {
      // Docked: picking another row re-points the inspector without a
      // history entry. Carry the marker's count over.
      await router.replace({ query });
      stampSlideEntries(above);
      return;
    }

    await router.push({ query });
    // Mark the new history entry so pop() knows it's safe to use back().
    stampSlideEntries(above + 1);
  }

  async function pop() {
    const above = slideEntriesAbovePage();
    // Docked, Close on the last panel closes the inspector. After a list
    // click reset it from two deep, the entry beneath still holds the old
    // bottom panel, so step back past every slide entry at once.
    if (above > 1 && stack.value.length <= 1 && useSlideOverDocked().value) {
      router.go(-above);
      return;
    }
    if (above > 0) {
      router.back();
      return;
    }
    // No marker — user landed on the slide URL directly. Strip the param
    // in-place so we don't bounce them off the page with back().
    const { slide: _slide, ...rest } = route.query;
    await router.replace({ query: rest });
  }

  return {
    stack: readonly(stack),
    depth: computed(() => stack.value.length),
    top: computed(() => stack.value[stack.value.length - 1] ?? null),
    push,
    pop,
  };
}

/**
 * Per-type slide-over binding: open state + active id + open/close for one
 * `type` key.
 */
export function useAppSlideOver(type: string) {
  const { stack, push, pop } = useAppSlideOverStack();

  const top = computed(() => stack.value[stack.value.length - 1] ?? null);

  const isOpen = computed<boolean>({
    get: () => top.value?.type === type,
    set: (v) => {
      if (!v) pop();
    },
  });

  const activeId = computed<string | null>(() =>
    top.value?.type === type ? top.value.id : null
  );

  return {
    isOpen,
    activeId,
    open: (id: string, optsOrMode?: string | SlideOpenOptions) => push(type, id, optsOrMode),
    close: () => pop(),
  };
}

function serializeStack(s: SlidePanel[]): string {
  return s
    .map((p) => {
      const base = `${p.type}:${encodeURIComponent(p.id)}`;
      return p.mode ? `${base}:${p.mode}` : base;
    })
    .join("/");
}

function parseStack(slide: string): SlidePanel[] {
  return slide
    .split("/")
    .slice(0, MAX_DEPTH)
    .map<SlidePanel | null>((segment) => {
      const parts = segment.split(":");
      if (parts.length < 2) return null;
      const type = parts[0];
      const rawId = parts[1];
      const mode = parts[2];
      if (!type || !rawId) return null;
      try {
        return {
          type,
          id: decodeURIComponent(rawId),
          ...(mode ? { mode } : {}),
        };
      } catch {
        return null;
      }
    })
    .filter((p): p is SlidePanel => p !== null);
}

function stacksEqual(a: SlidePanel[], b: SlidePanel[]): boolean {
  if (a.length !== b.length) return false;
  for (let i = 0; i < a.length; i++) {
    if (a[i]!.type !== b[i]!.type || a[i]!.id !== b[i]!.id) return false;
    if ((a[i]!.mode ?? null) !== (b[i]!.mode ?? null)) return false;
  }
  return true;
}
