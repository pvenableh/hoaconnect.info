<!--
  BalanceAmount — what an account or a fund holds, in dollars. Below zero it
  is red with a minus, so an overdrawn balance is never read as money held.
-->
<script setup lang="ts">
import { money } from "./bank";

const props = defineProps<{ amount: number | null | undefined }>();
/** Rounded first, so a fraction of a cent is not "−$0.00". */
const cents = computed(() => Math.round((props.amount ?? 0) * 100));
</script>

<template>
  <span class="tabular-nums" :class="{ 'text-destructive': cents < 0 }">{{ cents < 0 ? "−" : "" }}{{ money(Math.abs(cents) / 100) }}</span>
</template>
