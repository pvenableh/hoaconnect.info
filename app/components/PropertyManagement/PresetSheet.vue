<!--
  PropertyManagementPresetSheet — a manager's grants set all at once, on a
  phone (docs/plan-ux-rollout.md W11.5, 2.9 "Settings": a field group edits in
  a sheet). The desk keeps its row of preset buttons. Choose one, then Apply;
  the page writes it through the recorded grants route.
-->
<script setup lang="ts">
import { GRANT_PRESETS } from "#core/shared/transition/grants";

const props = defineProps<{ name: string; current: string | null; busy?: boolean }>();
const emit = defineEmits<{ apply: [key: string] }>();
const open = defineModel<boolean>("open", { default: false });

const choice = ref<string | null>(null);
watch(open, (o) => {
  if (o) choice.value = props.current;
});
</script>

<template>
  <AppBottomSheet v-model:open="open" title="Set all at once" :description="`What ${name} can do.`" :detents="['large']" :confirm-discard="false">
    <form id="manager-preset-form" class="space-y-2 py-2" data-testid="manager-preset-sheet" @submit.prevent="choice && emit('apply', choice)">
      <!-- allow-raw-button: a radio card (one of the presets), a choice rather than an action -->
        <!-- allow-shape: a radio card, not a button shape -->
      <button
        v-for="p in GRANT_PRESETS"
        :key="p.key"
        type="button"
        class="w-full flex items-start gap-3 rounded-xl border p-3 text-left"
        :class="choice === p.key ? 'border-primary bg-primary/10' : 't-border'"
        :aria-pressed="choice === p.key"
        :data-preset="p.key"
        @click="choice = p.key"
      >
        <span class="h-4 w-4 mt-0.5 rounded-full border-2 shrink-0 grid place-items-center" :class="choice === p.key ? 'border-primary' : 't-border'">
          <span v-if="choice === p.key" class="h-2 w-2 rounded-full bg-primary" />
        </span>
        <span class="min-w-0">
          <span class="block text-sm font-medium t-text">{{ p.label }}</span>
          <span class="block text-xs t-text-muted">{{ p.description }}</span>
        </span>
      </button>
    </form>
    <template #footer>
      <AppButton type="button" variant="outline" @click="open = false">Cancel</AppButton>
      <AppButton type="submit" form="manager-preset-form" :disabled="busy || !choice || choice === current" data-testid="manager-preset-apply">
        {{ busy ? "Applying…" : "Apply" }}
      </AppButton>
    </template>
  </AppBottomSheet>
</template>
