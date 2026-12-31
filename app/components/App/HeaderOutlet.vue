<script setup lang="ts">
/**
 * AppHeaderOutlet — the workspace's ONE page title (Earnest's AppHeaderOutlet).
 *
 * Mounted once by layouts/auth.vue, above `<main>` and outside `<slot />`, so it
 * survives every route change. `<AppPageHeader>` (in the page) only registers
 * the title into usePageTitle and teleports its `#actions` / `#meta` here.
 *
 * ── Why the text swaps by CLASS and not by <Transition> ──────────────────
 * `mode="out-in"` on a keyed `<h1>` would take the heading out of the DOM for
 * the length of the leave — the blurb under it would jump up into its place,
 * and the Nav's collapse measurement would lose its target mid-scroll. So the
 * nodes stay mounted and only their text and a phase class change: out short
 * and upward on the exit curve, in from below on the spring (the motion
 * module's tokens; reduced motion swaps instantly).
 *
 * ── Three states ─────────────────────────────────────────────────────────
 *   shown      the large title, eyebrow and blurb, on the page's column.
 *   collapsed  scrolled under the chrome: the Nav's centre carries a compact
 *              copy and grows its hairline. This block keeps its box (it is
 *              already off-screen; removing it would yank the page) and fades.
 *   hidden     no page registered a title: `display: none`, but the teleport
 *              targets stay in the DOM so a page can still reach them.
 *
 * The assistant's mark (ai/SummonMark.vue) rides on the title's line, one per
 * page and only for staff who can use it, so it is on every page that has a title.
 *
 * Everything state-dependent waits for mount — see the SSR note in
 * usePageTitle. The DOM structure does not: `#app-header-actions` and
 * `#app-header-meta` must exist when a page's Teleport reaches for them.
 */
import { DURATION, prefersReducedMotion } from "#core/shared/motion";

/** The calm shell below 1024px: the title opens the app's page list (P4c). */
defineProps<{ titleMenu?: boolean }>();
const emit = defineEmits<{ titleMenu: [] }>();

const { pageTitle, collapsed, hasOutlet, visible, watchForStaleTitle } = usePageTitle();
const stopStaleWatch = watchForStaleTitle();

// Tell AppPageHeader a shell is listening, so it registers instead of rendering
// itself inline. For the lifetime of the shell.
hasOutlet.value = true;
onBeforeUnmount(() => {
  hasOutlet.value = false;
  stopStaleWatch();
});

// Matches PageContainer's width (published by it on mount) so the title sits
// on the same column as the content under it — as the SubNav already does.
const { pageWide } = usePageWidth();

const mounted = ref(false);
onMounted(() => {
  mounted.value = true;
});

/* ── The animated text ──────────────────────────────────────────────────
 * `shown*` lags the registered value by one out-then-in beat. */
const shownTitle = ref(pageTitle.value.title);
const shownBlurb = ref(pageTitle.value.blurb);
const shownKicker = ref(pageTitle.value.kicker);
const phase = ref<"idle" | "out" | "in">("idle");
let timers: ReturnType<typeof setTimeout>[] = [];

function clearTimers() {
  timers.forEach(clearTimeout);
  timers = [];
}

function assign() {
  shownTitle.value = pageTitle.value.title;
  shownBlurb.value = pageTitle.value.blurb;
  shownKicker.value = pageTitle.value.kicker;
}

watch(
  () => [pageTitle.value.title, pageTitle.value.blurb, pageTitle.value.kicker, visible.value],
  () => {
    clearTimers();
    // Nothing to animate between: first paint, no title, or less motion asked for.
    if (!import.meta.client || prefersReducedMotion() || !shownTitle.value || !visible.value) {
      assign();
      phase.value = "idle";
      return;
    }
    if (
      pageTitle.value.title === shownTitle.value &&
      pageTitle.value.blurb === shownBlurb.value &&
      pageTitle.value.kicker === shownKicker.value
    ) {
      return;
    }
    phase.value = "out";
    timers.push(
      setTimeout(() => {
        assign();
        phase.value = "in";
        timers.push(setTimeout(() => (phase.value = "idle"), DURATION.panel));
      }, DURATION.fast)
    );
  },
  { immediate: true }
);
onBeforeUnmount(clearTimers);

const phaseClass = computed(() => `is-${phase.value}`);
</script>

