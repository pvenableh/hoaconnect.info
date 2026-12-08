<!--
  A comparison table (docs/spec-page-themes.md §2.6): it scrolls inside itself,
  with the row names pinned. A tone tints the cell's own words, never alone.
-->
<script setup lang="ts">
import type { CompareTone, PageCompareBlock } from "#core/shared/pages/blocks";

defineProps<{ block: PageCompareBlock }>();
const TONES: Record<CompareTone, string> = { none: "", good: "page-chip--tone bg-success/15", warn: "page-chip--tone bg-warning/20", bad: "page-chip--tone bg-destructive/15" };
</script>

<template>
  <div v-if="block.columns.length >= 2 && block.rows.length">
    <div class="overflow-x-auto border-y t-border">
      <table class="w-full border-collapse text-sm">
        <thead>
          <tr class="border-b t-border">
            <th class="page-sticky" scope="col"><span class="sr-only">{{ block.title || "Item" }}</span></th>
            <th v-for="(c, i) in block.columns" :key="i" scope="col" class="px-3 py-3 text-left text-xs tracking-wider uppercase t-text-tertiary min-w-32">{{ c }}</th>
          </tr>
        </thead>
        <tbody>
          <tr v-for="(row, r) in block.rows" :key="r" class="border-b t-border last:border-b-0">
            <th scope="row" class="page-sticky py-3 pr-3 text-left font-medium t-text w-40 min-w-32">{{ row.label }}</th>
            <td v-for="(cell, i) in row.cells" :key="i" class="px-3 py-3 t-text-secondary align-top">
              <span :class="TONES[cell.tone]">{{ cell.text }}</span>
            </td>
          </tr>
        </tbody>
      </table>
    </div>
    <p v-if="block.footnote" class="mt-3 text-xs t-text-tertiary whitespace-pre-line">{{ block.footnote }}</p>
  </div>
</template>
