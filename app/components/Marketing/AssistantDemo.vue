<!--
  The assistant's demo (plan §3.6): scripted, no server call, no model. The
  request types itself, two action cards fade in (opacity only, nothing moves),
  and Approve, Edit and Reject respond. A decided card shows its outcome with
  Undo. It plays once when 40% in view; Play Again replays it. With reduced
  motion everything is simply there. The three props each switch on one part
  that waits on docs/plan-ai-companion.md; off, the part is absent.
-->
<template>
  <div
    ref="root"
    class="mk-demo t-card border t-border overflow-hidden text-left"
    role="group"
    :aria-label="demo.label"
  >
    <div
      class="flex items-center justify-between gap-3 px-4 py-3 border-b t-border text-sm t-text-tertiary"
    >
      <span>{{ demo.bar }}</span>
      <span class="inline-flex items-center gap-2">
        <span v-if="waitingCount">{{ waitingText }}</span>
        <span
          class="inline-flex items-center justify-center size-7 rounded-full border t-border-accent t-heading text-sm t-text"
          aria-hidden="true"
          >{{ demo.mark }}</span
        >
      </span>
    </div>

    <div class="mk-body flex flex-col gap-3 p-4">
      <div
        class="self-end max-w-[80%] min-h-10 px-4 py-2 rounded-2xl t-bg-subtle text-base"
        aria-hidden="true"
      >
        {{ typed }}
      </div>
      <!-- The request is announced once, when it is complete, not per letter. -->
      <span class="sr-only" aria-live="polite">{{ announced }}</span>

      <div
        v-for="(card, i) in demo.cards"
        :key="card.title"
        class="mk-card border t-border p-4"
        :class="{ 'mk-in': i < shown }"
        :inert="i >= shown"
        :aria-hidden="i >= shown"
      >
        <h3 class="text-base font-semibold t-text">{{ card.title }}</h3>
        <p class="text-sm t-text-secondary mt-1">{{ card.body }}</p>
        <div class="flex flex-wrap items-center gap-2 mt-3" aria-live="polite">
          <template v-if="!decisions[i]">
            <AppButton size="sm" @click="decide(i, 'approve')">
              {{ demo.approve }}
            </AppButton>
            <AppButton size="sm" variant="outline" @click="decide(i, 'edit')">
              {{ demo.edit }}
            </AppButton>
            <AppButton size="sm" variant="outline" @click="decide(i, 'reject')">
              {{ skipLabel ? demo.skip : demo.reject }}
            </AppButton>
          </template>
          <span v-else class="text-sm t-text-secondary">
            {{ outcome(i) }}
            <button type="button" class="mk-link" @click="undo(i)">
              {{ demo.undo }}
            </button>
          </span>
        </div>
      </div>

      <Transition name="mk-fade">
        <p
          v-if="memoryReceipt && receiptOn"
          class="mk-receipt text-sm t-text-secondary border-l-2 t-border-accent py-1 pl-3"
        >
          <template v-if="forgotten">{{ demo.forgotten }}</template>
          <template v-else>
            {{ demo.receipt }}
            <button type="button" class="mk-link" @click="forgotten = true">
              {{ demo.undo }}
            </button>
          </template>
        </p>
      </Transition>
    </div>

    <div
      class="flex flex-wrap items-center justify-between gap-3 px-4 py-3 border-t t-border text-sm t-text-tertiary"
    >
      <span>
        <template v-if="freeMark">{{ demo.free }}</template>
      </span>
      <AppButton size="sm" variant="outline" @click="play">
        {{ demo.playAgain }}
      </AppButton>
    </div>
  </div>
</template>

<script setup lang="ts">
import { MARKETING_ASSISTANT_DEMO as demo } from "~/config/marketing-copy";

type Decision = "approve" | "edit" | "reject";

const props = withDefaults(
  defineProps<{
    /** The "Remembered for the board" receipt after the first approval. Waits on the companion plan (C5). */
    memoryReceipt?: boolean;
    /** The "Free · from your records" mark in the foot (C6). */
    freeMark?: boolean;
    /** The "N steps waiting" count beside the mark (C7). */
    waitingCount?: boolean;
    /** The reject button reads "Skip" instead of "Reject" (C2). */
    skipLabel?: boolean;
  }>(),
  { memoryReceipt: false, freeMark: false, waitingCount: false, skipLabel: false }
);

const root = ref<HTMLElement | null>(null);
const typed = ref("");
const announced = ref("");
const shown = ref(0);
const decisions = ref<(Decision | null)[]>(demo.cards.map(() => null));
const forgotten = ref(false);

const waiting = computed(
  () => decisions.value.filter((d, i) => i < shown.value && !d).length
);
const waitingText = computed(() =>
  waiting.value === 0
    ? demo.nothingWaiting
    : waiting.value === 1
      ? demo.oneWaiting
      : demo.manyWaiting(waiting.value)
);
const receiptOn = computed(() => decisions.value[0] === "approve");

function outcome(i: number) {
  const d = decisions.value[i];
  if (d === "approve") return demo.cards[i]!.approved;
  if (d === "edit") return demo.edited;
  return props.skipLabel ? demo.skipped : demo.rejected;
}
function decide(i: number, d: Decision) {
  decisions.value[i] = d;
}
function undo(i: number) {
  decisions.value[i] = null;
  if (i === 0) forgotten.value = false;
}

let timers: ReturnType<typeof setTimeout>[] = [];
let observer: IntersectionObserver | null = null;
const reduced = () =>
  window.matchMedia("(prefers-reduced-motion: reduce)").matches;

function later(fn: () => void, ms: number) {
  timers.push(setTimeout(fn, ms));
}
function reset() {
  timers.forEach(clearTimeout);
  timers = [];
  typed.value = "";
  announced.value = "";
  shown.value = 0;
  forgotten.value = false;
  decisions.value = demo.cards.map(() => null);
}
function play() {
  reset();
  if (reduced()) {
    typed.value = announced.value = demo.request;
    shown.value = demo.cards.length;
    return;
  }
  const step = 35;
  [...demo.request].forEach((_, i) =>
    later(() => (typed.value = demo.request.slice(0, i + 1)), step * i)
  );
  const t = step * demo.request.length;
  later(() => (announced.value = demo.request), t);
  later(() => (shown.value = 1), t + 500);
  later(() => (shown.value = 2), t + 950);
}

onMounted(() => {
  if (reduced()) {
    play();
    return;
  }
  observer = new IntersectionObserver(
    (entries) => {
      if (entries[0]?.isIntersecting) {
        observer?.disconnect();
        play();
      }
    },
    { threshold: 0.4 }
  );
  if (root.value) observer.observe(root.value);
});
onBeforeUnmount(() => {
  observer?.disconnect();
  timers.forEach(clearTimeout);
});
</script>

<style scoped>
.mk-body {
  min-height: 340px;
}
.mk-card {
  opacity: 0;
  transition: opacity 0.35s;
}
.mk-card.mk-in {
  opacity: 1;
}
.mk-link {
  margin-left: 0.5rem;
  text-decoration: underline;
  text-underline-offset: 3px;
  color: inherit;
  border-radius: 2px;
}
.mk-link:focus-visible {
  outline: 2px solid currentColor;
  outline-offset: 2px;
}
.mk-fade-enter-active,
.mk-fade-leave-active {
  transition: opacity 0.35s;
}
.mk-fade-enter-from,
.mk-fade-leave-to {
  opacity: 0;
}
@media (prefers-reduced-motion: reduce) {
  .mk-card,
  .mk-fade-enter-active,
  .mk-fade-leave-active {
    transition: none;
  }
}
</style>
