<script lang="ts">
// Open sheets, oldest first. Keys go to the last one only: every sheet listens
// on `document`, and same-target listeners run in registration order, so
// without this the sheet UNDER a nested one would answer Escape first.
const openSheets: symbol[] = [];

// The page recede (plan-home-hybrid (b), owner decision vii). One app root,
// so one owner at a time: the first sheet that recedes it. A nested sheet
// opened over it leaves the root alone; a sheet that opens while the owner is
// still leaving takes the root over mid-flight instead of waiting.
const recedeState: {
  owner: symbol | null;
  scroll: number;
  closing: ReturnType<typeof setTimeout> | null;
  shifted: HTMLElement[];
} = { owner: null, scroll: 0, closing: null, shifted: [] };
</script>

<script setup lang="ts">
/**
 * THE create / edit surface (plan §4, session 6; Earnest's E§6d).
 *
 * This is the app's create/edit surface, and one of the four navigation patterns
 * the workspace teaches: push/pop for drilling in, slide-over for inspecting a
 * row, segmented control for sibling views, and this for making or changing
 * something. "A sheet came up" always means "you are entering something".
 *
 * Two shapes, by width class, never by device:
 *   compact        A bottom sheet with two detents, medium (50dvh) and large
 *                  (88dvh, or the content's height if shorter). It opens at large.
 *                  Drag anywhere on the header — the grabber, the title, empty
 *                  space; not its buttons or fields — down from large to settle
 *                  at medium (when the content is taller than medium), down from
 *                  medium to dismiss, up from medium to return to large. A long
 *                  or fast pull from large dismisses outright.
 *   regular, wide  A centred form sheet: no grabber, no detents, a ✕.
 *
 * Both shapes:
 *   - Unsaved edits are tracked from `input` / `change` inside the sheet (not
 *     `type="search"`, not under `[data-sheet-no-dirty]`); `:dirty` overrides.
 *     Escape, a backdrop click, the ✕ and a dismissing drag ask "Discard
 *     changes?" through useConfirm() first. The consumer's own Cancel and Save
 *     set `open` directly and never ask. `:confirm-discard="false"` for sheets
 *     with no record behind them (a menu, a picker).
 *   - ⌘↩ / Ctrl+↩ submits the form the focused field belongs to, else the
 *     sheet's first form, unless every submit button of that form is disabled.
 *   - Only the topmost open sheet answers keys, and a key aimed at a layer
 *     teleported above it (a Select's listbox) is left to that layer. Escape
 *     stops at the sheet, so the slide-over under it stays.
 *   - A save running inside (useSaving, docs/spec-saving-state.md) holds the
 *     sheet open: no Escape, backdrop, ✕ or drag until it is answered. No prop
 *     is needed; `:persistent` is for a sheet that is never dismissed that way.
 *   - Focus is trapped and returns to the opener. With a fine pointer the first
 *     field takes focus; with touch the dialog does, so the keyboard does not
 *     rise over a sheet that is still moving.
 *
 * MOTION NOTE: the rise is a CSS keyframe and the drag an inline transform on a
 * compositor transition — no Vue <Transition>, no requestAnimationFrame, both of
 * which stall in a background tab. The enter keyframe fills `backwards` only,
 * so once it ends the inline transform (the drag) governs.
 */
import { FocusScope } from "reka-ui";
import {
  SHEET_LARGE_VH,
  SHEET_MEDIUM_SLACK,
  SHEET_MEDIUM_VH,
  prefersReducedMotion,
  sheetDetentRelease,
  sheetDragOffset,
  transition as motionTransition,
  type SheetDetent,
} from "#core/shared/motion";