<template>
  <div
    id="app-header-outlet"
    class="page-title mx-auto w-full px-4 sm:px-6"
    :class="[
      pageWide ? 'max-w-7xl' : 'max-w-6xl',
      {
        'page-title--hidden': !mounted || !visible,
        'page-title--collapsed': mounted && collapsed,
      },
    ]"
    data-page-title-outlet
  >
    <!-- No back link here: a page's back target is the top bar's leading
         capsule (App/Nav.vue), so it never pushes the title down on arrival. -->
    <div class="page-title__row">
      <div class="page-title__text">
        <p v-if="mounted && shownKicker" class="type-micro page-title__kicker" :class="phaseClass">
          {{ shownKicker }}
        </p>
        <!-- The assistant's mark sits on the title's line, so it never takes a place among the page's own actions. -->
        <div class="page-title__headline">
        <!-- A page's #lead slot (its status dot) teleports in here. -->
        <div id="app-header-lead" class="page-title__lead" />
        <h1 class="type-display" :class="phaseClass" data-page-title-heading>
          <!-- allow-raw-button: the page title itself, in the heading's own type -->
          <button
            v-if="mounted && titleMenu && shownTitle"
            type="button"
            class="page-title__menu"
            aria-haspopup="dialog"
            data-title-menu
            @click="emit('titleMenu')"
          >
            {{ shownTitle }}
            <Icon name="lucide:chevron-down" class="page-title__menu-icon" aria-hidden="true" />
          </button>
          <template v-else>{{ mounted ? shownTitle : "" }}</template>
        </h1>
        <!-- A page's #after-title slot (a small mark that belongs to the title) teleports in here. -->
        <div id="app-header-after" class="page-title__after" />
        <AiSummonMark v-if="mounted && shownTitle" :page="shownTitle" />
        </div>
        <p v-if="mounted && shownBlurb" class="type-body page-title__blurb" :class="phaseClass">
          {{ shownBlurb }}
        </p>
        <!-- A page's #meta slot teleports in here. -->
        <div id="app-header-meta" class="page-title__meta" />
      </div>

      <!-- A page's #actions slot teleports in here. Rendered unconditionally so
           the target exists before any page reaches for it. -->
      <div id="app-header-actions" class="page-title__actions" />
    </div>
  </div>
</template>

<style scoped>
/* The same box AppPageHeader draws inline inside PageContainer — 1.5rem above
   the title (the container's own top padding); the container under the outlet
   supplies the 1.5rem below — so the hand-off on a cold load does not move it. */
.page-title {
  padding-top: 1.5rem;
  transition:
    opacity var(--motion-base, 240ms) var(--spring),
    transform var(--motion-panel, 460ms) var(--spring),
    width 400ms var(--spring),
    translate 400ms var(--spring);
  transform-origin: left top;
}
/* A docked inspector (--inspector-pad) takes the window's right edge, so the
   title centres in the column that is left, the same column the page below
   uses (the layout's .app-main pads by the same amount). The box is the column
   less the inspector, capped at its max width; `translate` moves it left by half
   the inspector, so its centre is the column's centre. `translate` is its own
   property, so the title's transform animations are untouched. */
.page-title.page-title {
  width: calc(100% - var(--inspector-pad, 0px));
  translate: calc(var(--inspector-pad, 0px) / -2) 0;
}
.page-title--hidden {
  display: none;
}
/* Scrolled under the chrome: the Nav carries the title now. The block keeps
   its box and only fades. */
.page-title--collapsed {
  opacity: 0;
  transform: translateY(-8px) scale(0.98);
  pointer-events: none;
}

.page-title__row {
  display: flex;
  flex-wrap: wrap;
  align-items: flex-end;
  justify-content: space-between;
  gap: 1rem;
}
.page-title__text {
  min-width: 0;
}
.page-title__headline {
  display: flex;
  align-items: center;
  gap: 0.5rem;
}
.page-title__headline > h1 {
  min-width: 0;
}
.page-title__menu {
  display: inline-flex;
  align-items: center;
  gap: 0.375rem;
  min-height: 44px;
  font: inherit;
  letter-spacing: inherit;
  text-align: left;
}
.page-title__menu-icon {
  flex: none;
  width: 1.125rem;
  height: 1.125rem;
  color: var(--theme-text-muted);
}
.page-title__kicker {
  margin-bottom: 0.25rem;
}
.page-title__blurb {
  margin-top: 0.25rem;
  max-width: 60ch;
}
.page-title__lead {
  display: flex;
  flex: none;
}
.page-title__after {
  display: flex;
  flex: none;
}
.page-title__lead:empty,
.page-title__after:empty,
.page-title__meta:empty,
.page-title__actions:empty {
  display: none;
}
.page-title__actions {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 0.5rem;
}

