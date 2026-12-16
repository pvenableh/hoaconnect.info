<!--
  PhoneLineHeader — the number, large, with Copy number, and its status line
  (docs/spec-phone-line.md §14.3, item 1).
-->
<script setup lang="ts">
import { toast } from "vue-sonner";
import { nextFirstWords } from "#core/app/composables/usePhoneLine";
import { isQuietNow } from "#core/shared/phone/hours";
import type { PhoneState } from "#core/shared/phone/types";

const props = defineProps<{ state: PhoneState; now?: Date }>();
const line = computed(() => props.state.line);

const status = computed(() => {
  if (props.state.usage?.blocked) return `Voicemail only until ${nextFirstWords(props.state.usage.month)}`;
  const l = line.value;
  if (l && isQuietNow(l.quiet, props.now ?? new Date(), l.quiet.timeZone)) return "Quiet hours: calls go to voicemail";
  return "Taking calls";
});

async function copy() {
  const n = line.value?.numberLabel;
  if (!n) return;
  try {
    await navigator.clipboard.writeText(n);
    toast.success("Number copied");
  } catch {
    toast.error("Couldn't copy the number. Select it and copy it by hand.");
  }
}
</script>

<template>
  <section class="space-y-2" aria-label="Your number" data-testid="phone-header">
    <p class="type-display t-text tabular-nums" data-testid="phone-number">{{ line?.numberLabel }}</p>
    <div class="flex flex-wrap items-center gap-x-4 gap-y-2">
      <AppStatusDot :tone="status === 'Taking calls' ? 'good' : 'warn'" :label="status" data-testid="phone-status" />
      <AppButton variant="outline" size="sm" data-testid="phone-copy" @click="copy">
        <Icon name="lucide:copy" class="size-4 mr-1.5" />
        Copy number
      </AppButton>
    </div>
  </section>
</template>
