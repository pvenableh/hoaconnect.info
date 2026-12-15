<!--
  AppSwipeRow — a list row with one or two swipe actions on phones
  (docs/plan-ux-rollout.md 2.3, W0.3).

  - `leading` actions sit under the row's start (swipe right), `trailing` under
    its end (swipe left); at most two in all. The first action of a side is the
    outermost button and the one a long swipe runs.
  - Each action is reversible and instant (the caller shows Undo after `run`)
    or opens a sheet (`opensSheet`: the row springs closed and calls `run`).
    Never money: the type has no room for it, and a dev warning names it.
  - The ⋯ twin: every action is also in the row's ⋯ menu, which is a real
    keyboard-reachable button at every width, so nothing is swipe-only. Extra
    menu-only items (a money sheet, say) go in the `menu` slot.
  - Swipes on phones only: touch or pen, compact width, not from the screen's
    edges (the system back gesture), and vertical travel wins (axis lock).
  - Rows inside an <AppSwipeList> share its one pointer listener and only one
    is open at a time. A lone row makes its own.

  Motion: pointer events write the transform each move; release springs on a
  `linear()` spring from core/shared/motion/spring.ts seeded with the finger's
  velocity (`--spring-out` where linear() is unsupported). Transform only.
  Reduced motion: the row still follows the finger, then settles at once.
  html.lite keeps springs (only blur and recede go), so nothing changes here.
