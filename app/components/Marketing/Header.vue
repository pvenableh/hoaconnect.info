<!--
  The marketing header: brand, section links, the look switch, Sign in.
  Sticky over a reduced-opacity page ground with a hairline. Under 821px the
  section links go; the switch and Sign in stay. `sectionLinks` turns the links
  off for the other public pages that reuse this header.
-->
<template>
  <nav
    class="mk-header landing-blur-md sticky top-0 z-50 border-b t-border"
    aria-label="Main"
  >
    <div
      class="max-w-6xl mx-auto px-4 sm:px-6 h-[58px] flex items-center justify-between gap-4"
    >
      <NuxtLink
        to="/"
        class="mk-wordmark text-sm whitespace-nowrap t-text"
      >
        {{ MARKETING_HEADER.brand }}
      </NuxtLink>

      <div v-if="sectionLinks" class="mk-links items-center gap-6">
        <button
          v-for="link in MARKETING_HEADER.links"
          :key="link.target"
          type="button"
          class="mk-cap t-text-secondary hover:t-text transition-colors"
          @click="scrollToId(link.target)"
        >
          {{ link.label }}
        </button>
      </div>

      <div class="flex items-center gap-4 sm:gap-5">
        <MarketingLookSwitch />
        <a
          :href="loginUrl"
          class="mk-cap t-text border-b border-current pb-0.5"
        >
          {{ MARKETING_HEADER.signIn }}
        </a>
      </div>
    </div>
  </nav>
</template>

<script setup lang="ts">
import { MARKETING_HEADER } from "~/config/marketing-copy";

withDefaults(defineProps<{ sectionLinks?: boolean }>(), {
  sectionLinks: true,
});

const config = useRuntimeConfig();
const appUrl = (config.public.appUrl || "").replace(/\/$/, "");
const loginUrl = `${appUrl}/auth/login`;

function scrollToId(id: string) {
  document.getElementById(id)?.scrollIntoView({ behavior: "smooth" });
}
</script>

<style scoped>
.mk-header {
  background: color-mix(in srgb, var(--theme-bg-primary) 88%, transparent);
}
.mk-wordmark {
  text-transform: uppercase;
  letter-spacing: 0.32em;
}
.mk-cap {
  font-size: 11px;
  letter-spacing: 0.2em;
  text-transform: uppercase;
  white-space: nowrap;
}
.mk-links {
  display: none;
}
@media (min-width: 821px) {
  .mk-links {
    display: flex;
  }
}
</style>
