<!-- The page's opening: type on the plain ground, the same in both looks. No motion here (package M7). -->
<template>
  <header class="px-6 pt-28 pb-24 text-center t-bg">
    <div class="max-w-4xl mx-auto">
      <p class="text-xs uppercase tracking-[0.22em] t-text-tertiary">
        {{ MARKETING_HERO.eyebrow }}
      </p>
      <h1
        class="t-heading font-light tracking-tight leading-[1.05] mt-5 mb-6 text-[clamp(2.75rem,9vw,6.5rem)]"
      >
        {{ MARKETING_HERO.headline }}
      </h1>
      <p
        class="t-body t-text-secondary mx-auto mb-8 max-w-xl text-lg lg:text-xl leading-relaxed"
      >
        {{ MARKETING_HERO.line }}
      </p>
      <div class="flex flex-wrap justify-center gap-3">
        <AppButton @click="scrollToId(MARKETING_HERO.primary.target)">
          {{ MARKETING_HERO.primary.label }}
        </AppButton>
        <AppButton
          variant="outline"
          @click="scrollToId(MARKETING_HERO.secondary.target)"
        >
          {{ MARKETING_HERO.secondary.label }}
        </AppButton>
      </div>
    </div>
  </header>
</template>

<script setup lang="ts">
import { MARKETING_HERO } from "~/config/marketing-copy";

function scrollToId(id: string) {
  document.getElementById(id)?.scrollIntoView({ behavior: "smooth" });
}
</script>
