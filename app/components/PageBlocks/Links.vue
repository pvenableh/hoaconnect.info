<!--
  A section's or card's links (docs/spec-page-themes.md §2.2). The addresses
  passed `normalizeLinks`; a web address opens in a new tab, a path of this site
  stays here.
-->
<script setup lang="ts">
import type { LandingLink } from "#core/shared/utils/landing";

defineProps<{ links?: readonly LandingLink[] }>();
const external = (url: string) => /^https?:/i.test(url);
</script>

<template>
  <ul v-if="links?.length" class="flex flex-wrap gap-x-6 gap-y-2">
    <li v-for="(l, i) in links" :key="i" class="min-w-0">
      <NuxtLink v-if="l.url.startsWith('/')" :to="l.url" class="page-link">{{ l.label }}</NuxtLink>
      <a v-else :href="l.url" class="page-link" :target="external(l.url) ? '_blank' : undefined" :rel="external(l.url) ? 'noopener noreferrer' : undefined">{{ l.label }}</a>
    </li>
  </ul>
</template>