const props = withDefaults(
  defineProps<{
    open: boolean;
    title?: string;
    description?: string;
    /** The large detent's height (vh or dvh). Lets the sheet grow to fit; capped so the page behind stays visible. */
    maxHeight?: string;
    /** Disables drag, Escape and backdrop dismissal for destructive/irreversible forms. */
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
    /** Unsaved edits. null (default) = tracked from input/change events inside the sheet. */
    dirty?: boolean | null;
    /** Ask before a gesture, Escape, the backdrop or the ✕ throws edits away. */
    confirmDiscard?: boolean;
    /** Draw the ✕ on the bottom sheet too (the dialog always has it): for a
     *  sheet with no Cancel of its own, so there is a control to leave by. */
    closeButton?: boolean;
    /** Compact-width resting heights. The sheet opens at the largest. */
    detents?: SheetDetent[];
    /**
     * Recede the page behind the bottom sheet (scale 0.94, rounded top), as
     * iOS does; it follows the sheet back as it is dragged down. On by default
     * app-wide; `false` opts out (a sheet over a canvas or editor that must
     * leave the page as it is). Never in the dialog presentation, under
     * reduced motion or `html.lite`, and never over a slide-over or dialog
     * (detected when it opens).
     */
    recede?: boolean;
  }>(),
  {
    maxHeight: `${SHEET_LARGE_VH * 100}dvh`,
    persistent: false,
    alwaysSheet: false,
    size: "md",
    dirty: null,
    confirmDiscard: true,
    closeButton: false,
    detents: () => ["medium", "large"],
    recede: true,
  },
);

const emit = defineEmits<{ "update:open": [value: boolean]; close: [] }>();

const haptic = useHaptic();
const { confirm } = useConfirm();
const { suspend: suspendSlideOverTrap } = useSlideOverFocusTrapSuspend();
let releaseTrap: (() => void) | null = null;

const DIALOG_WIDTH = { sm: "28rem", md: "32rem", lg: "42rem" } as const;

// A bottom sheet is a THUMB-REACH affordance: it rises to where your hand
// already is on a phone. From regular width (640, the shared width class; plan
// §4: "centred form sheet") the same content presents as a centred dialog.
// Deciding it here means a page asks for "a surface to create or edit something
// in" and gets the right one for the viewport.
const { isCompact, pointer, refresh: refreshWidthClass } = useWidthClass();

/** Sheet at compact width, dialog from regular up. */
const asDialog = computed(() => !isCompact.value && !props.alwaysSheet);

const sheetEl = ref<HTMLElement | null>(null);
const bodyEl = ref<HTMLElement | null>(null);

const uid = useId();
const titleId = `sheet-title-${uid}`;
const descId = `sheet-desc-${uid}`;
const sheetKey = Symbol("sheet");

// ── Edits and dismissal ─────────────────────────────────────────────────────

const edited = ref(false);
const isDirty = computed(() => (props.dirty === null ? edited.value : props.dirty));
let asking = false;

// `input` covers typing; `change` covers selects, checkboxes and pickers that
// only fire change. Search boxes are navigation, not edits.
function onEdit(e: Event) {
  const target = e.target as HTMLElement | null;
  if (!target) return;
  if (target instanceof HTMLInputElement && target.type === "search") return;
  if (target.closest("[data-sheet-no-dirty]")) return;
  edited.value = true;
}

function close() {
  emit("update:open", false);
  emit("close");
}

/** useSaving marks the sheet while a save inside it runs. */
const isSaving = () => !!sheetEl.value?.hasAttribute("data-saving-active");

/**
 * The sheet's OWN dismissals (Escape, backdrop, ✕, a dismissing drag) come
 * through here. The consumer's Cancel / Save set `open` directly and never ask
 * — Save closing after a successful write must not prompt.
 */
async function requestDismiss() {
  if (props.persistent || asking || isSaving()) return;
  if (props.confirmDiscard && isDirty.value) {
    asking = true;
    haptic.detentSnap();
    const ok = await confirm({
      title: "Discard changes?",
      body: "What you've entered here will be lost.",
      confirmLabel: "Discard",
      cancelLabel: "Keep editing",
      destructive: true,
    });
    asking = false;
    if (!ok || !props.open) return;
  }
  close();
}

function onBackdrop() {
  requestDismiss();
}

