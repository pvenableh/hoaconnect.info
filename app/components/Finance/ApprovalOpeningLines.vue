<!--
  FinanceApprovalOpeningLines — what an opening list asks, home by home, on the
  board's approval card (first-day balances, paid-ahead credits, balances
  brought forward from Past Years): home, owner, fund, owed (or the credit),
  fees and the list's note. A table at desktop; one line per row on a phone.
-->
<script setup lang="ts">
import type { OpeningBatchLine } from "#core/shared/money/opening-balances";
import { usd } from "#core/shared/money/opening";

const props = withDefaults(defineProps<{ lines: readonly OpeningBatchLine[]; compact?: boolean; max?: number }>(), { compact: false, max: 0 });
const phoneLayout = usePhoneLayout();
// Compact: always the list, as on a phone (a card on Review one by one is narrow).
const phone = computed(() => props.compact || phoneLayout.value);
// A card shows the first `max` homes and says how many more; the approval page shows them all.
const shown = computed(() => (props.max > 0 ? props.lines.slice(0, props.max) : props.lines));
const more = computed(() => props.lines.length - shown.value.length);
const credits = computed(() => props.lines.length > 0 && props.lines.every((l) => l.credit));
const anyFees = computed(() => props.lines.some((l) => l.feesCents > 0));
</script>

<template>
  <div v-if="lines.length" class="space-y-2" data-testid="approval-opening-lines">
    <h3 v-if="!compact" class="type-label t-text-muted">{{ credits ? "Credits" : "Balances" }}, home by home</h3>

    <ul v-if="phone" class="divide-y divide-black/[0.06] dark:divide-white/[0.08] text-sm">
      <li v-for="(l, i) in shown" :key="i" class="py-2 space-y-0.5">
        <div class="flex items-baseline justify-between gap-3">
          <span class="t-text font-medium">Unit {{ l.home }}<span v-if="l.owner" class="t-text-muted font-normal"> · {{ l.owner }}</span></span>
          <span class="tabular-nums t-text">{{ l.credit ? `−${usd(l.cents)}` : usd(l.cents) }}</span>
        </div>
        <p class="text-xs t-text-muted">
          {{ l.credit ? "Credit" : l.fund }}<template v-if="l.feesCents"> · {{ usd(l.feesCents) }} fees</template><template v-if="l.note"> · {{ l.note }}</template>
        </p>
      </li>
      <li v-if="more" class="pt-2 text-xs t-text-muted" data-testid="approval-opening-lines-more">And {{ more }} more {{ more === 1 ? "home" : "homes" }}: open the approval for them all.</li>
    </ul>

    <div v-else class="overflow-x-auto">
      <table class="w-full text-sm">
        <thead>
          <tr class="type-micro t-text-muted text-left">
            <th class="py-1.5 pr-3 font-normal">Home</th>
            <th class="py-1.5 pr-3 font-normal">Owner</th>
            <th v-if="!credits" class="py-1.5 pr-3 font-normal">Fund</th>
            <th class="py-1.5 pr-3 font-normal text-right">{{ credits ? "Credit" : "Owed" }}</th>
            <th v-if="anyFees" class="py-1.5 pr-3 font-normal text-right">Fees</th>
            <th class="py-1.5 font-normal">Note</th>
          </tr>
        </thead>
        <tbody class="divide-y divide-black/[0.06] dark:divide-white/[0.08]">
          <tr v-for="(l, i) in lines" :key="i" class="t-text">
            <td class="py-2 pr-3 align-top">{{ l.home }}</td>
            <td class="py-2 pr-3 align-top">{{ l.owner || "—" }}</td>
            <td v-if="!credits" class="py-2 pr-3 align-top">{{ l.credit ? "Credit" : l.fund }}</td>
            <td class="py-2 pr-3 align-top text-right tabular-nums">{{ l.credit ? `−${usd(l.cents)}` : usd(l.cents) }}</td>
            <td v-if="anyFees" class="py-2 pr-3 align-top text-right tabular-nums">{{ l.feesCents ? usd(l.feesCents) : "—" }}</td>
            <td class="py-2 align-top text-xs t-text-muted">{{ l.note || "" }}</td>
          </tr>
        </tbody>
      </table>
    </div>
  </div>
</template>
