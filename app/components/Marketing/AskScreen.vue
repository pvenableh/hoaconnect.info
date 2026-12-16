<!-- Sample owner question with its answer and two sources. Made-up data (plan §5.4). -->
<template>
  <MarketingScreenFrame :label="screen.label">
    <p class="t-text-tertiary text-xs">{{ screen.asks }}</p>
    <p class="t-heading text-xl leading-snug mt-1.5 mb-3.5">{{ screen.question }}</p>
    <p class="t-text-secondary mb-3">{{ screen.answer }}</p>
    <div class="flex flex-wrap gap-2">
      <MarketingScreenTag v-for="source in screen.sources" :key="source">
        {{ source }}
      </MarketingScreenTag>
    </div>
  </MarketingScreenFrame>
</template>

<script setup lang="ts">
import { MARKETING_OWNERS } from "~/config/marketing-copy";

const screen = MARKETING_OWNERS.screen;
</script>
