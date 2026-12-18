<!--
  A page's opening banner (docs/spec-page-themes.md §2.3): the page's own title
  over its cover, with the way back to the community's site above it and the
  page's intro under the tagline. With no cover, a tall type-only header.
  Modern sets it left and low on the photo, without the rule (landing.css,
  `.page-banner`).
-->
<script setup lang="ts">
defineProps<{ title: string; eyebrow?: string; tagline?: string; image?: string | null; intro?: string | null; back?: { to: string; label: string } | null }>();
</script>

<template>
  <header class="page-banner relative flex items-center overflow-hidden px-6 lg:px-16 py-16" :class="image ? 'text-white' : 't-bg-alt t-text'" data-testid="page-banner">
    <template v-if="image">
      <img :src="image" alt="" class="absolute inset-0 size-full object-cover" fetchpriority="high" />
      <div class="page-banner__scrim absolute inset-0" />
    </template>
    <NuxtLink
      v-if="back"
      :to="back.to"
      class="page-banner__back landing-eyebrow absolute top-6 left-6 lg:left-16 z-10 inline-flex items-center gap-2 transition-opacity hover:opacity-100"
      :class="image ? '!text-white/80' : ''"
    >
      <Icon name="lucide:arrow-left" class="size-3.5" aria-hidden="true" />
      {{ back.label }}
    </NuxtLink>
    <div class="page-banner__inner relative w-full max-w-6xl mx-auto">
      <p v-if="eyebrow" class="landing-eyebrow mb-5" :class="image ? '!text-white/80' : ''">{{ eyebrow }}</p>
      <h1 class="page-banner__title landing-heading text-4xl sm:text-6xl break-words" :class="image ? '!text-white' : ''">{{ title }}</h1>
      <div class="page-banner__rule landing-rule mt-8" />
      <p v-if="tagline" class="page-banner__tagline t-heading italic text-lg sm:text-xl mt-6" :class="image ? 'text-white/90' : 't-text-secondary'">{{ tagline }}</p>
      <p v-if="intro" class="page-banner__intro landing-lede text-base sm:text-lg mt-4 max-w-xl whitespace-pre-line" :class="image ? '!text-white/85' : ''">{{ intro }}</p>
    </div>
  </header>
</template>
