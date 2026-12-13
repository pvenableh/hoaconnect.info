<!--
  FigureSheet — the rows behind one total, with each row's part. Tapping a row
  opens it on the Rows tab, where a relabel moves the total.
-->
<script setup lang="ts">
import { centsMoney, fdate } from "~/components/Bank/bank";
import type { OpenFigure, ReportAnswer } from "./past-years";

const props = defineProps<{ shown: OpenFigure | null; rows: ReportAnswer["rows"] }>();
const emit = defineEmits<{ close: []; open: [string] }>();

const list = computed(() =>
  (props.shown?.figure.rows ?? [])
    .map((r) => ({ ...r, row: props.rows[r.id] }))
    .filter((r) => r.row)
    .sort((a, b) => a.row!.date.localeCompare(b.row!.date)),
);
const Sheet = resolveComponent("AppBottomSheet");
</script>

<template>
  <component
    :is="Sheet"
    :open="!!shown"
    :title="shown?.title ?? ''"
    :description="shown ? `${centsMoney(shown.figure.cents)} from ${list.length} ${list.length === 1 ? 'row' : 'rows'}` : ''"
    :confirm-discard="false"
    @update:open="(v: boolean) => !v && emit('close')"
  >
    <ul class="divide-y" data-testid="figure-rows">
      <li v-for="r in list" :key="r.id">
        <!-- allow-raw-button: a full-width list row, not a button shape -->
        <button type="button" class="w-full flex items-baseline justify-between gap-3 py-2 min-h-11 text-left" data-testid="figure-row" @click="emit('open', r.id)">
          <span class="min-w-0">
            <span class="block text-sm t-text truncate">{{ r.row!.name }}</span>
            <span class="block type-meta t-text-muted">{{ fdate(r.row!.date) }}<template v-if="r.cents !== r.row!.cents"> · of {{ centsMoney(r.row!.cents) }}</template></span>
          </span>
          <span class="shrink-0 text-sm tabular-nums t-text">{{ centsMoney(r.cents) }}</span>
        </button>
      </li>
    </ul>
  </component>
</template>
