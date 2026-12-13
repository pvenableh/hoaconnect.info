<!--
  Amount — a total in Past Years that opens its rows (plan rule 5). A figure
  with no rows is plain text.
-->
<script setup lang="ts">
import { centsMoney } from "~/components/Bank/bank";
import type { Figure } from "#core/shared/bank/past-summary";

/** `unsigned`: the amount without its sign, where the words already say which way ("paid out"). */
const props = defineProps<{ figure: Figure; title: string; empty?: string; unsigned?: boolean }>();
const emit = defineEmits<{ open: [{ title: string; figure: Figure }] }>();
const text = computed(() => (props.figure.rows.length ? centsMoney(props.unsigned ? Math.abs(props.figure.cents) : props.figure.cents) : (props.empty ?? centsMoney(0))));
</script>

<template>
  <AppButton
    v-if="figure.rows.length"
    variant="link"
    size="sm"
    class="h-auto min-h-6 p-0 tabular-nums"
    :aria-label="`${title}: ${text}. Show its rows.`"
    data-testid="amount"
    @click="emit('open', { title, figure })"
  >
    {{ text }}
  </AppButton>
  <span v-else class="tabular-nums t-text-muted">{{ text }}</span>
</template>
