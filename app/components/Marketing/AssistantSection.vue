<!-- The assistant section (plan §3.6): a headline, the scripted demo, and three points, on the page's secondary ground. -->
<template>
  <section :id="copy.id" class="mk-assistant border-t t-border t-bg-alt">
    <div class="max-w-6xl mx-auto px-4 sm:px-6">
      <div class="text-center max-w-[680px] mx-auto mb-12">
        <p class="text-xs uppercase tracking-[0.22em] t-text-tertiary">
          {{ copy.eyebrow }}
        </p>
        <h2
          class="t-heading font-light tracking-tight leading-[1.1] mt-4 mb-5 text-[clamp(2.25rem,5.6vw,4.25rem)]"
        >
          <template v-for="(line, i) in copy.headline" :key="line">
            <br v-if="i" />{{ line }}
          </template>
        </h2>
        <p class="t-body t-text-secondary">{{ copy.paragraph }}</p>
      </div>

      <MarketingAssistantDemo
        class="max-w-[720px] mx-auto"
        :memory-receipt="memoryReceipt"
        :free-mark="freeMark"
        :waiting-count="waitingCount"
        :skip-label="skipLabel"
      />

      <div class="grid gap-8 md:grid-cols-3 max-w-[920px] mx-auto mt-14">
        <div v-for="p in copy.points" :key="p.title">
          <h3 class="t-heading text-2xl font-light mb-2">{{ p.title }}</h3>
          <p class="text-base t-text-secondary">{{ p.text }}</p>
        </div>
      </div>
    </div>
  </section>
</template>

<script setup lang="ts">
import { MARKETING_ASSISTANT as copy } from "~/config/marketing-copy";

// Each switches on one part of the demo that waits on docs/plan-ai-companion.md.
withDefaults(
  defineProps<{
    memoryReceipt?: boolean;
    freeMark?: boolean;
    waitingCount?: boolean;
    skipLabel?: boolean;
  }>(),
  { memoryReceipt: false, freeMark: false, waitingCount: false, skipLabel: false }
);
</script>

<style scoped>
.mk-assistant {
  padding: 80px 0;
}
@media (min-width: 821px) {
  .mk-assistant {
    padding: 110px 0;
  }
}
</style>
