<!--
  PayeeGroups — the queue's payee groups (docs/spec-bank-learner.md §7), shared
  by Money › Bank's feed and the Past Years worksheet: money-out rows that wait
  with one payee and one suggestion, said in plain words with the reason and
  one Confirm. A group the memory is sure of is ticked; "Confirm ticked" records
  every ticked group. The screen sends the rows the person saw; the server
  writes only the ones still waiting. Rows can still be answered one by one.
-->
<script setup lang="ts">
import { expenseCategoryLabel } from "#core/shared/finance/categories";
import { money } from "./bank";

export interface QueueGroup {
  /** What the screen sends back and keys the group by. */
  id: string;
  key: string;
  label: string;
  category: string;
  vendor?: string | null;
  fund?: string | null;
  count: number;
  total: number;
  reason: string | null;
  strong: boolean;
  rowIds: string[];
}

const props = defineProps<{ groups: QueueGroup[]; saving: { is: (key?: string) => boolean }; canAct: boolean }>();
const emit = defineEmits<{ confirm: [groups: QueueGroup[]] }>();

/** Ticked by default when strong; the person's own ticks win after that. */
const ticks = reactive<Record<string, boolean>>({});
const isTicked = (g: QueueGroup) => ticks[g.id] ?? g.strong;
const ticked = computed(() => props.groups.filter(isTicked));
const rowsWord = (n: number) => (n === 1 ? "1 payment" : `${n} payments`);
</script>

<template>
  <section v-if="groups.length" class="space-y-3" aria-labelledby="queue-groups-title" data-testid="payee-groups">
    <div class="flex flex-wrap items-center justify-between gap-2">
      <div>
        <h3 id="queue-groups-title" class="text-sm font-medium t-text">Same payee, same answer</h3>
        <p class="text-xs t-text-muted">Payments to one payee that were recorded the same way before. Confirm a group to record them all.</p>
      </div>
      <AppButton v-if="canAct && ticked.length > 1" size="sm" :saving="saving.is('ticked')" :disabled="saving.is('ticked')" data-testid="payee-groups-confirm-ticked" @click="emit('confirm', ticked)">
        Confirm {{ ticked.length }} Ticked Groups
      </AppButton>
    </div>
    <ul class="divide-y rounded-xl border">
      <li v-for="g in groups" :key="g.id" class="flex items-start gap-3 p-3" :data-group="g.id">
        <!-- A 44 px touch target around the 16 px box, for a phone. -->
        <label v-if="canAct" :for="`group-${g.id}`" class="-m-2.5 flex size-11 shrink-0 cursor-pointer items-center justify-center">
          <input
            :id="`group-${g.id}`"
            type="checkbox"
            class="size-4 accent-primary"
            :checked="isTicked(g)"
            :disabled="saving.is(g.id) || saving.is('ticked')"
            :aria-label="`Include ${g.label}`"
            @change="ticks[g.id] = ($event.target as HTMLInputElement).checked"
          />
        </label>
        <div class="min-w-0 flex-1 space-y-0.5">
          <p class="text-sm font-medium t-text truncate">{{ g.label }}</p>
          <p class="text-xs t-text-muted tabular-nums">{{ rowsWord(g.count) }} · {{ money(Math.abs(g.total)) }} · {{ expenseCategoryLabel(g.category) }}</p>
          <p v-if="g.reason" class="text-xs t-text-muted">{{ g.reason }}</p>
        </div>
        <AppButton v-if="canAct" size="sm" variant="outline" :saving="saving.is(g.id)" :disabled="saving.is(g.id) || saving.is('ticked')" @click="emit('confirm', [g])">Confirm</AppButton>
      </li>
    </ul>
  </section>
</template>