// Escape dismisses the SHEET — and only the sheet. The slide-over stack listens
// on `window`; this listener is on `document`, which the event reaches first,
// so stopping it here keeps one Escape from closing the sheet AND the panel it
// was opened from.
function onKeydown(e: KeyboardEvent) {
  if (!props.open || openSheets[openSheets.length - 1] !== sheetKey) return;
  // A key aimed outside the sheet belongs to a layer above it: a Select or
  // Popover teleports its menu to <body>, the discard confirm is its own
  // dialog. That layer handles its own Escape. (Nothing focused — <body> — is
  // still the sheet's.)
  const target = e.target as Node | null;
  if (target instanceof Element && target !== document.body && !sheetEl.value?.contains(target)) return;

  if (e.key === "Escape") {
    e.stopPropagation();
    e.preventDefault();
    requestDismiss();
    return;
  }

  if (e.key === "Enter" && (e.metaKey || e.ctrlKey)) {
    const root = sheetEl.value;
    if (!root) return;
    // The form the focused field belongs to (`.form` follows `form="…"` too),
    // else the sheet's first — so ⌘↩ in a small inner form does not send the
    // big one.
    const active = document.activeElement as HTMLInputElement | null;
    const owned = active && root.contains(active) ? active.form : null;
    const form = owned ?? root.querySelector("form");
    if (!form) return;
    e.preventDefault();
    e.stopPropagation();
    // `form.elements` includes footer buttons tied in with `form="…"`. If it
    // has submit buttons and every one is disabled, the form is not ready —
    // the same rule Enter follows.
    const submits = [...form.elements].filter(
      (el): el is HTMLButtonElement | HTMLInputElement =>
        (el instanceof HTMLButtonElement || el instanceof HTMLInputElement) && el.type === "submit",
    );
    const ready = submits.find((el) => !el.disabled);
    if (submits.length && !ready) return;
    form.requestSubmit(ready);
  }
}

// ── Focus ───────────────────────────────────────────────────────────────────

const FIELD =
  'input:not([type="hidden"]):not(:disabled), textarea:not(:disabled), select:not(:disabled), [contenteditable="true"]';

/**
 * The first field a person could tab to. A switch or checkbox renders a hidden
 * native input (tabindex -1) for forms; taking that one moved focus nowhere, so
 * focus stayed on the button that opened the sheet and Escape, which answers
 * only inside the sheet, did nothing (channel members, W2.5).
 */
function firstField(root: HTMLElement | null | undefined): HTMLElement | null {
  if (!root) return null;
  for (const el of root.querySelectorAll<HTMLElement>(FIELD)) {
    if (el.tabIndex >= 0 && el.getAttribute("aria-hidden") !== "true") return el;
  }
  return null;
}

function onMountAutoFocus(e: Event) {
  e.preventDefault();
  const field = pointer.value === "fine" ? firstField(bodyEl.value) : null;
  field?.focus({ preventScroll: true });
  // Whatever the field did, focus ends inside the sheet.
  if (!sheetEl.value?.contains(document.activeElement)) sheetEl.value?.focus({ preventScroll: true });
}

// ── Leaving ────────────────────────────────────────────────────────────────
// `open` going false cannot unmount the sheet immediately or it vanishes with no
// exit at all. `rendered` keeps it in the DOM until its leave animation has
// played. A setTimeout — not an animationend listener — does the unmounting,
// because animationend never fires in a background tab.
const LEAVE_MS = 220;
const rendered = ref(false);
const leaving = ref(false);
let leaveTimer: ReturnType<typeof setTimeout> | null = null;

function show() {
  if (leaveTimer) clearTimeout(leaveTimer);
  // The shape is decided now, so read the window now (useWidthClass `refresh`).
  refreshWidthClass();
  leaving.value = false;
  dismissedByDrag.value = false;
  resetDrag();
  detent.value = props.detents.includes("large") ? "large" : "medium";
  edited.value = false;
  if (!openSheets.includes(sheetKey)) openSheets.push(sheetKey);
  if (!releaseTrap) releaseTrap = suspendSlideOverTrap();
  rendered.value = true;
  startRecede();
}

function dropFromStack() {
  const i = openSheets.indexOf(sheetKey);
  if (i !== -1) openSheets.splice(i, 1);
}

