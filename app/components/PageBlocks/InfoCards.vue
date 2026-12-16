<!-- Info cards (docs/spec-page-themes.md §2.4): rooms, codes, how-tos. One column on phones. -->
<script setup lang="ts">
import type { PageInfoCardsBlock } from "#core/shared/pages/blocks";

defineProps<{ block: PageInfoCardsBlock }>();
const COLUMNS: Record<number, string> = { 1: "", 2: "sm:grid-cols-2", 3: "sm:grid-cols-2 lg:grid-cols-3" };
</script>

<template>
  <div v-if="block.items.length" class="grid grid-cols-1 gap-4" :class="COLUMNS[block.columns]">
    <div v-for="(item, i) in block.items" :key="i" class="page-card p-6 min-w-0 break-words">
      <p v-if="item.label" class="page-label text-xs tracking-[0.15em] uppercase t-text-accent mb-3">{{ item.label }}</p>
      <h3 v-if="item.title" class="landing-heading text-xl leading-snug mb-2">{{ item.title }}</h3>
      <p v-if="item.value" class="page-value t-heading text-3xl sm:text-4xl t-text my-3 pl-4">{{ item.value }}</p>
      <p v-if="item.text" class="text-sm leading-relaxed t-text-secondary whitespace-pre-line">{{ item.text }}</p>
      <PageBlocksLinks :links="item.links" class="mt-4 text-sm" />
    </div>
  </div>
</template>
