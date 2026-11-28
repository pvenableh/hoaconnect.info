<script setup lang="ts">
/**
 * A sheet that rises from the bottom edge.
 *
 * This is the app's create/edit surface, and one of the four navigation patterns
 * the workspace teaches: push/pop for drilling in, slide-over for inspecting a
 * row, segmented control for sibling views, and this for making or changing
 * something. Because the pattern is consistent, "a sheet came up" always means
 * "you are entering something, and dismissing loses it".
 *
 * Dismissal follows the entry path — you drag it back down the way it came —
 * which is what makes it feel attached to your finger rather than to a modal
 * system.
 *
 * MOTION NOTE: the drag is driven by inline style + a compositor transition, not
 * Vue's <Transition> classes and not a JS ticker. <Transition> swaps its enter
 * classes inside a requestAnimationFrame callback, which stalls in a background
 * tab and leaves the sheet parked half-open; every transition here therefore
 * also carries a setTimeout settle as a belt-and-braces fallback.
 */
import { FocusScope } from "reka-ui";
import { transition as motionTransition } from "#core/shared/motion";

const props = withDefaults(
  defineProps<{
    open: boolean;
    title?: string;
    description?: string;
    /** Lets the sheet grow to fit; capped so the page behind stays visible. */
    maxHeight?: string;
    /** Disables drag + backdrop dismissal for destructive/irreversible forms. */
    persistent?: boolean;
    /**
     * Stay a bottom sheet at every width. Only for surfaces that are genuinely
     * about reach (a quick action bar), not for forms.
     */
    alwaysSheet?: boolean;
    /**
     * Width of the centred-dialog presentation (≥ 640). The sheet is always full
     * width. sm 28rem · md 32rem · lg 42rem — the same steps as Earnest's
     * ResponsiveModal, so a converted create flow keeps its proportions.
     */
    size?: "sm" | "md" | "lg";
  }>(),
  { maxHeight: "88vh", persistent: false, alwaysSheet: false, size: "md" },
);

const emit = defineEmits<{ "update:open": [value: boolean]; close: [] }>();

const haptic = useHaptic();

const DIALOG_WIDTH = { sm: "28rem", md: "32rem", lg: "42rem" } as const;

// A bottom sheet is a THUMB-REACH affordance: it rises to where your hand
// already is on a phone. On a large pointer-driven screen that reasoning does
// not apply, and a full-width slab pinned to the bottom edge just looks like a
// phone UI someone stretched — so from regular width (640, the shared width
// class; plan §4: "centred form sheet") the same content presents as a
// centered dialog. Deciding it here rather than at the call site means a page
// asks for "a surface to create or edit something in" and gets the right one
// for the viewport, instead of every page branching on width itself.
const { isCompact } = useWidthClass();

/** Sheet at compact width, dialog from regular up. */
const asDialog = computed(() => !isCompact.value && !props.alwaysSheet);

const sheetEl = ref<HTMLElement | null>(null);

// Dragging is useSheetDrag; only the grabber binds its handlers. A throw
// carries through instead of snapping back to 0 and replaying a canned drop.
const {
  dragY,
  dragging,
  thrown: dragDismissed,
  reset: resetDrag,
  handlers: grabHandlers,
} = useSheetDrag({
  enabled: () => !props.persistent && !asDialog.value,
  height: () => sheetEl.value?.offsetHeight ?? 400,
  onDismiss: () => {
    haptic.tap();
    close();
  },
  onSnapBack: () => haptic.detentSnap(),
});

function close() {
  emit("update:open", false);
  emit("close");
}

function onBackdrop() {
  if (!props.persistent) close();
}

function onKeydown(e: KeyboardEvent) {
  if (e.key === "Escape" && props.open && !props.persistent) close();
}

// ── Leaving ────────────────────────────────────────────────────────────────
// `open` going false cannot unmount the sheet immediately or it vanishes with no
// exit at all. `rendered` keeps it in the DOM until its leave animation has
// played. A setTimeout — not an animationend listener — does the unmounting,
// because animationend never fires in a background tab and the sheet would be
// stranded in the DOM, holding the backdrop over the page.
const LEAVE_MS = 220;
const rendered = ref(props.open);
const leaving = ref(false);
let leaveTimer: ReturnType<typeof setTimeout> | null = null;

watch(
  () => props.open,
  (open) => {
    if (leaveTimer) clearTimeout(leaveTimer);
    if (open) {
      leaving.value = false;
      // Reset the offset, or a sheet dismissed by a throw reopens already
      // pushed off-screen.
      resetDrag();
      rendered.value = true;
      return;
    }
    if (!rendered.value) return;
    leaving.value = true;
    leaveTimer = setTimeout(() => {
      rendered.value = false;
      leaving.value = false;
      resetDrag();
    }, LEAVE_MS);
  },
);

