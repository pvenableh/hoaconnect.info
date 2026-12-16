<!--
  Frequently-asked questions — admin-curated Q&A (settings.landing.faq).
  Editorial accordion built on native <details>/<summary> (keyboard + a11y for
  free), in the numbered shell like any other section. Hides when empty.
-->
<template>
  <component :is="bare ? 'div' : PageBlocksSection" v-if="items.length" v-bind="shell">
    <div class="reveal">
      <details v-for="(f, i) in items" :key="i" class="landing-faq group border-b t-border-divider">
        <summary class="flex items-center justify-between gap-4 cursor-pointer list-none py-5 select-none">
          <!-- Sans, not the display serif: a serif here reads as another heading
               and makes the list harder to scan. -->
          <span class="text-[0.9375rem] font-medium t-text">{{ f.question }}</span>
          <Icon
            name="lucide:chevron-down"
            class="shrink-0 w-5 h-5 t-text-tertiary transition-transform duration-200 group-open:rotate-180"
          />
        </summary>
        <p class="text-[0.9375rem] leading-relaxed t-text-secondary pb-5 whitespace-pre-line">{{ f.answer }}</p>
      </details>
    </div>
  </component>
</template>

<script setup lang="ts">
import type { LandingBlock, LandingFaqItem } from "#core/shared/utils/landing";
import PageBlocksSection from "~/components/PageBlocks/Section.vue";

const props = defineProps<{
  items: LandingFaqItem[];
  /** The block itself, so the section can carry a label and title. */
  block?: LandingBlock;
  /** Its place in the page's numbered sequence. */
  number?: string;
  alt?: boolean;
  /** The questions only: a page draws its own section head around them. */
  bare?: boolean;
}>();

const shell = computed(() =>
  props.bare
    ? {}
    : {
        id: "faq",
        alt: props.alt,
        reveal: true,
        head: {
          number_label: props.number,
          category: props.block?.category || "FAQ",
          title: props.block?.title || "Frequently Asked",
        },
      }
);
</script>

<style scoped>
/* Hide the default disclosure triangle across engines. */
.landing-faq summary::-webkit-details-marker {
  display: none;
}
.landing-faq summary::marker {
  content: "";
}
</style>
