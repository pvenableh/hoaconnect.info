<script setup lang="ts" generic="T extends { key: string }">
/**
 * AppCardStack — a ranked pile of cards, one on top, swipe or tap to clear it
 * (docs/plan-home-hybrid.md (b) "The stack", (c)). Generic: it knows nothing
 * about HOAs, needs or roles; the caller renders each card through slots and
 * decides what a verb means. Generalised from the stacks home's Stack.vue and
 * replaces its pseudo-element ghosts with real peek cards.
 *
 * Every gesture is a shortcut for a visible button the caller renders in the
 * card slot (`do` and `later` come back from the slot props), and every one
 * has a key: Enter or → does it, ← or L is Later, Esc folds the list, ⌘Z /
 * Ctrl+Z inside the stack asks for Undo.
 *
 *   Swipe right  → emits `do` (the caller opens a sheet, or completes an
 *                  instant verb; `leaves(item)` says whether the card flies out)
 *   Swipe left   → emits `later` (not with a single card: it rubber-bands)
 *   Tap the pile → fans open into the full list (`See all N` is the twin)
 *   Vertical     → the page scrolls; the card lets go (axis lock, pan-y)
 *
 * ── Motion policy (carried from Stack.vue) ──────────────────────────────────
 * · The drag is pointer events writing the transform each move: no ticker.
 *   The pure decisions (commit, tilt, peek pose, edge zones, rubber band) are
 *   core/shared/motion/kit-b.ts.
 * · Spring-back, fly-out and the peek rising are CSS transitions on a
 *   `linear()` spring from core/shared/motion/spring.ts, seeded with the release
 *   velocity (fallback: the --spring-out token where linear() is unsupported).
 *   The plan named a GSAP timeline for the fly-out; three independent
 *   compositor transitions do the same without a ticker, so GSAP is kept for
 *   the one layout change, the fan.
 * · Fan and fold are GSAP Flip from the three cards into the list rows, eased
 *   by the same spring. The reduced-motion guard runs first, so a person who
 *   asked for less motion never loads GSAP.
 * · Interruptible: a card caught mid-spring continues from where it is.
 * · Under reduced motion the drag still follows the finger (input, not
 *   animation), but there is no tilt, no fly-out, no rise and no fan: a
 *   committed swipe swaps the card at once.
 * · Transform and opacity only; the peek cards' shadows are static.
 * · A finished transition is awaited with a timeout as well, because
 *   `transitionend` never fires in a background tab.
 */
import {
  cardCommitDistance,
  cardInEdgeZone,
  cardSwipeRelease,
  cardTilt,
  peekPose,
  rubberBand,
  swipeIntent,
} from "#core/shared/motion/kit-b";
import { EASING } from "#core/shared/motion";
import { SPRING, spring, springEase, springLinear, supportsLinearEasing } from "#core/shared/motion/spring";

const props = withDefaults(
  defineProps<{
    items: T[];
    /** The region's name: "Needs you". */
    label: string;
    /** Not settled yet: one skeleton card with two ghosts. */
    loading?: boolean;
    /** Does `do` on this item leave the stack (an instant verb)? Otherwise the card springs back. */
    leaves?: (item: T) => boolean;
    /** Group label in the fanned list (several hats); absent: one list. */
    groupOf?: ((item: T) => string) | null;
    /** The polite live-region text after an action. */
    live?: string;
    /** Nudge the top card once (the one-time swipe hint). */
    hint?: boolean;
    /**
     * Show the first this-many items as rows instead of a card pile (a wide
     * layout has room to read several at once). 0: the pile. "See all" still
     * opens the whole list.
     */
    rows?: number;
  }>(),
  { loading: false, leaves: () => false, groupOf: null, live: "", hint: false, rows: 0 },
);

const emit = defineEmits<{
  do: [key: string, via: "swipe" | "key" | "button"];
  later: [key: string, via: "swipe" | "key" | "button"];
  undo: [];
  fan: [open: boolean];
  hinted: [];
}>();

defineSlots<{
  card(props: { item: T; index: number; total: number; doIt: () => void; later: () => void }): any;
  peek(props: { item: T; depth: number }): any;
  row(props: { item: T; doIt: () => void; later: () => void }): any;
  empty(): any;
  hint(): any;
}>();

