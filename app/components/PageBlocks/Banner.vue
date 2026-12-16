<!--
  A page's opening banner (docs/spec-page-themes.md §2.3): the page's own title
  over its cover. With no cover, a tall type-only header. Modern sets it left,
  without the rule (landing.css, `.page-banner`).
-->
<script setup lang="ts">
defineProps<{ title: string; eyebrow?: string; tagline?: string; image?: string | null }>();
</script>

<template>
  <header class="page-banner relative flex items-center overflow-hidden px-6 lg:px-16 py-16" :class="image ? 'text-white' : 't-bg-alt t-text'" data-testid="page-banner">
    <template v-if="image">
      <img :src="image" alt="" class="absolute inset-0 size-full object-cover" fetchpriority="high" />
      <div class="absolute inset-0 bg-black/45" />
    </template>
    <div class="page-banner__inner relative w-full max-w-6xl mx-auto">
      <p v-if="eyebrow" class="landing-eyebrow mb-5" :class="image ? '!text-white/80' : ''">{{ eyebrow }}</p>
      <h1 class="page-banner__title landing-heading text-4xl sm:text-6xl break-words" :class="image ? '!text-white' : ''">{{ title }}</h1>
      <div class="page-banner__rule landing-rule mt-8" />
      <p v-if="tagline" class="page-banner__tagline t-heading italic text-lg sm:text-xl mt-6" :class="image ? 'text-white/90' : 't-text-secondary'">{{ tagline }}</p>
    </div>
  </header>
</template>
