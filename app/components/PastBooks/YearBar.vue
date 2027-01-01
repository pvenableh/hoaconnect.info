<!--
  YearBar — one line above a past year (docs/plan-past-years-simpler.md,
  change 5): the year and how much of it is left to do. A closed year and one
  owners see part of say so under it; only a closed year has Reopen Year.
  Close Year and the downloads are in Summary (YearTools).
-->
<script setup lang="ts">
import { fdate } from "~/components/Bank/bank";
import { monthSpans } from "#core/shared/bank/past-sharing";
import { toDoCount, type YearAnswer, type YearsAnswer } from "./past-years";

const props = defineProps<{
  years: YearsAnswer["years"];
  chosen: number | null;
  data: YearAnswer;
  orgId: string;
  helper: boolean;
  /** The months owners see that have rows. */
  sharedSeen: string[];
  sharedSpan: string | null;
  reread: () => Promise<unknown>;
}>();
const emit = defineEmits<{ choose: [year: number] }>();

const closed = computed(() => props.data.state === "closed");
const reference = computed(() => props.data.source === "reference_ledger");
const toDo = computed(() => toDoCount(props.data.rows));
/** A closed year or earlier records with nothing left has no count to give. */
const counted = computed(() => props.data.rows.length > 0 && (toDo.value > 0 || (!closed.value && !reference.value)));
const number = (n: number) => n.toLocaleString("en-US");
const choose = (event: Event) => emit("choose", Number((event.target as HTMLSelectElement).value));
</script>

<template>
  <div class="space-y-2" data-testid="year-bar">
    <div class="flex flex-wrap items-center gap-x-3 gap-y-1">
      <select :value="chosen ?? ''" class="px-3 py-2 border rounded-md bg-background text-sm" aria-label="Year" data-testid="year-picker" @change="choose">
        <option v-for="y in years" :key="y.year" :value="y.year">{{ y.source === "reference_ledger" ? `${y.year} · earlier records` : y.year }}</option>
      </select>
      <p v-if="counted" class="text-sm t-text tabular-nums" data-testid="to-do">{{ number(toDo) }} of {{ number(data.rows.length) }} to do</p>
    </div>

    <div v-if="closed" class="flex flex-wrap items-center gap-x-3 gap-y-1">
      <p class="text-sm t-text" data-testid="year-closed">
        {{ ["Closed", data.closedAt ? fdate(data.closedAt) : null, data.closedBy ? `by ${data.closedBy}` : null].filter(Boolean).join(" ") }}. It is read only.
      </p>
      <PastBooksYearClose
        v-if="!reference && !helper"
        :org-id="orgId"
        :year="data.year"
        closed
        :can-close="data.canUpload"
        :is-admin="!!data.canReopen"
        :reread="reread"
        :shared-span="sharedSpan"
      />
    </div>

    <p v-if="sharedSeen.length" class="text-sm t-text-muted" data-testid="year-shared">Owners see {{ monthSpans(sharedSeen) }}. Rows already labelled there are read only; a row with no label yet can be labelled once. Shorten the sharing to change the rest.</p>
  </div>
</template>