const fanned = ref(false);
// allow-saving-state: the gesture lock while a card flies off, not a save
const busy = ref(false);
const pileEl = ref<HTMLElement | null>(null);
const els = new Map<string, HTMLElement>();
const setEl = (key: string) => (el: unknown) => {
  if (el instanceof HTMLElement) els.set(key, el);
  else els.delete(key);
};

const visible = computed(() => props.items.slice(0, 3));
/** Rows instead of the pile: the open list, or the first `rows` items when set. */
const asRows = computed(() => fanned.value || props.rows > 0);
const shownGroups = computed(() => (fanned.value ? groups.value : [{ label: "", items: props.items.slice(0, props.rows) }]));
/** "1 of 11" for the pile, "3 of 11" for rows, "11" for the open list. */
const countText = computed(() => {
  if (fanned.value) return String(total.value);
  const shown = props.rows > 0 ? Math.min(props.rows, total.value) : 1;
  return shown >= total.value ? String(total.value) : `${shown} of ${total.value}`;
});
/** "See all" only when the open list would show more than is shown. */
const canFan = computed(() => total.value > (props.rows > 0 ? props.rows : 1));
const total = computed(() => props.items.length);
const top = computed(() => props.items[0] ?? null);

const reduced = () => typeof window !== "undefined" && !!window.matchMedia?.("(prefers-reduced-motion: reduce)").matches;

/* ---- poses ---------------------------------------------------------------- */

const poseTransform = (depth: number, progress = 0) => {
  if (depth <= 0) return "translate3d(0px, 0px, 0px)";
  const p = peekPose(depth, progress, reduced());
  return `translate3d(0px, ${p.y.toFixed(2)}px, 0px) scale(${p.scale.toFixed(4)})`;
};
const poseOpacity = (depth: number, progress = 0) => (depth <= 0 ? 1 : peekPose(depth, progress, reduced()).opacity);

function springTransition(opts: { velocity?: number; preset?: keyof typeof SPRING } = {}) {
  const s = { ...SPRING[opts.preset ?? "snappy"], velocity: opts.velocity ?? 0 };
  if (supportsLinearEasing()) {
    const { easing, duration } = springLinear(s);
    return { css: `transform ${duration}ms ${easing}, opacity ${duration}ms ${easing}`, ms: duration };
  }
  const ms = Math.round(spring(s).duration * 1000);
  return { css: `transform ${ms}ms var(--spring-out, ${EASING.springOut}), opacity ${ms}ms var(--spring-out, ${EASING.springOut})`, ms };
}

/** Put every visible card at its resting pose, on a spring unless `instant`. */
function settle(instant = false) {
  const anim = !instant && !reduced() ? springTransition() : null;
  visible.value.forEach((item, depth) => {
    const el = els.get(item.key);
    if (!el) return;
    el.style.transition = anim ? anim.css : "none";
    el.style.transform = poseTransform(depth);
    el.style.opacity = String(poseOpacity(depth));
  });
}

watch(
  () => visible.value.map((i) => i.key).join("|"),
  () => nextTick(() => settle(false)),
  { flush: "post" },
);
onMounted(() => settle(true));

/** The card's live x, read from its computed matrix (mid-spring included). */
function liveX(el: HTMLElement): number {
  try {
    const t = getComputedStyle(el).transform;
    return t && t !== "none" ? new DOMMatrixReadOnly(t).m41 : 0;
  } catch {
    return 0;
  }
}

const wait = (el: HTMLElement, ms: number) =>
  new Promise<void>((resolve) => {
    let done = false;
    const finish = () => {
      if (done) return;
      done = true;
      el.removeEventListener("transitionend", onEnd);
      resolve();
    };
    const onEnd = (e: TransitionEvent) => e.target === el && e.propertyName === "transform" && finish();
    el.addEventListener("transitionend", onEnd);
    setTimeout(finish, ms + 80);
  });

