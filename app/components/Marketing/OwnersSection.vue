<!-- For owners (plan §3.7): the copy beside a sample question, its answer and its sources. -->
<template>
  <section :id="copy.id" class="mk-owners border-t t-border t-bg">
    <div class="mk-owners-grid max-w-6xl mx-auto px-4 sm:px-6">
      <div>
        <p class="text-xs uppercase tracking-[0.22em] t-text-tertiary">
          {{ copy.eyebrow }}
        </p>
        <h2
          class="t-heading font-light tracking-tight leading-[1.1] mt-4 mb-5 text-[clamp(2rem,4.6vw,3.4rem)]"
        >
          {{ copy.headline }}
        </h2>
        <p class="t-body t-text-secondary max-w-[460px]">{{ copy.paragraph }}</p>
      </div>
      <MarketingAskScreen />
    </div>
  </section>
</template>

<script setup lang="ts">
import { MARKETING_OWNERS as copy } from "~/config/marketing-copy";
</script>

<style scoped>
.mk-owners {
  padding: 80px 0;
}
.mk-owners-grid {
  display: grid;
  grid-template-columns: minmax(0, 1fr);
  gap: 32px;
}
@media (min-width: 821px) {
  .mk-owners {
    padding: 96px 0;
  }
  .mk-owners-grid {
    grid-template-columns: minmax(0, 1fr) minmax(0, 1fr);
    gap: 56px;
    align-items: center;
  }
}
</style>