/* Below 640 px the actions never leave the viewport (plan §3.4, rule 1): they take
   the full width under the title, wrap, and the primary one (the last, by the
   header's own convention) fills its own row. A button's label truncates rather
   than pushing the row wider. */
@media (max-width: 639.98px) {
  .page-title__row {
    flex-direction: column;
    align-items: stretch;
    gap: 0.75rem;
  }
  /* The blurb is a second line under the title; a phone's first screen is for the list. */
  .page-title__blurb {
    display: none;
  }
  .page-title__actions {
    width: 100%;
  }
  .page-title__actions > :deep(*) {
    flex: 1 1 calc(50% - 0.25rem);
    min-width: 0;
    max-width: 100%;
  }
  .page-title__actions :deep(button) {
    width: 100%;
  }
  .page-title__actions > :deep(*:last-child) {
    flex-basis: 100%;
  }
  /* A More menu shares the primary's row: it keeps its own width, the primary takes the rest.
     `~`, not `+`: desktop-only buttons (hidden here) may sit between the two. */
  .page-title__actions > :deep([data-header-more]) {
    flex: 0 0 auto;
    width: auto;
  }
  .page-title__actions > :deep([data-header-more] ~ *:last-child) {
    flex: 1 1 0;
    min-width: 8rem;
  }
  .page-title__actions :deep(button) {
    min-height: 44px;
  }
  /* A split button keeps its chevron: the main part takes the row, the chevron its own width. */
  .page-title__actions > :deep([data-split-button]) {
    flex: 1 1 0;
    min-width: 8rem;
    display: flex;
  }
  .page-title__actions :deep([data-split-button] button) {
    width: auto;
  }
  .page-title__actions :deep([data-split-button] .split-button__main) {
    flex: 1 1 auto;
    min-width: 0;
  }
  .page-title__actions :deep([data-split-button] .split-button__chevron) {
    flex: 0 0 auto;
    min-width: 44px;
  }
  .page-title__actions :deep([data-header-more] button),
  .page-title__actions :deep(button[data-header-more]) {
    min-width: 44px;
  }
  /* Only a ⋯ to show: it ends the title's own line instead of taking a row below
     it. The text column steps out of the way (`display: contents`) so the facts
     under the title keep the full width. */
  .page-title__row:has(> .page-title__actions > [data-header-more]:only-child) {
    display: grid;
    grid-template-columns: minmax(0, 1fr) auto;
    align-items: center;
    gap: 0 0.5rem;
  }
  .page-title__row:has(> .page-title__actions > [data-header-more]:only-child) > .page-title__text {
    display: contents;
  }
  .page-title__row:has(> .page-title__actions > [data-header-more]:only-child) > .page-title__text > * {
    grid-column: 1 / -1;
  }
  .page-title__row:has(> .page-title__actions > [data-header-more]:only-child) > .page-title__text > .page-title__headline {
    grid-column: 1;
    grid-row: 2;
  }
  .page-title__row:has(> .page-title__actions > [data-header-more]:only-child) > .page-title__text > .page-title__meta {
    grid-row: 3;
  }
  .page-title__row:has(> .page-title__actions > [data-header-more]:only-child) > .page-title__actions {
    grid-column: 2;
    grid-row: 2;
    width: auto;
  }
  /* The assistant's mark ends the line, beside the ⋯: a pair of circles. */
  .page-title__headline > h1 {
    margin-right: auto;
  }
  /* A mark after the title stays beside it; the space opens after the mark instead. */
  .page-title__headline:has(> .page-title__after:not(:empty)) > h1 {
    margin-right: 0;
  }
  .page-title__after {
    margin-right: auto;
  }
}

/* The swap. Out is short, upward and accelerating (the exit curve); in is
   longer, from below, on the spring — the same curve the page slide and the
   SubNav thumb run, so a title change reads as part of one motion. */
.is-out {
  opacity: 0;
  transform: translateY(-6px);
  transition:
    opacity var(--motion-fast, 160ms) var(--ease-exit),
    transform var(--motion-fast, 160ms) var(--ease-exit);
}
.is-in {
  animation: page-title-in var(--motion-panel, 460ms) var(--spring);
}
@keyframes page-title-in {
  from {
    opacity: 0;
    transform: translateY(10px);
  }
  to {
    opacity: 1;
    transform: none;
  }
}

@media (prefers-reduced-motion: reduce) {
  .page-title,
  .is-out {
    transition: none;
  }
  .is-in {
    animation: none;
  }
  .page-title--collapsed {
    transform: none;
  }
}
</style>