/** The card leaves to one side; the peeks rise into the slots above at the same time. */
async function flyOut(item: T, dir: 1 | -1, velocity = 0) {
  const el = els.get(item.key);
  if (!el || reduced()) return;
  const width = el.offsetWidth || 320;
  const target = dir * width * 1.35;
  const x0 = liveX(el);
  const v0 = Math.max(0, Math.min(40, (velocity * dir * 1000) / Math.max(1, Math.abs(target - x0))));
  const t = springTransition({ velocity: v0 });
  el.style.pointerEvents = "none";
  el.style.transition = t.css;
  el.style.transform = `translate3d(${target}px, 0px, 0px) rotate(${dir * 16}deg)`;
  el.style.opacity = "0";
  visible.value.slice(1).forEach((p, i) => {
    const pe = els.get(p.key);
    if (!pe) return;
    pe.style.transition = t.css;
    pe.style.transform = poseTransform(i);
    pe.style.opacity = String(poseOpacity(i));
  });
  await wait(el, t.ms);
}

/* ---- acting ---------------------------------------------------------------- */

async function act(dir: "do" | "later", via: "swipe" | "key" | "button", velocity = 0) {
  const item = top.value;
  if (!item || busy.value) return;
  if (props.hint) emit("hinted");
  const goes = dir === "later" ? total.value > 1 : props.leaves(item);
  if (goes && !fanned.value) {
    busy.value = true;
    try {
      await flyOut(item, dir === "do" ? 1 : -1, velocity);
    } finally {
      busy.value = false;
    }
  } else if (via === "swipe") {
    springBack(velocity);
  }
  if (dir === "do") emit("do", item.key, via);
  else emit("later", item.key, via);
  if (goes) {
    const el = els.get(item.key);
    if (el) el.style.pointerEvents = "";
    nextTick(() => focusTop());
  }
}

const doTop = () => void act("do", "button");
const laterTop = () => void act("later", "button");
const rowDo = (item: T) => emit("do", item.key, "button");
const rowLater = (item: T) => emit("later", item.key, "button");

function focusTop() {
  if (fanned.value || !top.value) return;
  els.get(top.value.key)?.focus({ preventScroll: true });
}

/* ---- the swipe ---------------------------------------------------------------- */

interface Drag {
  id: number;
  x: number;
  y: number;
  dx: number;
  intent: "undecided" | "swipe" | "scroll";
  lx: number;
  lt: number;
  px: number;
  pt: number;
}
let drag: Drag | null = null;

function springBack(velocity = 0) {
  const item = top.value;
  const el = item && els.get(item.key);
  if (!el) return;
  if (reduced()) return settle(true);
  const x0 = liveX(el);
  const v0 = x0 ? Math.max(-30, Math.min(30, (-velocity * Math.sign(x0) * 1000) / Math.abs(x0))) : 0;
  const t = springTransition({ velocity: v0 });
  el.style.transition = t.css;
  el.style.transform = poseTransform(0);
  visible.value.slice(1).forEach((p, i) => {
    const pe = els.get(p.key);
    if (!pe) return;
    pe.style.transition = springTransition().css;
    pe.style.transform = poseTransform(i + 1);
    pe.style.opacity = String(poseOpacity(i + 1));
  });
}

function onPointerDown(e: PointerEvent) {
  if (e.button > 0 || busy.value || fanned.value || !top.value) return;
  if ((e.target as HTMLElement | null)?.closest("button, a, input, textarea, select, label, [data-no-swipe]")) return;
  // The edges belong to the system's back gesture (and useEdgeSwipeBack).
  if (cardInEdgeZone(e.clientX, window.innerWidth)) return;
  const el = els.get(top.value.key)!;
  // Interruptible: catch a card still springing back from exactly where it is.
  const base = liveX(el);
  el.style.transition = "none";
  el.style.transform = `translate3d(${base}px, 0px, 0px) rotate(${cardTilt(base, reduced())}deg)`;
  drag = { id: e.pointerId, x: e.clientX - base, y: e.clientY, dx: base, intent: Math.abs(base) > 2 ? "swipe" : "undecided", lx: e.clientX, lt: e.timeStamp, px: e.clientX, pt: e.timeStamp };
  window.addEventListener("pointermove", onPointerMove);
  window.addEventListener("pointerup", onPointerUp);
  window.addEventListener("pointercancel", onPointerUp);
}