-->
<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref, watch } from "vue";
import { DropdownMenu, DropdownMenuItem, DropdownMenuSeparator, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { EASING } from "#core/shared/motion";
import { SPRING, spring, springLinear, supportsLinearEasing } from "#core/shared/motion/spring";
import {
  SWIPE_ACTION_WIDTH,
  SWIPE_FALLBACK_WIDTH,
  checkSwipeActions,
  swipeRowOffset,
  swipeRowRelease,
  useSwipeRow,
  type SwipeAction,
  type SwipeRowController,
  type SwipeSide,
  type SwipeTone,
} from "#core/app/composables/useSwipeRow";

export type { SwipeAction };

const props = withDefaults(
  defineProps<{
    leading?: SwipeAction[];
    trailing?: SwipeAction[];
    /** Names the row for the ⋯ button: "More actions for {label}". */
    label?: string;
    /** The root element (`li` inside a list). */
    as?: string;
    /** Turns the swipe off (the ⋯ menu stays). */
    disabled?: boolean;
  }>(),
  { leading: () => [], trailing: () => [], label: "", as: "div", disabled: false },
);

const emit = defineEmits<{
  /** An action ran: which one, and how it was reached. */
  action: [label: string, via: "swipe" | "button" | "menu"];
  /** A side was revealed, or the row closed (null). */
  open: [side: SwipeSide | null];
}>();

defineSlots<{
  default(): any;
  /** Menu-only items after the swipe actions (`DropdownMenuItem`s). */
  menu(): any;
}>();

const checked = computed(() => checkSwipeActions(props.leading, props.trailing));
const lead = computed(() => checked.value.leading);
const trail = computed(() => checked.value.trailing);
const all = computed(() => [...lead.value, ...trail.value]);
// Dev: name what was dropped (a third action, a money flag that got past the type).
if (import.meta.env?.DEV) {
  const seen = new Set<string>();
  watch(
    () => checked.value.problems,
    (problems) => {
      for (const p of problems) {
        if (seen.has(p)) continue;
        seen.add(p);
        console.warn(`[AppSwipeRow] ${p}`);
      }
    },
    { immediate: true },
  );
}

const widths = () => ({
  leading: lead.value.length * SWIPE_ACTION_WIDTH,
  trailing: trail.value.length * SWIPE_ACTION_WIDTH,
  row: rootEl.value?.offsetWidth || SWIPE_FALLBACK_WIDTH,
});

const rootEl = ref<HTMLElement | null>(null);
const contentEl = ref<HTMLElement | null>(null);
/** Which side's buttons are under the row (null: none, the panels hide). */
const showing = ref<SwipeSide | null>(null);
const openSide = ref<SwipeSide | null>(null);
// allow-saving-state: the gesture lock, held over the slide and the verb; the list owns the save
const busy = ref(false);
let offset = 0;
let settleToken = 0;

const reduced = () => typeof window !== "undefined" && !!window.matchMedia?.("(prefers-reduced-motion: reduce)").matches;

function springTransition(velocity = 0) {
  const s = { ...SPRING.snappy, velocity };
  if (supportsLinearEasing()) {
    const { easing, duration } = springLinear(s);
    return { css: `transform ${duration}ms ${easing}`, ms: duration };
  }
  const ms = Math.round(spring(s).duration * 1000);
  return { css: `transform ${ms}ms var(--spring-out, ${EASING.springOut})`, ms };
}

function write(x: number) {
  offset = x;
  const el = contentEl.value;
  if (el) el.style.transform = x ? `translate3d(${x}px, 0px, 0px)` : "";
  const side: SwipeSide | null = x > 0 ? "leading" : x < 0 ? "trailing" : null;
  if (side && showing.value !== side) showing.value = side;
}

/** The content's live x, mid-spring included. */
function liveX(): number {
  const el = contentEl.value;
  if (!el) return offset;
  try {
    const t = getComputedStyle(el).transform;
    return t && t !== "none" ? new DOMMatrixReadOnly(t).m41 : offset;
  } catch {
    return offset;
  }
}

/** Spring the row to `x` (0 closed, ± a side's width open). Instant under reduced motion. */
function settleTo(x: number, velocity = 0): Promise<void> {
  const el = contentEl.value;
  const token = ++settleToken;
  const finish = () => {
    if (token === settleToken && x === 0) showing.value = null;
  };
  if (!el || reduced() || x === offset) {
    if (el) el.style.transition = "none";
    write(x);
    finish();
    return Promise.resolve();
  }
  const dist = Math.abs(x - offset);
  // Seed the spring with the finger's speed toward the target, in spring units.
  const v0 = dist ? Math.max(-30, Math.min(30, (velocity * Math.sign(x - offset) * 1000) / dist)) : 0;
  const t = springTransition(v0);
  el.style.transition = t.css;
  write(x);
  return new Promise((resolve) => {
    let done = false;
    const end = () => {
      if (done) return;
      done = true;
      el.removeEventListener("transitionend", onEnd);
      finish();
      resolve();
    };
    const onEnd = (e: TransitionEvent) => e.target === el && e.propertyName === "transform" && end();
    el.addEventListener("transitionend", onEnd);
    // transitionend never fires in a background tab.
    setTimeout(end, t.ms + 80);
  });
}

function setOpen(side: SwipeSide | null, velocity = 0) {
  const was = openSide.value;
  openSide.value = side;
  ctx.setOpen(side ? controller : null);
  if (was !== side) emit("open", side);
  return settleTo(side === "leading" ? widths().leading : side === "trailing" ? -widths().trailing : 0, velocity);
}

async function runAction(action: SwipeAction, via: "swipe" | "button" | "menu") {
  if (busy.value) return;
  if (action.opensSheet) {
    void setOpen(null);
    emit("action", action.label, via);
    await action.run();
    return;
  }
  busy.value = true;
  try {
    emit("action", action.label, via);
    await action.run();
  } finally {
    busy.value = false;
    void setOpen(null);
  }
}

const controller: SwipeRowController = {
  enabled: () => !props.disabled && !busy.value && all.value.length > 0,
  begin() {
    ++settleToken;
    const x = liveX();
    if (contentEl.value) contentEl.value.style.transition = "none";
    write(x);
    return x;
  },
  move(raw) {
    write(swipeRowOffset(raw, widths()));
  },
  release(velocity, cancelled) {
    if (cancelled) return void setOpen(openSide.value, velocity);
    const r = swipeRowRelease({ offset, velocity, widths: widths(), wasOpen: openSide.value !== null });
    if (r.kind === "close") return void setOpen(null, velocity);
    if (r.kind === "open") return void setOpen(r.side, velocity);
    const action = (r.side === "leading" ? lead.value : trail.value)[0];
    if (action) void runAction(action, "swipe");
  },
  close: () => void setOpen(null),
  isOpen: () => openSide.value !== null,
};

const { ctx, own } = useSwipeRow();
let detach: (() => void) | null = null;
onMounted(() => {
  const el = rootEl.value;
  if (!el) return;
  ctx.register(el, controller);
  if (own) detach = ctx.attach(el);
});
onBeforeUnmount(() => {
  if (rootEl.value) ctx.unregister(rootEl.value);
  detach?.();
});

function onKeydown(e: KeyboardEvent) {
  if (e.key === "Escape" && openSide.value) {
    e.preventDefault();
    void setOpen(null);
  }
}

const TONE: Record<SwipeTone, string> = {
  neutral: "t-bg-subtle t-text",
  accent: "t-bg-accent text-primary-foreground",
  danger: "bg-destructive text-destructive-foreground",
};
const toneOf = (a: SwipeAction | undefined) => TONE[a?.tone ?? "neutral"];

defineExpose({ close: () => setOpen(null), open: (side: SwipeSide) => setOpen(side) });
</script>

<template>
  <component
    :is="as"
    ref="rootEl"
    class="swipe-row relative overflow-hidden"
    data-swipe-row
    data-testid="swipe-row"
    :data-open="openSide || undefined"
    @keydown="onKeydown"
  >
    <!-- The revealed buttons. Hidden until the row moves, so no colour shows at a rounded corner. -->
    <div
      v-for="side in (['leading', 'trailing'] as const)"
      v-show="showing === side"
      :key="side"
      class="swipe-row__panel absolute inset-0 flex"
      :class="[side === 'trailing' ? 'flex-row-reverse' : 'flex-row', toneOf((side === 'leading' ? lead : trail)[0])]"
      data-swipe-actions
      :data-side="side"
      :aria-hidden="openSide !== side"
    >
      <AppButton
        v-for="a in side === 'leading' ? lead : trail"
        :key="a.label"
        variant="ghost"
        class="swipe-row__action h-full shrink-0 flex-col gap-1 rounded-none text-xs font-medium"
        :class="toneOf(a)"
        :style="{ width: `${SWIPE_ACTION_WIDTH}px` }"
        :tabindex="openSide === side ? 0 : -1"
        :disabled="busy"
        data-testid="swipe-row-action"
        @click="runAction(a, 'button')"
      >
        <Icon v-if="a.icon" :name="a.icon" class="size-5" />
        {{ a.label }}
      </AppButton>
    </div>

    <div ref="contentEl" class="swipe-row__content relative flex items-center bg-card">
      <div class="min-w-0 flex-1" data-testid="swipe-row-content">
        <slot />
      </div>
      <DropdownMenu v-if="all.length || $slots.menu">
        <DropdownMenuTrigger as-child>
          <AppButton
            variant="ghost"
            size="icon"
            class="swipe-row__more mr-1 shrink-0 t-text-muted"
            data-swipe-more
            data-testid="swipe-row-more"
            :aria-label="label ? `More actions for ${label}` : 'More actions'"
          >
            <Icon name="lucide:ellipsis" class="size-4" />
          </AppButton>
        </DropdownMenuTrigger>
        <AppDropdownMenuContent align="end" class="min-w-48">
          <DropdownMenuItem
            v-for="a in all"
            :key="a.label"
            class="min-h-[44px] cursor-pointer gap-2"
            :class="a.tone === 'danger' ? 'text-destructive focus:text-destructive' : ''"
            :disabled="busy"
            data-testid="swipe-row-menu-item"
            @select="runAction(a, 'menu')"
          >
            <Icon v-if="a.icon" :name="a.icon" class="size-4" :class="a.tone === 'danger' ? '' : 'text-muted-foreground'" />
            {{ a.label }}
          </DropdownMenuItem>
          <template v-if="$slots.menu">
            <DropdownMenuSeparator v-if="all.length" />
            <slot name="menu" />
          </template>
        </AppDropdownMenuContent>
      </DropdownMenu>
    </div>
  </component>
</template>

<style scoped>
.swipe-row__content {
  touch-action: pan-y;
  will-change: transform;
}</style>
