<script setup lang="ts" generic="T extends { key: string }">
/**
 * AppReviewMode — the opt-in `Review one by one` mode around AppCardStack
 * (docs/plan-ux-rollout.md, owner decision 1, §2.1, W0.4). Generic: it knows
 * nothing about HOAs; the page renders every card and decides what a verb
 * means, exactly as with AppCardStack.
 *
 * The page's default is its list. This renders the `Review one by one` button
 * (place it in the page header) and, when open, a full-screen layer holding
 * the stack over the same items. The `card` / `peek` / `row` / `empty` / `hint`
 * slots and the `do` / `later` / `undo` events pass straight through, so the
 * page keeps its sheets for money and destructive verbs and its 6 s Undo for
 * instant ones (plan-home-hybrid (b) "The stack").
 *
 *   - The button shows from two items up: one item is the list already.
 *   - The layer is a modal dialog teleported to <body>: focus moves to the top
 *     card, is trapped, and goes back to what opened it on Done or Escape.
 *     Escape is left to a sheet or confirm open above it (their own layers).
 *   - z-index 65: over a slide-over (60), under a sheet (70) the page opens
 *     from a card, and under the toasts that carry Undo.
 *   - When the last card goes, the layer stays: the page's `empty` slot (or
 *     "All done" with Done) is shown, so the last Undo is still in reach.
 *   - Leaving puts the page back at the scroll it had when the mode opened.
 *
 * MOTION: a CSS keyframe on the spring tokens (transform and opacity only), as
 * AppBottomSheet does: no Vue <Transition>, no requestAnimationFrame, and a
 * setTimeout (not animationend) unmounts after the leave, because neither
 * fires in a background tab. Reduced motion: no animation, the layer swaps at
 * once. `html.lite`: a plain fade. No GSAP here; the stack loads it lazily for
 * its own fan.
 */
import { FocusScope } from "reka-ui";
import { escapeClaimed } from "#core/shared/escape-passthrough";
import { prefersReducedMotion } from "#core/shared/motion";

defineOptions({ inheritAttrs: false });

const props = withDefaults(
  defineProps<{
    items: T[];
    /** The stack's and the layer's name: "Approvals". */
    label: string;
    /** Does `do` on this item leave the stack (an instant verb)? Forwarded to AppCardStack. */
    leaves?: (item: T) => boolean;
    /** Group label in the fanned list. Forwarded to AppCardStack. */
    groupOf?: ((item: T) => string) | null;
    /** The polite live-region text after an action. Forwarded to AppCardStack. */
    live?: string;
    /** Nudge the top card once. Forwarded to AppCardStack. */
    hint?: boolean;
    /** The button's words. */
    buttonLabel?: string;
  }>(),
  { leaves: () => false, groupOf: null, live: "", hint: false, buttonLabel: "Review one by one" },
);

const open = defineModel<boolean>("open", { default: false });

const emit = defineEmits<{
  do: [key: string, via: "swipe" | "key" | "button"];
  later: [key: string, via: "swipe" | "key" | "button"];
  undo: [];
  hinted: [];
}>();

defineSlots<{
  card(props: { item: T; index: number; total: number; doIt: () => void; later: () => void }): any;
  peek(props: { item: T; depth: number }): any;
  row(props: { item: T; doIt: () => void; later: () => void }): any;
  empty(props: { close: () => void }): any;
  hint(): any;
}>();

/** One item is already the list; the mode starts at two. */
const MIN_ITEMS = 2;
const LEAVE_MS = 220;

const haptic = useHaptic();
const { suspend: suspendSlideOverTrap } = useSlideOverFocusTrapSuspend();
let releaseTrap: (() => void) | null = null;

const uid = useId();
const titleId = `review-mode-title-${uid}`;

const total = computed(() => props.items.length);
const showButton = computed(() => total.value >= MIN_ITEMS);

const triggerEl = ref<{ $el?: HTMLElement } | null>(null);
const layerEl = ref<HTMLElement | null>(null);
const rendered = ref(false);
const leaving = ref(false);
let leaveTimer: ReturnType<typeof setTimeout> | null = null;
let opener: HTMLElement | null = null;
let scrollY = 0;