function onPointerMove(e: PointerEvent) {
  if (!drag || e.pointerId !== drag.id || !top.value) return;
  const el = els.get(top.value.key);
  if (!el) return;
  let dx = e.clientX - drag.x;
  const dy = e.clientY - drag.y;
  if (drag.intent === "undecided") {
    const intent = swipeIntent(dx, dy);
    if (intent === "undecided") return;
    drag.intent = intent;
    if (intent === "scroll") return release(e, true); // the page scrolls; the card lets go
    el.setPointerCapture?.(e.pointerId);
  }
  drag.px = drag.lx;
  drag.pt = drag.lt;
  drag.lx = e.clientX;
  drag.lt = e.timeStamp;
  // Nothing beneath: Later has no meaning, so a pull left resists.
  if (total.value === 1 && dx < 0) dx = rubberBand(dx, el.offsetWidth || 320);
  drag.dx = dx;
  el.style.transform = `translate3d(${dx}px, 0px, 0px) rotate(${cardTilt(dx, reduced())}deg)`;
  el.dataset.swipe = dx > 0 ? "do" : dx < 0 ? "later" : "";
  el.style.setProperty("--swipe-progress", String(Math.min(1, Math.abs(dx) / cardCommitDistance(el.offsetWidth || 320))));
  // The next card gets ready while you drag: it grows and rises in step.
  const q = Math.min(1, Math.abs(dx) / cardCommitDistance(el.offsetWidth || 320));
  visible.value.slice(1).forEach((p, i) => {
    const pe = els.get(p.key);
    if (!pe) return;
    pe.style.transition = "none";
    pe.style.transform = poseTransform(i + 1, q);
    pe.style.opacity = String(poseOpacity(i + 1, q));
  });
}

function onPointerUp(e: PointerEvent) {
  release(e, e.type === "pointercancel");
}

function release(e: PointerEvent, cancelled: boolean) {
  if (!drag || e.pointerId !== drag.id) return;
  const d = drag;
  drag = null;
  window.removeEventListener("pointermove", onPointerMove);
  window.removeEventListener("pointerup", onPointerUp);
  window.removeEventListener("pointercancel", onPointerUp);
  const el = top.value ? els.get(top.value.key) : null;
  if (el) {
    el.dataset.swipe = "";
    el.style.removeProperty("--swipe-progress");
  }
  if (d.intent === "undecided") {
    // A tap without travel fans the pile open.
    if (!cancelled && total.value > 1) void toggleFan();
    return;
  }
  // A finger that rested before lifting has no velocity left.
  const velocity = e.timeStamp - d.lt > 80 ? 0 : (d.lx - d.px) / Math.max(1, d.lt - d.pt);
  const outcome = cancelled
    ? "return"
    : cardSwipeRelease({ dx: d.dx, velocity, width: el?.offsetWidth || 320, canCommitLeft: total.value > 1 });
  if (outcome === "return") return springBack(velocity);
  void act(outcome, "swipe", velocity);
}

onBeforeUnmount(() => {
  window.removeEventListener("pointermove", onPointerMove);
  window.removeEventListener("pointerup", onPointerUp);
  window.removeEventListener("pointercancel", onPointerUp);
});

/* ---- keys ---------------------------------------------------------------- */

function onCardKey(e: KeyboardEvent) {
  if (e.target !== e.currentTarget) return;
  if (e.key === "Enter" || e.key === "ArrowRight") {
    e.preventDefault();
    void act("do", "key");
  } else if (e.key === "ArrowLeft" || e.key === "l" || e.key === "L") {
    e.preventDefault();
    void act("later", "key");
  }
}

function onStackKey(e: KeyboardEvent) {
  if ((e.metaKey || e.ctrlKey) && !e.shiftKey && e.key.toLowerCase() === "z") {
    e.preventDefault();
    emit("undo");
  } else if (e.key === "Escape" && fanned.value) {
    e.preventDefault();
    void toggleFan();
  }
}

/* ---- fan / fold (GSAP Flip) ------------------------------------------------ */