function hide() {
  if (leaveTimer) clearTimeout(leaveTimer);
  dropFromStack();
  endRecede();
  if (!rendered.value) return;
  leaving.value = true;
  leaveTimer = setTimeout(() => {
    rendered.value = false;
    leaving.value = false;
    resetDrag();
    releaseTrap?.();
    releaseTrap = null;
  }, LEAVE_MS);
}

watch(
  () => props.open,
  (open) => (open ? show() : hide()),
);

onMounted(() => {
  document.addEventListener("keydown", onKeydown);
  if (props.open) show();
});
onBeforeUnmount(() => {
  document.removeEventListener("keydown", onKeydown);
  if (leaveTimer) clearTimeout(leaveTimer);
  if (pinTimer) clearTimeout(pinTimer);
  dropFromStack();
  endRecede(true);
  releaseTrap?.();
  releaseTrap = null;
});

// ── Header drag: detents and dismiss (compact only) ─────────────────────────
// The grabber and header are one target, except their interactive controls.
// dragY > 0 moves the sheet down 1:1; dragY < 0 from medium grows it toward
// large; from large an upward pull rubber-bands. On release the CSS spring
// carries it to the chosen pose.

const detent = ref<SheetDetent>("large");
const dragging = ref(false);
const dragY = ref(0);
const dismissedByDrag = ref(false);
/**
 * A max-height in px that overrides the detent's dvh while a snap runs. The
 * snap must start from the height the sheet SHOWS: a 596px form at large has
 * max-height 88dvh (743px at 844), and springing that down spends its first
 * stretch above 596, doing nothing, while the transform has already sprung back
 * — so the sheet jumped up, then sank (E§6d). Cleared once the spring lands.
 */
const pinnedHeight = ref<number | null>(null);
let pinTimer: ReturnType<typeof setTimeout> | null = null;
const SNAP_MS = 400;

const INTERACTIVE =
  'button, a, input, select, textarea, label, [role="button"], [contenteditable="true"]';

let startY = 0;
let lastY = 0;
let lastT = 0;
let velocity = 0;
let activePointer: number | null = null;
let canMedium = false;
let mediumPx = 0;
let largePx = 0;

/** The large detent as a fraction of the viewport, from `maxHeight`. */
const largeVh = computed(() => {
  const m = /^([\d.]+)d?vh$/.exec(props.maxHeight.trim());
  return m ? Number(m[1]) / 100 : SHEET_LARGE_VH;
});

const canDrag = computed(() => !props.persistent && !asDialog.value);

function resetDrag() {
  dragging.value = false;
  dragY.value = 0;
  activePointer = null;
}

function naturalHeight() {
  const el = sheetEl.value;
  const body = bodyEl.value;
  if (!el) return 0;
  return body ? el.offsetHeight - body.clientHeight + body.scrollHeight : el.offsetHeight;
}

