<!--
  Transfers — money moved between the community's own accounts, in Past Years
  (docs/spec-bank-history-import.md §5). Pairs are confirmed all at once; a
  transfer whose other statement is not up yet waits; one that names an account
  that is not here is added, or left out. The worksheet does the writing.
-->
<script setup lang="ts">
import { fdate, money } from "~/components/Bank/bank";
import { toCents, type PastRow, type YearAnswer } from "./past-years";
import { leaveOutGroups, transfersOf, transfersWord, unknownText, type Unknown } from "./answer-list";

const props = defineProps<{
  rows: PastRow[];
  accounts: YearAnswer["accounts"];
  saving?: boolean;
  /** May add an account. */
  canAdd?: boolean;
  serverError?: string;
}>();
const emit = defineEmits<{
  /** One side of each pair. */
  confirm: [rowIds: string[]];
  "leave-out": [groups: Array<{ rowIds: string[]; note: string }>];
  "add-account": [last4: string];
}>();

const found = computed(() => transfersOf(props.rows, props.accounts));
const pairs = computed(() => found.value.pairs);
const total = computed(() => pairs.value.reduce((s, p) => s + toCents(p.amount), 0) / 100);
const waiting = computed(() => found.value.waiting);
const unknown = computed(() => found.value.unknown);
const leaveOut = (g: Unknown) => emit("leave-out", leaveOutGroups(g));
const shown = ref(false);
</script>

<template>
  <section v-if="pairs.length || waiting.length || unknown.length" class="ios-card p-4 space-y-4" data-testid="transfers">
    <div v-if="pairs.length" class="space-y-2" data-testid="transfer-pairs">
      <h3 class="text-sm font-medium t-text">Moved between your accounts</h3>
      <p class="text-sm t-text-muted tabular-nums">{{ transfersWord(pairs.length) }}, {{ money(total) }}. Each one left one account and reached another.</p>
      <div class="flex flex-wrap gap-2">
        <AppButton size="sm" :saving="saving" data-testid="transfers-confirm" @click="emit('confirm', pairs.map((p) => p.id))">Confirm All {{ pairs.length.toLocaleString("en-US") }}</AppButton>
        <AppButton size="sm" variant="ghost" :aria-expanded="shown" @click="shown = !shown">{{ shown ? "Hide Them" : "Show Them" }}</AppButton>
      </div>
      <ul v-if="shown" class="divide-y rounded-xl border text-sm tabular-nums" data-testid="transfer-list">
        <li v-for="p in pairs" :key="p.id" class="flex flex-wrap items-center gap-x-3 px-3 py-2">
          <span class="t-text-muted">{{ fdate(p.date) }}</span>
          <span class="min-w-0 flex-1 t-text">{{ p.from }} to {{ p.to }}</span>
          <span class="t-text">{{ money(p.amount) }}</span>
        </li>
      </ul>
    </div>
    <p v-for="w in waiting" :key="w.id" class="text-sm t-text-muted" data-testid="transfers-waiting">
      {{ transfersWord(w.count) }} {{ w.count === 1 ? "is" : "are" }} waiting for the statement of {{ w.label }}.
    </p>
    <div v-for="g in unknown" :key="g.last4" class="space-y-2" :data-unknown="g.last4">
      <p class="text-sm t-text">{{ unknownText(g) }}</p>
      <div class="flex flex-wrap gap-2">
        <AppButton v-if="canAdd" size="sm" variant="outline" @click="emit('add-account', g.last4)">Add That Account</AppButton>
        <AppButton size="sm" variant="ghost" :disabled="saving" @click="leaveOut(g)">Leave It Out</AppButton>
      </div>
    </div>
    <p v-if="serverError" role="alert" class="text-sm text-destructive">{{ serverError }}</p>
  </section>
</template>