let flipPromise: Promise<{ gsap: typeof import("gsap").gsap; Flip: typeof import("gsap/Flip").Flip } | null> | null = null;
function loadFlip() {
  if (typeof window === "undefined") return Promise.resolve(null);
  if (!flipPromise)
    flipPromise = Promise.all([import("gsap"), import("gsap/Flip")])
      .then(([g, f]) => {
        g.gsap.registerPlugin(f.Flip);
        return { gsap: g.gsap, Flip: f.Flip };
      })
      .catch(() => (flipPromise = null));
  return flipPromise;
}

const fanBtn = ref<{ $el?: HTMLElement } | null>(null);
async function toggleFan() {
  if (busy.value) return;
  const opening = !fanned.value;
  if (opening && !canFan.value) return;
  // Guard first: reduced motion never loads GSAP.
  if (reduced() || !pileEl.value) {
    fanned.value = opening;
    emit("fan", opening);
    await nextTick();
    if (!opening) focusTop();
    return;
  }
  const lib = await loadFlip();
  const targets = () => Array.from(pileEl.value?.querySelectorAll<HTMLElement>("[data-flip-id]") ?? []);
  const state = lib ? lib.Flip.getState(targets()) : null;
  fanned.value = opening;
  emit("fan", opening);
  await nextTick();
  if (!opening) settle(true);
  if (lib && state) {
    busy.value = true;
    lib.Flip.from(state, {
      targets: targets(),
      duration: spring(SPRING.smooth).duration,
      ease: springEase(SPRING.smooth),
      scale: true,
      absolute: false,
      stagger: 0.02,
      fade: true,
      clearProps: "transform,opacity",
      onComplete: () => {
        busy.value = false;
        if (!opening) settle(true);
      },
    });
  }
  if (!opening) focusTop();
}

/* ---- the one-time hint ---------------------------------------------------------------- */

// Once per mount: the hint's line may stay up for the visit, the nudge does not repeat.
let nudged = false;
onMounted(() => {
  watch(
    () => [props.hint, top.value?.key] as const,
    ([hint, key]) => {
      if (!hint || !key || nudged) return;
      // Reduced motion: no nudge; the line alone is the hint, and it counts as shown.
      if (reduced()) {
        nudged = true;
        emit("hinted");
        return;
      }
      const el = els.get(key);
      if (!el || typeof el.animate !== "function") return;
      nudged = true;
      setTimeout(() => {
        if (!el.isConnected || drag) return;
        el.animate(
          [{ translate: "0px 0px" }, { translate: "-24px 0px", rotate: "-1.5deg" }, { translate: "0px 0px" }],
          { duration: 700, easing: "ease-in-out" },
        );
        emit("hinted");
      }, 600);
    },
    { immediate: true },
  );
});

onUnmounted(() => {
  if (!flipPromise) return;
  void flipPromise.then((lib) => lib?.gsap.killTweensOf(Array.from(els.values())));
});

const groups = computed(() => {
  if (!props.groupOf) return [{ label: "", items: props.items }];
  const map = new Map<string, T[]>();
  for (const it of props.items) {
    const g = props.groupOf(it);
    map.set(g, [...(map.get(g) ?? []), it]);
  }
  return [...map].map(([label, items]) => ({ label, items }));
});

defineExpose({ toggleFan, fanned, focusTop });
</script>

