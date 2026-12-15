<!--
  TransferKindChoice — what the money of a transfer is (K-1,
  docs/plan-payments-easy.md §15): the receiving fund's own money on its way
  to its bank, or new money for it. The form that shows it picks the likely one.
-->
<script setup lang="ts">
import { transferKindLabel, type TransferKind } from "#core/shared/funds/bank-move";

defineProps<{ from: string; to: string }>();
const kind = defineModel<TransferKind>({ required: true });
const name = useId();
</script>

<template>
  <fieldset class="space-y-2" data-testid="transfer-kind">
    <legend class="text-sm font-medium t-text">What is this money?</legend>
    <label class="flex items-start gap-2 text-sm t-text">
      <input v-model="kind" type="radio" :name="name" value="bank_move" class="mt-1" />
      <span>{{ transferKindLabel("bank_move", to) }}<span class="block t-text-muted">{{ from }}'s bank was holding it. No fund balance changes.</span></span>
    </label>
    <label class="flex items-start gap-2 text-sm t-text">
      <input v-model="kind" type="radio" :name="name" value="fund_move" class="mt-1" />
      <span>{{ transferKindLabel("fund_move", to) }}<span class="block t-text-muted">{{ to }}'s balance goes up and {{ from }}'s goes down.</span></span>
    </label>
  </fieldset>
</template>
