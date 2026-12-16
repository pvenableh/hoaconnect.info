<script setup lang="ts">
// How a list looks, as one row of drawings. Native radios, so arrows, Space and
// a screen reader's "2 of 5" come with the browser.
import { LOOK_SWATCHES, type ListLookKind } from "#core/shared/landing/sketches";

withDefaults(defineProps<{ label?: string }>(), { label: "How the list looks" });
const model = defineModel<ListLookKind | string | null>();
const group = useId();
</script>

<template>
  <fieldset class="min-w-0">
    <legend class="mb-1.5 text-sm font-medium">{{ label }}</legend>
    <div class="grid grid-cols-5 gap-1.5">
      <label
        v-for="l in LOOK_SWATCHES"
        :key="l.look"
        class="flex min-h-[44px] min-w-0 cursor-pointer flex-col items-center gap-1 rounded-lg border p-1.5 transition-colors has-focus-visible:ring-2 has-focus-visible:ring-ring"
        :class="model === l.look ? 't-border-accent t-text-accent' : 't-border t-text-muted hover:t-bg-subtle'"
        :title="l.hint"
      >
        <input v-model="model" type="radio" class="sr-only" :name="group" :value="l.look" />
        <LandingBuilderSketch :kind="l.sketch" class="w-full max-w-20" />
        <span class="max-w-full truncate text-xs" :class="model === l.look ? 't-text' : ''">{{ l.label }}</span>
      </label>
    </div>
  </fieldset>
</template>
