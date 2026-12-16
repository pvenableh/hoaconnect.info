<!--
  Frequently-asked questions — admin-curated Q&A (settings.landing.faq).
  Editorial accordion built on native <details>/<summary> (keyboard + a11y for
  free). On classic and luxury it is a numbered section like any other ("09 /
  FAQ"); modern keeps a centred head. Hides when empty.
-->
<template>
  <component
    :is="bare ? 'div' : numbered ? PageBlocksSection : 'section'"
    v-if="items.length"
    v-bind="shell"
  >
    <div v-if="centred" class="reveal text-center max-w-3xl mx-auto mb-14">
      <p class="landing-eyebrow mb-5">{{ block?.category || "Questions" }}</p>
      <h2 class="landing-title">{{ title }}</h2>
      <div class="landing-rule mx-auto mt-8" />
    </div>

    <div :class="bare ? '' : centred ? 'reveal max-w-3xl mx-auto' : 'reveal'">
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
  /** Editorial themes (classic/luxury) draw the numbered shell; modern does not. */
  numbered?: boolean;
  alt?: boolean;
  /** The questions only: a page draws its own section head around them. */
  bare?: boolean;
}>();

const centred = computed(() => !props.bare && !props.numbered);
const title = computed(() => props.block?.title || "Frequently Asked");
const shell = computed(() => {
  if (props.bare) return {};
  if (!props.numbered)
    return {
      id: "faq",
      class: ["landing-section px-6 py-24 sm:py-36 border-t t-border", props.alt ? "t-bg-alt" : "t-bg"],
    };
  return {
    id: "faq",
    alt: props.alt,
    reveal: true,
    head: { number_label: props.number, category: props.block?.category || "FAQ", title: title.value },
  };
});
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