const lite = () => typeof document !== "undefined" && document.documentElement.classList.contains("lite");

function triggerButton(): HTMLElement | null {
  const el = triggerEl.value?.$el ?? (triggerEl.value as unknown as HTMLElement | null);
  return el instanceof HTMLElement ? el : null;
}

function show() {
  if (leaveTimer) clearTimeout(leaveTimer);
  leaveTimer = null;
  if (!rendered.value) {
    scrollY = window.scrollY || 0;
    const active = document.activeElement;
    opener = active instanceof HTMLElement && active !== document.body ? active : triggerButton();
    haptic.tap();
  }
  if (!releaseTrap) releaseTrap = suspendSlideOverTrap();
  leaving.value = false;
  rendered.value = true;
}

function restoreScroll() {
  if (Math.abs((window.scrollY || 0) - scrollY) > 1) window.scrollTo(0, scrollY);
}

function finishLeave() {
  leaveTimer = null;
  rendered.value = false;
  leaving.value = false;
  releaseTrap?.();
  releaseTrap = null;
  restoreScroll();
}

function hide() {
  if (!rendered.value || leaving.value) return;
  leaving.value = true;
  const from = opener;
  opener = null;
  restoreScroll();
  if (prefersReducedMotion()) finishLeave();
  else leaveTimer = setTimeout(finishLeave, LEAVE_MS);
  // Focus goes back once the trap has let go (the next render), under the
  // leaving layer, so nothing jumps once it is gone. The opener may be gone
  // (the list emptied under the mode): then the button, if it is still there.
  void nextTick(() => {
    const back = from?.isConnected ? from : triggerButton();
    back?.focus({ preventScroll: true });
  });
}

function close() {
  open.value = false;
}

watch(open, (v) => (v ? show() : hide()));

/** Focus the top card (the stack's keys live on it), else the layer itself. */
function onMountAutoFocus(e: Event) {
  e.preventDefault();
  const card = layerEl.value?.querySelector<HTMLElement>("[data-testid=card-stack-top]");
  (card ?? layerEl.value)?.focus({ preventScroll: true });
}
/** hide() already handed focus back. */
const onUnmountAutoFocus = (e: Event) => e.preventDefault();

// On `document`, as AppBottomSheet: an Escape aimed at a layer above this one
// (a sheet, a confirm, a select's listbox) has its target outside the layer
// and is theirs; one the stack used (folding its fanned list) is claimed.
// Stopped here so the slide-over stack (on `window`) does not close too.
function onKeydown(e: KeyboardEvent) {
  if (e.key !== "Escape" || !open.value || leaving.value) return;
  const target = e.target as Node | null;
  if (target instanceof Element && target !== document.body && !layerEl.value?.contains(target)) return;
  if (escapeClaimed(e)) return;
  e.preventDefault();
  e.stopPropagation();
  close();
}

onMounted(() => {
  document.addEventListener("keydown", onKeydown);
  if (open.value) show();
});
onBeforeUnmount(() => {
  document.removeEventListener("keydown", onKeydown);
  if (leaveTimer) clearTimeout(leaveTimer);
  releaseTrap?.();
  releaseTrap = null;
});

const progress = computed(() => (total.value ? `${total.value} left` : "All done"));
</script>

