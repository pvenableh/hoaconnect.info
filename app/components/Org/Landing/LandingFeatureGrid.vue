<!--
  One list inside a landing section, in one of five looks, faithful to
  1033lenox.com:
    • list    — icon + text rows (Design); at 1 column, hairline rows (Secure).
    • bullets — accent dot + text; at 1 column 16px with more air (Investment),
                otherwise compact columns (Amenities).
    • cards   — icon + bold title + text in a soft card (Shape What's Next).
    • tiles   — centered icon over a label + sub-label (All New).
    • ruled   — a white panel, a hairline under each item (Capital Improvements).
  The column count arrives worked out (`resolvedListColumns`). Token-driven, so
  classic, luxury and modern all render right.
-->
<template>
  <div class="my-8" :class="look === 'ruled' ? 'reveal landing-ruled p-6' : ''">
    <p
      v-if="list.heading"
      class="landing-subtitle landing-subtitle--small mb-4"
      :class="look === 'ruled' ? '' : 'reveal'"
    >
      {{ list.heading }}
    </p>

    <div class="grid" :class="gridClass">
      <!-- LIST -->
      <template v-if="look === 'list'">
        <div
          v-for="(f, i) in items"
          :key="i"
          class="reveal flex gap-4"
          :class="[
            spanClass(f, i),
            columns === 1 ? 'py-4 border-b t-border-divider' : '',
            // A one-line row centres on its icon; columns, and a row with its
            // own title, hang from the top.
            f.title || columns > 1 ? 'items-start' : 'items-center',
          ]"
        >
          <span v-if="f.icon" class="landing-icon-disc shrink-0 flex t-text-accent-tertiary">
            <Icon :name="f.icon" :class="columns === 1 ? 'w-5 h-5' : 'w-6 h-6'" />
          </span>
          <div class="min-w-0">
            <p v-if="f.title" class="text-[0.95rem] font-medium t-text mb-0.5">{{ f.title }}</p>
            <p class="text-[0.9375rem] leading-relaxed t-text-secondary">{{ f.text }}</p>
          </div>
        </div>
      </template>

      <!-- BULLETS -->
      <template v-else-if="look === 'bullets'">
        <div
          v-for="(f, i) in items"
          :key="i"
          class="reveal flex"
          :class="[spanClass(f, i), columns === 1 ? 'items-start gap-6.5' : 'items-center gap-4 py-3']"
        >
          <span class="landing-round w-1.5 h-1.5 rounded-full t-bg-accent shrink-0" :class="columns === 1 ? 'mt-2' : ''" />
          <span class="min-w-0 t-text-secondary" :class="columns === 1 ? 'text-base' : 'text-[0.9375rem]'">{{ line(f) }}</span>
        </div>
      </template>

      <!-- RULED -->
      <template v-else-if="look === 'ruled'">
        <span
          v-for="(f, i) in items"
          :key="i"
          class="min-w-0 py-2 border-b t-border-divider text-[0.9375rem] t-text-secondary"
          :class="spanClass(f, i)"
        >{{ line(f) }}</span>
      </template>

      <!-- CARDS -->
      <template v-else-if="look === 'cards'">
        <div v-for="(f, i) in items" :key="i" class="reveal landing-panel p-6" :class="spanClass(f, i)">
          <div class="flex items-start gap-4">
            <span v-if="f.icon" class="shrink-0 t-text-accent-tertiary"><Icon :name="f.icon" class="w-8 h-8" /></span>
            <div class="min-w-0">
              <p v-if="f.title" class="text-sm font-medium t-text mb-2">{{ f.title }}</p>
              <p class="text-[0.875rem] leading-relaxed t-text-secondary">{{ f.text }}</p>
            </div>
          </div>
        </div>
      </template>

      <!-- TILES -->
      <template v-else>
        <div
          v-for="(f, i) in items"
          :key="i"
          class="reveal landing-tile flex flex-col items-center justify-center text-center p-3"
          :class="f.wide ? 'col-span-full py-8' : 'aspect-square'"
        >
          <span v-if="f.icon" class="landing-icon-disc mb-2 t-text-muted"><Icon :name="f.icon" class="w-6 h-6" /></span>
          <p v-if="f.title" class="text-[10px] tracking-wide uppercase t-text-tertiary font-medium">{{ f.title }}</p>
          <p class="text-[9px] t-text-muted leading-snug">{{ f.text }}</p>
        </div>
      </template>
    </div>
  </div>
</template>

<script setup lang="ts">
import { lastItemSpans, type LandingFeature, type LandingList, type ListLook } from "#core/shared/utils/landing";

const props = defineProps<{
  list: LandingList;
  columns: number;
}>();

const look = computed(() => props.list.look);
const items = computed(() => (props.list.items || []).filter((f) => f?.text || f?.title));

/** The one-line looks have no room for a separate title, so it leads the line. */
const line = (f: LandingFeature) => [f.title, f.text].filter(Boolean).join(" · ");

const lastSpans = computed(() => lastItemSpans(look.value, items.value, props.columns));
const spanClass = (f: LandingFeature, i: number) =>
  f.wide || (lastSpans.value && i === items.value.length - 1) ? "sm:col-span-full" : "";

// Static column classes so Tailwind keeps them; gap varies by look.
const COLS: Record<number, string> = {
  1: "grid-cols-1",
  2: "grid-cols-1 sm:grid-cols-2",
  3: "grid-cols-2 sm:grid-cols-3",
  4: "grid-cols-2 sm:grid-cols-4",
};
const GAP: Record<ListLook, string> = {
  list: "gap-6",
  bullets: "gap-x-8 gap-y-1",
  cards: "gap-6",
  tiles: "gap-4",
  ruled: "gap-x-8 gap-y-2",
};
const gridClass = computed(() => {
  const cols = COLS[props.columns] || COLS[2];
  // Hairline rows carry their own padding, so no gap between them.
  if (look.value === "list" && props.columns === 1) return cols;
  if (look.value === "bullets" && props.columns === 1) return `${cols} gap-4`;
  // One or two tiles stay tile-sized rather than growing to fill the column.
  if (look.value === "tiles" && props.columns < 3) return "grid-cols-2 max-w-md gap-4";
  return `${cols} ${GAP[look.value] || "gap-6"}`;
});
</script>
