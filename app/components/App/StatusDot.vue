<script setup lang="ts">
/** AppStatusDot — status as a coloured dot plus its word. No pill, no fill. */
defineProps<{
  tone: "neutral" | "good" | "warn" | "bad" | "info";
  label: string;
  /** Only for "live now"; still under reduced motion. */
  pulse?: boolean;
}>();
</script>

<template>
  <span class="app-status-dot type-meta" :data-tone="tone">
    <span class="app-status-dot__dot" :class="{ 'app-status-dot__dot--pulse': pulse }" aria-hidden="true" />
    <span>{{ label }}</span>
  </span>
</template>

<style scoped>
.app-status-dot {
  display: inline-flex;
  align-items: center;
  gap: 0.375rem;
  color: var(--theme-text-secondary);
  white-space: nowrap;
}
.app-status-dot__dot {
  width: 0.5rem;
  height: 0.5rem;
  flex-shrink: 0;
  border-radius: 50%;
  background: var(--theme-text-muted);
}
[data-tone="good"] .app-status-dot__dot {
  background: var(--success);
}
[data-tone="warn"] .app-status-dot__dot {
  background: var(--warning);
}
[data-tone="bad"] .app-status-dot__dot {
  background: var(--destructive);
}
[data-tone="info"] .app-status-dot__dot {
  background: var(--info);
}
.app-status-dot__dot--pulse {
  animation: app-status-dot-pulse 1.8s ease-in-out infinite;
}
@keyframes app-status-dot-pulse {
  50% {
    opacity: 0.35;
  }
}
@media (prefers-reduced-motion: reduce) {
  .app-status-dot__dot--pulse {
    animation: none;
  }
}
</style>
