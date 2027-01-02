<!-- PaperMoney: an amount typed the way a person writes it, "$12,500". Hands back a number, null, or NaN for what is not one. -->
<script setup lang="ts">
import { amountOf } from "./paper-wizard";

const props = defineProps<{ modelValue: number | null; inputId?: string; label?: string; placeholder?: string }>();
const emit = defineEmits<{ "update:modelValue": [value: number | null] }>();

const shown = (n: number | null) => (n === null || Number.isNaN(n) ? "" : n.toLocaleString("en-US", { maximumFractionDigits: 2 }));
const text = ref(shown(props.modelValue));
// Only a change from outside rewrites the box: what is being typed stays as typed.
watch(
  () => props.modelValue,
  (n) => {
    if (!Object.is(n, amountOf(text.value))) text.value = shown(n);
  },
);
function typed(value: string | number) {
  text.value = String(value);
  emit("update:modelValue", amountOf(text.value));
}
</script>

<template>
  <AppInput :id="inputId" :model-value="text" inputmode="decimal" autocomplete="off" :aria-label="label" :placeholder="placeholder ?? '$0.00'" class="min-h-[44px] sm:min-h-0" @update:model-value="typed" />
</template>
