<script setup lang="ts">
// The words a built-in section opens with, when it has any of its own: its
// label beside the section, its title, and (for sale only) words and a closing line.
import type { LandingBlock } from "#core/shared/utils/landing";

const props = withDefaults(
  defineProps<{ block: LandingBlock; title?: boolean; words?: boolean; labelPlaceholder?: string; titlePlaceholder?: string }>(),
  { title: false, words: false, labelPlaceholder: "Availability", titlePlaceholder: "" }
);
// Edited in place, through a local handle.
const b = computed(() => props.block);
const id = useId();
</script>

<template>
  <div class="space-y-3">
    <div class="space-y-1.5">
      <Label :for="`${id}-label`">Label</Label>
      <AppInput :id="`${id}-label`" v-model="b.category" :placeholder="labelPlaceholder" />
      <p class="text-xs t-text-muted">A word or two beside the section. Its number follows the order.</p>
    </div>
    <div v-if="title" class="space-y-1.5">
      <Label :for="`${id}-title`">Title</Label>
      <AppInput :id="`${id}-title`" v-model="b.title" :placeholder="titlePlaceholder" />
    </div>
    <template v-if="words">
      <div class="space-y-1.5">
        <Label :for="`${id}-body`">Words</Label>
        <AppTextarea :id="`${id}-body`" v-model="b.body" rows="2" placeholder="See what is on the market in the building." />
      </div>
      <div class="space-y-1.5">
        <Label :for="`${id}-tagline`">Closing line</Label>
        <AppInput :id="`${id}-tagline`" v-model="b.tagline" placeholder="Your new home may be here." />
      </div>
    </template>
  </div>
</template>
