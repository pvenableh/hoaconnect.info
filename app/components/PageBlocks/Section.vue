<!--
  A written block's band and section head (docs/spec-page-themes.md §2.1): the
  landing content section's own grid, with the number and category sticky beside
  the head and the block's content (the slot). `continues` keeps the band of the
  section above: no top border or padding, no label. Modern hides the number
  (landing.css, `.page-section__number`). The landing's FAQ and listings use it too.
-->
<script setup lang="ts">
const props = defineProps<{
  id?: string;
  head?: { number_label?: string; category?: string; title?: string; body?: string };
  alt?: boolean;
  continues?: boolean;
  /** Fade the head in with the landing's scroll reveal. */
  reveal?: boolean;
}>();
const hasLabel = computed(() => !props.continues && !!(props.head?.number_label || props.head?.category));
</script>

<template>
  <section
    :id="id"
    class="landing-section px-6 lg:px-16"
    :class="[alt ? 't-bg-alt page-band-alt' : 't-bg', continues ? 'pb-24 lg:pb-32' : 'py-24 lg:py-32 border-t t-border']"
  >
    <div class="max-w-6xl mx-auto grid grid-cols-1 lg:grid-cols-[200px_1fr] gap-8 lg:gap-16">
      <div v-if="hasLabel" class="landing-num-label flex flex-col gap-2" :class="reveal ? 'reveal' : ''">
        <span v-if="head?.number_label" class="page-section__number t-heading text-sm lg:text-[26px] lg:leading-6 t-text-accent">
          {{ head.number_label }}
        </span>
        <span v-if="head?.category" class="text-xs lg:text-sm lg:leading-3 tracking-wider uppercase t-text-tertiary">
          {{ head.category }}
        </span>
      </div>
      <div v-else class="hidden lg:block" />
      <div class="min-w-0">
        <h2 v-if="head?.title" class="landing-title mb-8" :class="reveal ? 'reveal' : ''">
          {{ head.title }}
        </h2>
        <p v-if="head?.body" class="text-[1.0625rem] leading-relaxed t-text-secondary mb-8 whitespace-pre-line" :class="reveal ? 'reveal' : ''">{{ head.body }}</p>
        <slot />
      </div>
    </div>
  </section>
</template>