function onPointerDown(e: PointerEvent) {
  if (!canDrag.value || asking || isSaving()) return;
  if (e.button !== 0 && e.pointerType === "mouse") return;
  if ((e.target as HTMLElement).closest(INTERACTIVE)) return;
  mediumPx = window.innerHeight * SHEET_MEDIUM_VH;
  largePx = window.innerHeight * largeVh.value;
  canMedium = props.detents.includes("medium") && naturalHeight() > mediumPx + SHEET_MEDIUM_SLACK;
  dragging.value = true;
  startY = lastY = e.clientY;
  lastT = e.timeStamp;
  velocity = 0;
  activePointer = e.pointerId;
  try {
    (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
  } catch {
    /* a pointer that already ended */
  }
}

function onPointerMove(e: PointerEvent) {
  if (!dragging.value || e.pointerId !== activePointer) return;
  const delta = e.clientY - startY;
  // Upward only from medium, and only as far as large; from large it rubber-bands.
  dragY.value =
    detent.value === "medium" ? Math.max(-(largePx - mediumPx), delta) : sheetDragOffset(delta);
  const dt = e.timeStamp - lastT;
  if (dt > 0) velocity = (e.clientY - lastY) / dt;
  lastY = e.clientY;
  lastT = e.timeStamp;
}

function onPointerUp(e: PointerEvent) {
  if (e.pointerId !== activePointer) return;
  activePointer = null;
  try {
    (e.currentTarget as HTMLElement).releasePointerCapture(e.pointerId);
  } catch {
    /* never captured */
  }
  const d = dragY.value;
  if (Math.abs(d) < 2) return resetDrag();

  const next = sheetDetentRelease({ from: detent.value, offset: d, velocity, canMedium });
  if (next === "dismiss") {
    // A save that began mid-drag.
    if (isSaving()) return resetDrag();
    if (props.confirmDiscard && isDirty.value) {
      // Spring back to rest under the confirm.
      resetDrag();
      requestDismiss();
      return;
    }
    // Carry on off-screen from where the finger left it.
    haptic.tap();
    dragging.value = false;
    dismissedByDrag.value = true;
    dragY.value = (sheetEl.value?.offsetHeight ?? 400) + 40;
    close();
    return;
  }
  if (next === detent.value) {
    haptic.detentSnap();
    return resetDrag();
  }
  haptic.detentSnap();
  snapTo(next);
}

/**
 * Change detent from the pose the finger left. Pin max-height to the shown
 * height with the transition still off, let that paint, then release the
 * transform and the height together toward the new detent's px height, so the
 * top edge moves one way.
 */
function snapTo(next: SheetDetent) {
  const el = sheetEl.value;
  if (!el) {
    detent.value = next;
    return resetDrag();
  }
  const natural = naturalHeight();
  if (pinTimer) clearTimeout(pinTimer);
  pinnedHeight.value = el.offsetHeight;
  setTimeout(() => {
    detent.value = next;
    pinnedHeight.value = next === "medium" ? mediumPx : Math.min(natural, largePx);
    resetDrag();
    pinTimer = setTimeout(() => {
      pinnedHeight.value = null;
      pinTimer = null;
    }, SNAP_MS + 50);
  }, 16);
}

// ── Poses ───────────────────────────────────────────────────────────────────

const sheetStyle = computed(() => {
  if (asDialog.value) {
    return { maxHeight: "min(85vh, 44rem)", maxWidth: DIALOG_WIDTH[props.size] };
  }
  const base = `${(detent.value === "medium" ? SHEET_MEDIUM_VH : largeVh.value) * 100}dvh`;
  const maxHeight =
    pinnedHeight.value !== null
      ? `${pinnedHeight.value}px`
      : dragY.value < 0 && detent.value === "medium"
        ? `calc(${base} + ${-dragY.value}px)`
        : base;
  const down = detent.value === "medium" ? Math.max(0, dragY.value) : dragY.value;
  // From the motion module rather than a literal, so prefers-reduced-motion
  // turns the spring off here too (it returns "none").
  const spring = motionTransition("transform", SNAP_MS, "spring");
  return {
    maxHeight,
    transform: down ? `translate3d(0, ${down}px, 0)` : "",
    transition:
      dragging.value || spring === "none"
        ? "none"
        : `${spring}, ${motionTransition("max-height", SNAP_MS, "spring")}`,
  };
});

// ── Page recede (compact bottom sheet only) ─────────────────────────────────
// iOS pushes the page back behind a sheet: it scales to 0.94 from its top
// centre, rounds its top corners and drops a little below the status bar; the
// scrim dims it (no blur — see `.dialog-overlay-glass--dim`). As the sheet is
// dragged down the page comes forward in proportion, so a dismissing pull
// hands the screen back continuously.
//
// WHAT RECEDES: `#__nuxt`, the Nuxt root. The sheet is teleported to <body>, a
// sibling of it, so the sheet never scales with the page (checked on open;
// if a sheet ever renders inside the root, it does not recede).
//
// WHY THE ROOT IS PINNED: a transform makes the root the containing block of
// every `position: fixed` descendant (the tab bar, the dock). With the window
// scrolled, those would jump to the top/bottom of the whole document. So for
// as long as it recedes, the root becomes a viewport-sized fixed box
// (overflow hidden) and its children are shifted up by the scroll offset with
// `top` (not a transform, which would capture the fixed bars again). The page
// looks the same, its fixed bars stay put, the window cannot scroll behind the
// sheet, and the scroll position is restored when the inline styles go.
//
// Off: dialog presentation, wide screens, `recede=false`, reduced motion and
// `html.lite` (one large layer scaling is what a low-end phone feels).
const RECEDE_SCALE = 0.94;
const RECEDE_RADIUS_PX = 12;
const RECEDE_DROP = "(var(--safe-top, 0px) + 10px)";
const RECEDE_CLOSE_MS = 200;
const ROOT_PROPS = [
  "position",
  "inset",
  "overflow",
  "transform",
  "transform-origin",
  "border-radius",
  "transition",
  "will-change",
] as const;

const receding = ref(false);

function recedeRoot(): HTMLElement | null {
  if (typeof document === "undefined") return null;
  return document.getElementById("__nuxt");
}

function recedeAllowed() {
  if (!props.recede || asDialog.value || !isCompact.value) return false;
  if (prefersReducedMotion()) return false;
  if (document.documentElement.classList.contains("lite")) return false;
  return !overlayOverPage();
}

// A sheet opened from a slide-over, a dialog or another full-screen layer
// (docs/plan-ux-rollout.md W0.5) leaves the page alone: those are teleported
// beside the root, so receding the root would shrink a page nobody can see
// while the surface the person is looking at stays put. Decided at open time
// from the DOM rather than per call site, because the same sheet (Record a
// payment, the responsibility forms, a request's sheets) opens from a page in
// one place and from a slide-over in another. Other bottom sheets do not
// count here: the nested rule (one owner) already covers them.
function overlayOverPage(): boolean {
  const root = recedeRoot();
  const modals = document.querySelectorAll<HTMLElement>('[role="dialog"], [role="alertdialog"], [aria-modal="true"]');
  for (const el of modals) {
    if (root?.contains(el) || el.classList.contains("sheet__panel")) continue;
    if (typeof el.checkVisibility === "function" && !el.checkVisibility()) continue;
    return true;
  }
  return false;
}

/** progress 0 = fully receded, 1 = back at rest. */
function applyRecede(root: HTMLElement, progress: number, transition: string) {
  const k = Math.round((1 - Math.min(1, Math.max(0, progress))) * 1000) / 1000;
  const scale = Math.round((1 - (1 - RECEDE_SCALE) * k) * 10000) / 10000;
  root.style.transition = transition;
  root.style.transform = `translate3d(0, calc(${k} * ${RECEDE_DROP}), 0) scale(${scale})`;
  root.style.borderRadius = `${RECEDE_RADIUS_PX * k}px ${RECEDE_RADIUS_PX * k}px 0 0`;
}

function recedeTransition(ms: number, easing: "spring" | "springOut") {
  return dragging.value
    ? "none"
    : `${motionTransition("transform", ms, easing)}, ${motionTransition("border-radius", ms, easing)}`;
}

function startRecede() {
  if (!recedeAllowed()) return;
  const root = recedeRoot();
  if (!root) return;
  if (recedeState.owner && !recedeState.closing) return; // a sheet under this one owns it
  if (recedeState.closing) {
    // The previous owner is still leaving: take the pinned root over as it is.
    clearTimeout(recedeState.closing);
    recedeState.closing = null;
  } else {
    // Pin first, at rest, with no transition; the page looks unchanged.
    recedeState.scroll = window.scrollY || 0;
    root.style.position = "fixed";
    root.style.inset = "0";
    root.style.overflow = "hidden";
    root.style.transformOrigin = "50% 0";
    root.style.willChange = "transform";
    recedeState.shifted = [...root.children].filter((c): c is HTMLElement => c instanceof HTMLElement);
    for (const child of recedeState.shifted) {
      child.style.position = "relative";
      child.style.top = `${-recedeState.scroll}px`;
    }
    applyRecede(root, 1, "none");
    void root.offsetHeight; // commit the rest pose so the recede transitions from it
  }
  recedeState.owner = sheetKey;
  receding.value = true;
  applyRecede(root, 0, recedeTransition(SNAP_MS, "spring"));
}

/** Drop every inline style the recede wrote and give the window its scroll back. */
function clearRecede() {
  const root = recedeRoot();
  if (recedeState.closing) clearTimeout(recedeState.closing);
  recedeState.closing = null;
  if (root) for (const prop of ROOT_PROPS) root.style.removeProperty(prop);
  for (const child of recedeState.shifted) {
    child.style.removeProperty("position");
    child.style.removeProperty("top");
  }
  recedeState.shifted = [];
  if (recedeState.scroll > 0) window.scrollTo(0, recedeState.scroll);
  recedeState.scroll = 0;
  recedeState.owner = null;
}

/** Bring the page forward, then clear once the transition has played. */
function endRecede(immediately = false) {
  if (!receding.value) return;
  receding.value = false;
  if (recedeState.owner !== sheetKey) return;
  const root = recedeRoot();
  if (immediately || !root) return clearRecede();
  applyRecede(root, 1, recedeTransition(RECEDE_CLOSE_MS, "springOut"));
  // A timeout, not transitionend: that never fires in a background tab.
  recedeState.closing = setTimeout(clearRecede, RECEDE_CLOSE_MS + 20);
}

// The sheet must not be inside what recedes. Teleport to <body> guarantees it;
// this is the check that keeps a future change from scaling the sheet itself.
watch(sheetEl, (el) => {
  const root = recedeRoot();
  if (el && receding.value && root?.contains(el)) endRecede(true);
});

// Follow the drag: the page comes forward as the sheet goes down.
watch([dragY, dragging, detent], () => {
  if (!receding.value || leaving.value || recedeState.owner !== sheetKey) return;
  const root = recedeRoot();
  if (!root) return;
  const down = Math.max(0, dragY.value);
  const height = sheetEl.value?.offsetHeight || window.innerHeight;
  applyRecede(root, down / height, recedeTransition(SNAP_MS, "spring"));
});

/** Backdrop fades out as the sheet is dragged away. */
const backdropStyle = computed(() => ({
  opacity: dragging.value && dragY.value > 0 ? Math.max(0, 1 - dragY.value / 300) : undefined,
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
        'sheet--dragged-out': dismissedByDrag,
      }"
    >
      <div
        class="sheet__backdrop dialog-overlay-glass"
        :class="{ 'dialog-overlay-glass--dim': receding }"
        :style="backdropStyle"
        @click="onBackdrop"
      />

      <!-- Focus is trapped in the panel while it is up and handed back to
           whatever opened it when it goes — aria-modal promised both. -->
      <FocusScope as-child trapped loop @mount-auto-focus="onMountAutoFocus">
      <div
        ref="sheetEl"
        class="sheet__panel lg lg--thick"
        :class="{ 'sheet__panel--dragging': dragging }"
        :style="sheetStyle"
        role="dialog"
        aria-modal="true"
        tabindex="-1"
        data-escape-home
        data-saving-scope
        :aria-labelledby="title ? titleId : undefined"
        :aria-describedby="description ? descId : undefined"
        :data-detent="asDialog ? 'dialog' : detent"
        @input.capture="onEdit"
        @change.capture="onEdit"
      >
        <!-- Drag zone: the grabber AND the header (compact). Its buttons and
             fields keep their clicks; the body below never captures, so
             scrolling a form or selecting text never moves the sheet. -->
        <div
          class="sheet__drag-zone"
          :class="{ 'sheet__drag-zone--live': canDrag }"
          @pointerdown="onPointerDown"
          @pointermove="onPointerMove"
          @pointerup="onPointerUp"
          @pointercancel="onPointerUp"
        >
          <div v-if="canDrag" class="sheet__grabber-row" aria-hidden="true">
            <span class="sheet__grabber" />
          </div>

          <header v-if="title || $slots.header" class="sheet__header">
            <!-- A custom header (the public site's own heading type) puts
                 `titleId` on its title and `descId` on its description, so the
                 panel stays labelled; `title` is still required for that. -->
            <slot name="header" :title-id="titleId" :desc-id="descId">
              <h2 :id="titleId" class="type-section">{{ title }}</h2>
              <p v-if="description" :id="descId" class="type-meta">{{ description }}</p>
            </slot>
          </header>
        </div>

        <button
          v-if="!persistent && (asDialog || closeButton)"
          type="button"
          class="sheet__close"
          :class="{ 'sheet__close--sheet': !asDialog }"
          aria-label="Close"
          @click="requestDismiss"
        >
          <Icon name="lucide:x" class="size-4" />
        </button>

        <div ref="bodyEl" class="sheet__body">
          <slot />
        </div>

        <footer v-if="$slots.footer" class="sheet__footer">
          <slot name="footer" />
        </footer>

        <!-- useSaving announces "Saving…" here: a screen reader may not hear a
             live region outside an aria-modal dialog. -->
        <p class="sr-only" role="status" data-saving-live />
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
  animation: sheet-fade 240ms ease backwards;
}
.sheet__panel {
  position: relative;
  width: 100%;
  max-width: 640px;
  margin: 0 auto;
  display: flex;
  flex-direction: column;
  /* Rounded at the top only — the sheet is attached to the bottom edge. */
  border-radius: 32px 32px 0 0;
  /* `backwards`, not `both`: a filled animation outranks the inline transform,
     so once the rise ends the drag must own `transform`. */
  animation: sheet-rise 400ms var(--spring-out) backwards;
  padding-bottom: var(--safe-bottom);
  overflow: hidden;
  outline: none;
}

/* The grabber and the header are one drag target (compact only). */
.sheet__drag-zone {
  flex: 0 0 auto;
}
.sheet__drag-zone--live {
  cursor: grab;
  /* The browser must not claim the vertical gesture for scrolling. */
  touch-action: none;
  user-select: none;
  -webkit-user-select: none;
}
.sheet__panel--dragging .sheet__drag-zone--live {
  cursor: grabbing;
}
.sheet__grabber-row {
  padding: 0.625rem 0 0.375rem;
  display: flex;
  justify-content: center;
}
.sheet__grabber {
  width: 40px;
  height: 5px;
  border-radius: var(--shape-pill);
  background: color-mix(in srgb, var(--theme-text-muted) 50%, transparent);
  transition: background var(--motion-fast, 160ms) ease;
}
.sheet__panel--dragging .sheet__grabber {
  background: hsl(var(--app-accent-h) var(--app-accent-s) var(--app-accent-l));
}

.sheet__header {
  padding: 0.25rem 1.25rem 0.75rem;
}
.sheet__body {
  flex: 1 1 auto;
  min-height: 0;
  padding: 0 1.25rem 1.25rem;
  overflow-y: auto;
  overscroll-behavior: contain;
}
.sheet__footer {
  flex: 0 0 auto;
  display: flex;
  gap: 0.5rem;
  justify-content: flex-end;
  padding: 0.875rem 1.25rem;
  /* Not --theme-border-light: on the dark glass pane it was about 1.1:1, so the
     footer had no visible rule. The thick pane's own separator step instead. */
  border-top: 1px solid color-mix(in srgb, var(--theme-text-primary) 14%, transparent);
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
  border-radius: 32px;
  /* Liquid Glass v2 (P7): every dialog rises 40px and grows from 0.9 on the
     spring, the same as the Reka dialogs (earnest-ui.css, "P7: dialogs rise"). */
  animation: dialog-pop var(--spring-lift-ms, 540ms) var(--spring-lift, var(--spring-out)) backwards;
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
.sheet__close--sheet {
  top: 1rem;
  right: 0.5rem;
  width: 44px;
  height: 44px;
}
.sheet__close:hover {
  /* The thick pane's highlight step (earnest-ui.css, `.lg--thick`): the
     secondary ground was darker than the dark pane by a hair, so no hover. */
  background: var(--accent);
  color: var(--theme-text-primary);
}

@keyframes dialog-pop {
  from { opacity: 0; transform: translate3d(0, 40px, 0) scale(0.9); }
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
  to   { opacity: 0; transform: translate3d(0, 40px, 0) scale(0.9); }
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
