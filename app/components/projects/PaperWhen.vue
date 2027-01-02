<!-- PaperWhen: a day the paper gives, or one it counts from another ("30 days after signing"), worked out once that day is known. -->
<script setup lang="ts">
import type { PaperWhen } from "#core/shared/projects/from-paper";
import { afterWords, dayWords } from "./paper-wizard";

const props = defineProps<{ modelValue: PaperWhen | null; label: string; /** The day it comes to. */ comesTo?: string | null }>();
const emit = defineEmits<{ "update:modelValue": [value: PaperWhen | null] }>();

const words = computed(() => afterWords(props.modelValue));
const on = computed(() => (props.modelValue && "on" in props.modelValue ? props.modelValue.on : ""));
const MISSING = { signing: "the day it was signed", start: "the day work starts", finish: "the day work ends" } as const;
const missing = computed(() => (props.modelValue && "after" in props.modelValue ? MISSING[props.modelValue.after.from] : ""));
</script>

<template>
  <div v-if="words" class="flex min-h-[44px] flex-wrap items-center gap-x-3 gap-y-1 text-sm sm:min-h-10" data-testid="paper-after">
    <span class="t-text">{{ words }}<template v-if="comesTo">, {{ dayWords(comesTo) }}</template></span>
    <AppButton type="button" size="sm" variant="ghost" class="min-h-[44px] sm:min-h-0" :aria-label="`Set a date: ${label}`" @click="emit('update:modelValue', comesTo ? { on: comesTo } : null)">Set a Date</AppButton>
    <span v-if="!comesTo" class="type-meta w-full">Fill in {{ missing }} and we work this out.</span>
  </div>
  <DateInput v-else :model-value="on" :aria-label="label" role="group" class="h-[44px] sm:h-10" @update:model-value="(v: string) => emit('update:modelValue', v ? { on: v } : null)" />
</template>
