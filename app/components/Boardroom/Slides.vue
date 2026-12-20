<script setup lang="ts">
/**
 * The TL;DR strip — the briefing's takeaways as slides.
 *
 * `points` arrives already split off the prose by `splitTldr()` on the server,
 * so there is no parsing here: each entry is one self-contained takeaway, ten
 * words or fewer, written to be read verbatim.
 *
 * The strip doubles as the presenter's pointer in a live meeting. Clicking a
 * slide moves everybody's room along, which is why `current` is a prop rather
 * than local state — the server owns where the room is looking.
 */
const props = defineProps<{
  points: string[];
  current?: number;
  /** A live meeting the caller is presenting: slides become clickable. */
  interactive?: boolean;
  /** The strip's heading; a meeting's agenda reads "On the agenda". */
  heading?: string;
  /** A word under a slide, by its place ("Motion" for a board motion's agenda line); null for none. */
  marks?: Array<string | null>;
}>();

const emit = defineEmits<{ (e: "select", index: number): void }>();

const has = computed(() => (props.points || []).length > 0);
</script>

<template>
  <section v-if="has" aria-label="Takeaways">
    <h2 class="t-overline mb-2">{{ heading || "The short version" }}</h2>
    <ol class="grid gap-2 sm:grid-cols-2 lg:grid-cols-3">
      <li v-for="(p, i) in points" :key="i">
        <component
          :is="interactive ? 'button' : 'div'"
          :type="interactive ? 'button' : undefined"
          class="w-full h-full text-left ios-card p-3.5 flex items-start gap-3"
          :class="[
            interactive ? 'ios-press cursor-pointer' : '',
            current === i ? 't-border-accent ring-1 ring-[var(--theme-accent)]' : '',
          ]"
          @click="interactive ? emit('select', i) : undefined"
        >
          <span
            class="w-6 h-6 rounded-full t-bg-accent text-primary-foreground text-xs font-semibold flex items-center justify-center shrink-0 tabular-nums"
            aria-hidden="true"
          >{{ i + 1 }}</span>
          <span class="text-sm t-text leading-snug">
            {{ p }}
            <span v-if="marks?.[i]" class="mt-1 flex items-center gap-1 type-meta" data-testid="boardroom-slide-mark">
              <Icon name="i-lucide-gavel" class="size-3.5" aria-hidden="true" />
              {{ marks[i] }}
            </span>
          </span>
        </component>
      </li>
    </ol>
  </section>
</template>