<template>
  <section
    class="card-stack"
    role="region"
    :aria-label="`${label}, ${total} ${total === 1 ? 'item' : 'items'}`"
    :aria-busy="loading || undefined"
    data-testid="card-stack"
    @keydown="onStackKey"
  >
    <div class="mb-2 flex min-h-11 items-center justify-between gap-3 px-1">
      <h2 class="t-eyebrow">
        {{ label }}<template v-if="total && !loading"> · {{ countText }}</template>
      </h2>
      <AppButton
        v-if="(canFan || fanned) && !loading"
        ref="fanBtn"
        variant="link"
        size="sm"
        class="min-h-11"
        :aria-expanded="fanned"
        data-testid="card-stack-fan"
        @click="toggleFan"
      >
        {{ fanned ? "Fold" : `See all ${total}` }}
      </AppButton>
    </div>

    <!-- Loading: one fixed-height skeleton card with two ghosts, so nothing jumps when it deals. -->
    <div v-if="loading" class="card-stack__pile card-stack__pile--n3" aria-hidden="true">
      <div v-for="d in [2, 1, 0]" :key="d" class="card-stack__card ios-card card-stack__skeleton" :style="{ transform: poseTransform(d), zIndex: 3 - d, opacity: poseOpacity(d) }">
        <div v-if="d === 0" class="space-y-3 p-5">
          <div class="h-3 w-24 animate-pulse rounded t-bg-subtle" />
          <div class="h-5 w-3/4 animate-pulse rounded t-bg-subtle" />
          <div class="h-4 w-1/2 animate-pulse rounded t-bg-subtle" />
          <div class="h-11 w-40 animate-pulse rounded-lg t-bg-subtle" />
        </div>
      </div>
    </div>

    <div v-else-if="!total">
      <slot name="empty" />
    </div>

    <div v-else ref="pileEl">
      <!-- The fanned list: the same items as rows, the first three Flip from the cards. -->
      <div v-if="asRows" class="ios-card overflow-hidden" role="list" :aria-label="`${label}, ${total} items`" data-testid="card-stack-list">
        <template v-for="g in shownGroups" :key="g.label">
          <h3 v-if="g.label" class="t-eyebrow px-4 pt-3">{{ g.label }} ({{ g.items.length }})</h3>
          <div v-for="item in g.items" :key="item.key" role="listitem" class="card-stack__row" :data-flip-id="item.key">
            <slot name="row" :item="item" :do-it="() => rowDo(item)" :later="() => rowLater(item)" />
          </div>
        </template>
      </div>

      <div v-else class="card-stack__pile" :class="`card-stack__pile--n${visible.length}`">
        <!-- One element per item, keyed, so the card beneath IS the card that rises. -->
        <div
          v-for="(item, depth) in visible"
          :key="item.key"
          :ref="setEl(item.key)"
          class="card-stack__card ios-card"
          :class="{ 'card-stack__card--top': depth === 0 }"
          :style="{ zIndex: 3 - depth }"
          :data-flip-id="item.key"
          :role="depth === 0 ? 'article' : undefined"
          :tabindex="depth === 0 ? 0 : undefined"
          :aria-hidden="depth === 0 ? undefined : 'true'"
          :inert="depth === 0 ? undefined : true"
          :aria-roledescription="depth === 0 ? 'card' : undefined"
          :aria-label="depth === 0 ? `1 of ${total}` : undefined"
          :data-testid="depth === 0 ? 'card-stack-top' : 'card-stack-peek'"
          @pointerdown="depth === 0 ? onPointerDown($event) : undefined"
          @keydown="depth === 0 ? onCardKey($event) : undefined"
        >
          <slot v-if="depth === 0" name="card" :item="item" :index="0" :total="total" :do-it="doTop" :later="laterTop" />
          <slot v-else name="peek" :item="item" :depth="depth" />
        </div>
      </div>
      <slot v-if="hint && !asRows" name="hint" />
    </div>

    <p class="sr-only" aria-live="polite" data-testid="card-stack-live">{{ live }}</p>
  </section>
</template>

<style scoped>
/* All cards share one grid cell, so every card is the top card's size and a
   peek only needs a transform to sit beneath (origin at the bottom edge). */
.card-stack__pile {
  display: grid;
}
.card-stack__pile--n2 {
  padding-bottom: 14px;
}
.card-stack__pile--n3 {
  padding-bottom: 26px;
}
.card-stack__card {
  grid-area: 1 / 1;
  position: relative;
  transform-origin: 50% 100%;
  overflow: hidden;
}
.card-stack__card--top {
  touch-action: pan-y;
  user-select: none;
  -webkit-user-select: none;
  cursor: grab;
  will-change: transform;
}
.card-stack__card--top:active {
  cursor: grabbing;
}
.card-stack__card--top:focus-visible {
  outline: 2px solid var(--theme-accent-primary, currentColor);
  outline-offset: 3px;
}
.card-stack__skeleton {
  min-height: 11rem;
}
.card-stack__row + .card-stack__row {
  border-top: 1px solid var(--theme-border-secondary);
}
</style>
