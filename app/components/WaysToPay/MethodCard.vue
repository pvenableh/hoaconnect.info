<!-- One way to pay: a switch, a sentence, its fee, and what is missing when it is on. -->
<script setup lang="ts">
defineProps<{
  name: string;
  sentence: string;
  fee: string;
  on: boolean;
  problem?: string | null;
  disabled?: boolean;
  /** Offers Edit Details (admins). */
  editable?: boolean;
}>();
const emit = defineEmits<{ toggle: [on: boolean]; edit: [] }>();
</script>

<template>
  <li class="ios-card p-4 space-y-2" data-testid="ways-method">
    <div class="flex items-start justify-between gap-3">
      <div class="space-y-0.5">
        <p class="font-medium">{{ name }}</p>
        <p class="type-meta">{{ sentence }}</p>
        <p class="type-meta">{{ fee }}</p>
      </div>
      <AppSwitch :model-value="on" :disabled="disabled" :aria-label="`Offer ${name}`" @update:model-value="(v: boolean) => emit('toggle', v)" />
    </div>
    <p v-if="on && problem" role="status" class="text-sm text-destructive" data-testid="ways-problem">{{ problem }} Members don't see this yet.</p>
    <AppButton v-if="editable" type="button" variant="link" size="sm" class="h-auto p-0" @click="emit('edit')">Edit Details</AppButton>
  </li>
</template>