onUnmounted(() => {
  if (leaveTimer) clearTimeout(leaveTimer);
});

onMounted(() => document.addEventListener("keydown", onKeydown));
onUnmounted(() => document.removeEventListener("keydown", onKeydown));

const sheetStyle = computed(() => ({
  transform: dragY.value ? `translate3d(0, ${dragY.value}px, 0)` : "",
  // From the motion module rather than a literal, so prefers-reduced-motion
  // turns the spring-back off here too (it returns "none").
  transition: dragging.value ? "none" : motionTransition("transform", 400, "spring"),
  maxHeight: asDialog.value ? "min(85vh, 44rem)" : props.maxHeight,
  maxWidth: asDialog.value ? DIALOG_WIDTH[props.size] : undefined,
}));

/** Backdrop fades out as the sheet is dragged away. */
const backdropStyle = computed(() => ({
  opacity: dragging.value ? Math.max(0, 1 - dragY.value / 300) : undefined,
}));
</script>

<template>
  <Teleport to="body">
    <div
      v-if="rendered"
      class="sheet"
      :class="{
        'sheet--dialog': asDialog,
        'sheet--leaving': leaving,
        'sheet--dragged-out': dragDismissed,
      }"
      role="dialog"
      aria-modal="true"
      :aria-label="title"
    >
      <div
        class="sheet__backdrop dialog-overlay-glass"
        :style="backdropStyle"
        @click="onBackdrop"
      />

      <!-- Focus is trapped in the panel while it is up and handed back to
           whatever opened it when it goes — aria-modal promised both. -->
      <FocusScope as-child trapped loop>
      <div ref="sheetEl" class="sheet__panel glass-surface glass-surface--strong" :style="sheetStyle">
        <!-- Grabber: the only drag handle, and the visual promise that this
             thing can be pulled down. Meaningless with a pointer, so the dialog
             presentation gets a close button instead. -->
        <div
          v-if="!persistent && !asDialog"
          class="sheet__grabber-hit"
          @pointerdown="grabHandlers.onPointerDown"
          @pointermove="grabHandlers.onPointerMove"
          @pointerup="grabHandlers.onPointerUp"
          @pointercancel="grabHandlers.onPointerCancel"
        >
          <span class="sheet__grabber" :class="{ 'sheet__grabber--active': dragging }" />
        </div>

        <button
          v-if="!persistent && asDialog"
          type="button"
          class="sheet__close"
          aria-label="Close"
          @click="close"
        >
          <Icon name="lucide:x" class="size-4" />
        </button>

        <header v-if="title || $slots.header" class="sheet__header">
          <slot name="header">
            <h2 class="type-section">{{ title }}</h2>
            <p v-if="description" class="type-meta">{{ description }}</p>
          </slot>
        </header>

        <div class="sheet__body">
          <slot />
        </div>

        <footer v-if="$slots.footer" class="sheet__footer">
          <slot name="footer" />
        </footer>
      </div>
      </FocusScope>
    </div>
  </Teleport>
</template>

<style scoped>
.sheet {
  position: fixed;
  inset: 0;
  z-index: 70;
  display: flex;
  flex-direction: column;
  justify-content: flex-end;
  /* The panel stays inside the safe area; the scrim (absolute, inset 0)
     still covers the padding, so it reaches every edge. */
  padding: var(--safe-top) var(--safe-right) 0 var(--safe-left);
}
.sheet__backdrop {
  position: absolute;
  inset: 0;
  animation: sheet-fade 240ms ease both;
}
.sheet__panel {
  position: relative;
  width: 100%;
  max-width: 640px;
  margin: 0 auto;
  display: flex;
  flex-direction: column;
  /* Rounded at the top only — the sheet is attached to the bottom edge. */
  border-radius: 1rem 1rem 0 0;
  animation: sheet-rise 400ms var(--spring-out) both;
  padding-bottom: var(--safe-bottom);
  overflow: hidden;
}

.sheet__grabber-hit {
  padding: 0.625rem 0 0.375rem;
  display: flex;
  justify-content: center;
  cursor: grab;
  /* The browser must not claim the vertical gesture for scrolling. */
  touch-action: none;
}
.sheet__grabber-hit:active {
  cursor: grabbing;
}
.sheet__grabber {
  width: 40px;
  height: 5px;
  border-radius: 999px;
  background: color-mix(in srgb, var(--theme-text-muted) 50%, transparent);
  transition: background var(--motion-fast, 160ms) ease;
}
.sheet__grabber--active {
  background: hsl(var(--app-accent-h) var(--app-accent-s) var(--app-accent-l));
}

