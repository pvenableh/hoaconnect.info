<!--
  GuideHint — one line beside a control, gone for good once "Got It" is pressed
  (docs/spec-guides.md §3.2). Sits after the control, wraps nothing.
  `variant="popover"` puts the line behind a ? button for tables and toolbars.
-->
<script setup lang="ts">
import { Popover, PopoverTrigger } from "@/components/ui/popover";

const props = withDefaults(defineProps<{ id: string; variant?: "line" | "popover" }>(), { variant: "line" });
const { hint, shown, gotIt } = useGuideHint(props.id);
</script>

<template>
  <template v-if="shown && hint">
    <Popover v-if="variant === 'popover'">
      <PopoverTrigger as-child>
        <AppButton type="button" variant="ghost" size="icon" aria-label="Tip" data-testid="guide-hint-button">
          <Icon name="lucide:circle-help" class="size-4" />
        </AppButton>
      </PopoverTrigger>
      <AppPopoverContent class="w-64">
        <p class="type-meta p-1">{{ hint.text }}</p>
        <AppButton type="button" variant="ghost" size="sm" data-testid="guide-got-it" @click="gotIt">Got It</AppButton>
      </AppPopoverContent>
    </Popover>
    <p v-else class="guide-hint type-meta" data-testid="guide-hint">
      <Icon name="lucide:lightbulb" class="size-4 shrink-0" />
      <span class="min-w-0 flex-1">{{ hint.text }}</span>
      <AppButton type="button" variant="ghost" size="sm" data-testid="guide-got-it" @click="gotIt">Got It</AppButton>
    </p>
  </template>
</template>

<style scoped>
.guide-hint {
  display: flex;
  align-items: center;
  gap: 0.5rem;
  margin-top: 0.375rem;
  color: var(--theme-text-muted);
  animation: guide-hint-in var(--motion-fade, 150ms) ease both;
}
@keyframes guide-hint-in {
  from { opacity: 0; }
  to   { opacity: 1; }
}
</style>
