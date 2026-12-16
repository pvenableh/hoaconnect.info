<script setup lang="ts">
// Kinds of section as drawings to pick from: the palette, and a section changing kind.
import type { SketchKind } from "#core/shared/landing/sketches";

defineProps<{
  kinds: readonly { kind: SketchKind; label: string; hint: string }[];
  current?: string;
  /** Kinds already on the page that can only be there once. */
  taken?: (kind: string) => boolean;
}>();
const emit = defineEmits<{ (e: "pick", kind: string): void }>();
</script>

<template>
  <div class="grid grid-cols-2 gap-2 sm:grid-cols-3">
    <!-- allow-raw-button: a picture tile in the section palette -->
    <!-- allow-shape: a picture tile in the section palette -->
    <button
      v-for="k in kinds"
      :key="k.kind"
      type="button"
      class="flex flex-col gap-2 rounded-lg border p-2.5 text-left transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
      :class="[current === k.kind ? 't-border-accent' : 't-border', taken?.(k.kind) ? 'cursor-default opacity-60' : 'hover:t-bg-subtle']"
      :disabled="taken?.(k.kind)"
      :aria-pressed="current ? current === k.kind : undefined"
      :data-kind="k.kind"
      @click="emit('pick', k.kind)"
    >
      <LandingBuilderSketch :kind="k.kind" class="w-full t-text" />
      <span class="min-w-0">
        <span class="block text-sm font-medium t-text">{{ k.label }}</span>
        <span class="block text-xs t-text-muted">{{ taken?.(k.kind) ? "Already on your page" : k.hint }}</span>
      </span>
    </button>
  </div>
</template>
