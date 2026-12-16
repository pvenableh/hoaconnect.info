<!-- The page's foot: the wordmark, the links the header no longer carries, and the copyright line. -->
<template>
  <footer class="border-t t-border t-bg py-8">
    <div class="max-w-6xl mx-auto px-4 sm:px-6 flex flex-col items-center gap-4 text-center">
      <NuxtLink
        to="/"
        class="mk-wordmark text-sm whitespace-nowrap t-text"
      >
        {{ copy.brand }}
      </NuxtLink>
      <nav aria-label="Footer" class="flex flex-wrap justify-center gap-x-6 gap-y-2">
        <NuxtLink
          v-for="link in copy.links"
          :key="link.to"
          :to="link.to"
          class="text-sm t-text-secondary hover:t-text transition-colors"
        >
          {{ link.label }}
        </NuxtLink>
        <a :href="loginUrl" class="text-sm t-text-secondary hover:t-text transition-colors">
          {{ copy.signIn }}
        </a>
      </nav>
      <p class="text-sm t-text-tertiary">
        &copy; {{ new Date().getFullYear() }} {{ copy.brand }} · {{ copy.tagline }}
      </p>
    </div>
  </footer>
</template>

<script setup lang="ts">
import { MARKETING_FOOTER as copy } from "~/config/marketing-copy";

const config = useRuntimeConfig();
const loginUrl = `${(config.public.appUrl || "").replace(/\/$/, "")}/auth/login`;
</script>

<style scoped>
/* The name as the brand mark: capitals, tracked out, the body face. The DOM text stays "HOA Connect". */
.mk-wordmark {
  text-transform: uppercase;
  letter-spacing: 0.32em;
}
</style>