<template>
  <AppButton
    v-if="showButton"
    ref="triggerEl"
    variant="outline"
    size="sm"
    class="min-h-11"
    v-bind="$attrs"
    aria-haspopup="dialog"
    :aria-expanded="open"
    data-testid="review-mode-open"
    @click="open = true"
  >
    <Icon name="lucide:layers" class="size-4" aria-hidden="true" />
    {{ buttonLabel }}
  </AppButton>

  <Teleport to="body">
    <div
      v-if="rendered"
      class="review-mode t-bg"
      :class="{ 'review-mode--leaving': leaving, 'review-mode--lite': lite() }"
      data-testid="review-mode"
    >
      <FocusScope as-child :trapped="!leaving" loop @mount-auto-focus="onMountAutoFocus" @unmount-auto-focus="onUnmountAutoFocus">
        <div
          ref="layerEl"
          class="review-mode__panel"
          role="dialog"
          aria-modal="true"
          tabindex="-1"
          data-escape-home
          :aria-labelledby="titleId"
        >
          <header class="review-mode__header">
            <div class="min-w-0">
              <h2 :id="titleId" class="type-section">{{ label }}</h2>
              <p class="type-meta t-text-secondary" data-testid="review-mode-progress">{{ progress }}</p>
            </div>
            <AppButton variant="ghost" size="sm" class="min-h-11 shrink-0" data-testid="review-mode-done" @click="close">
              Done
            </AppButton>
          </header>

          <div class="review-mode__body">
            <AppCardStack
              :items="items"
              :label="label"
              :leaves="leaves"
              :group-of="groupOf"
              :live="live"
              :hint="hint"
              @do="(key, via) => emit('do', key, via)"
              @later="(key, via) => emit('later', key, via)"
              @undo="emit('undo')"
              @hinted="emit('hinted')"
            >
              <template #card="slotProps">
                <slot name="card" v-bind="slotProps" />
              </template>
              <template #peek="slotProps">
                <slot name="peek" v-bind="slotProps" />
              </template>
              <template #row="slotProps">
                <slot name="row" v-bind="slotProps" />
              </template>
              <template #empty>
                <slot name="empty" :close="close">
                  <AppEmptyState icon="lucide:circle-check" title="All done" data-testid="review-mode-all-done">
                    <template #actions>
                      <AppButton class="min-h-11" @click="close">Done</AppButton>
                    </template>
                  </AppEmptyState>
                </slot>
              </template>
              <template v-if="$slots.hint" #hint>
                <slot name="hint" />
              </template>
            </AppCardStack>
          </div>
        </div>
      </FocusScope>
    </div>
  </Teleport>
</template>

<style scoped>
/* A solid page of its own: the list under it is not part of this task. */
.review-mode {
  position: fixed;
  inset: 0;
  z-index: 65;
  overflow-y: auto;
  overscroll-behavior: contain;
  padding: var(--safe-top) var(--safe-right) var(--safe-bottom) var(--safe-left);
  animation: review-mode-rise 400ms var(--spring-out) backwards;
}
.review-mode__panel {
  min-height: 100%;
  width: 100%;
  max-width: 40rem;
  margin: 0 auto;
  display: flex;
  flex-direction: column;
  outline: none;
}
.review-mode__header {
  display: flex;
  align-items: flex-start;
  justify-content: space-between;
  gap: 0.75rem;
  padding: 0.75rem 1rem 0.5rem;
}
.review-mode__body {
  flex: 1 1 auto;
  padding: 0.5rem 1rem 1.5rem;
}

.review-mode--leaving {
  animation: review-mode-drop 220ms var(--ease-exit) both;
  pointer-events: none;
}
.review-mode--lite {
  animation: review-mode-fade 160ms ease backwards;
}
.review-mode--lite.review-mode--leaving {
  animation: review-mode-fade-out 160ms ease both;
}

@keyframes review-mode-rise {
  from { opacity: 0; transform: translate3d(0, 2rem, 0); }
  to   { opacity: 1; transform: none; }
}
@keyframes review-mode-drop {
  from { opacity: 1; transform: none; }
  to   { opacity: 0; transform: translate3d(0, 2rem, 0); }
}
@keyframes review-mode-fade {
  from { opacity: 0; }
  to   { opacity: 1; }
}
@keyframes review-mode-fade-out {
  from { opacity: 1; }
  to   { opacity: 0; }
}

/* Reduced motion: the layer swaps at once (hide() unmounts without waiting). */
@media (prefers-reduced-motion: reduce) {
  .review-mode,
  .review-mode--leaving,
  .review-mode--lite,
  .review-mode--lite.review-mode--leaving {
    animation: none;
  }
}
</style>