.sheet__header {
  padding: 0.25rem 1.25rem 0.75rem;
}
.sheet__body {
  padding: 0 1.25rem 1.25rem;
  overflow-y: auto;
  overscroll-behavior: contain;
}
.sheet__footer {
  display: flex;
  gap: 0.5rem;
  justify-content: flex-end;
  padding: 0.875rem 1.25rem;
  border-top: 1px solid var(--theme-border-light);
}

/* ---- Dialog presentation (regular and wide) ------------------------------ */
.sheet--dialog {
  justify-content: center;
  align-items: center;
  padding: calc(1.5rem + var(--safe-top)) calc(1.5rem + var(--safe-right)) calc(1.5rem + var(--safe-bottom))
    calc(1.5rem + var(--safe-left));
}
.sheet--dialog .sheet__panel {
  /* Off the bottom edge, so the frame clears the inset and the panel does not. */
  padding-bottom: 0;
  max-width: 32rem;
  /* Concentric all the way round, since it is no longer attached to an edge. */
  border-radius: 1rem;
  /* Scale-and-fade from the center reads as "this belongs to the page you are
     on", where a rise from the bottom edge would imply a direction it did not
     come from. */
  animation: dialog-pop 240ms var(--spring-out) both;
}
.sheet--dialog .sheet__header {
  padding-top: 1.25rem;
  padding-inline-end: 3rem;
}
.sheet__close {
  position: absolute;
  top: 0.875rem;
  right: 0.875rem;
  z-index: 1;
  display: grid;
  place-items: center;
  width: 1.75rem;
  height: 1.75rem;
  border-radius: 999px;
  color: var(--theme-text-muted);
  transition: background var(--motion-fast, 160ms) ease, color var(--motion-fast, 160ms) ease;
}
.sheet__close:hover {
  background: color-mix(in srgb, var(--theme-bg-secondary) 80%, transparent);
  color: var(--theme-text-primary);
}

@keyframes dialog-pop {
  from { opacity: 0; transform: translate3d(0, 8px, 0) scale(0.97); }
  to   { opacity: 1; transform: none; }
}

/* ---- Leaving ------------------------------------------------------------
   Dismissal reverses the way the thing arrived: a sheet drops back to the edge
   it rose from, a dialog shrinks back toward the page. Leaves are quicker than
   enters — you have already decided to go, and waiting on an exit is the part
   that feels sluggish. */
/* Each exit gets its OWN keyframes rather than replaying the entrance with
   `reverse`. Re-declaring the same animation-name on an element whose animation
   has already finished does not restart it — the browser just updates the
   existing, completed animation — so the panel snapped straight to its end state
   and appeared to vanish with no transition at all. */
.sheet--leaving .sheet__backdrop {
  animation: sheet-fade-out 180ms ease both;
}
.sheet--leaving .sheet__panel {
  animation: sheet-drop 220ms var(--ease-exit) both;
}
.sheet--dialog.sheet--leaving .sheet__panel {
  animation: dialog-pop-out 180ms ease-in both;
}

@keyframes sheet-fade-out {
  from { opacity: 1; }
  to   { opacity: 0; }
}
@keyframes dialog-pop-out {
  from { opacity: 1; transform: none; }
  to   { opacity: 0; transform: translate3d(0, 6px, 0) scale(0.97); }
}
/* Thrown out by hand: the inline transform is already carrying it off-screen on
   the spring, so a keyframe here would fight it and snap. */
.sheet--dragged-out .sheet__panel {
  animation: none;
}

@keyframes sheet-drop {
  from { transform: none; }
  to   { transform: translate3d(0, 100%, 0); }
}

@keyframes sheet-rise {
  from { transform: translate3d(0, 100%, 0); }
  to   { transform: none; }
}
@keyframes sheet-fade {
  from { opacity: 0; }
  to   { opacity: 1; }
}

/* Reduced motion: the sheet fades in place instead of rising or popping, on the
   shared --motion-fade (150ms, which does not collapse under reduced motion). */
@media (prefers-reduced-motion: reduce) {
  .sheet__panel,
  .sheet--dialog .sheet__panel {
    animation: sheet-fade var(--motion-fade, 150ms) ease both;
  }
  .sheet--leaving .sheet__panel,
  .sheet--dialog.sheet--leaving .sheet__panel {
    animation: sheet-fade-out var(--motion-fade, 150ms) ease both;
  }
}
</style>
