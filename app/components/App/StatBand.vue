<!--
  AppStatBand — a page's stat cards, by width (plan §3.4, rule 2).

  From 640 px up it is only the grid the caller's classes describe (`class="grid
  gap-4 sm:grid-cols-2"`), every AppStatCard its own card, as before. Below 640 px
  the same children become ONE surface in a row of equal columns, at most 96 px
  tall: each figure keeps its number and name, loses its icon, description and
  box, and the row scrolls sideways when the figures do not fit. So a phone sees
  one strip, not four cards, and the list is on the first screen.

  Children are AppStatCard, or any element that carries `ios-card`.
-->
<script setup lang="ts">
// `fit`: the figures share the strip's width on a phone (equal columns, no sideways scroll)
// instead of each asking for 7rem. For a handful of short figures.
defineProps<{ fit?: boolean }>();
</script>

<template>
  <div class="stat-band ios-card" :class="{ 'stat-band--fit': fit }" role="group" aria-label="Summary">
    <slot />
  </div>
</template>

<style scoped>
@media (min-width: 640px) {
  /* The grid is the caller's; the band itself draws nothing. */
  .stat-band {
    background: none;
    box-shadow: none;
    border-radius: 0;
  }
  .stat-band:hover {
    box-shadow: none;
  }
}
@media (max-width: 639.98px) {
  .stat-band {
    display: grid;
    grid-auto-flow: column;
    grid-auto-columns: minmax(7rem, 1fr);
    gap: 0;
    max-height: 96px;
    padding: 0.625rem 0;
    overflow-x: auto;
    scrollbar-width: none;
  }
  .stat-band--fit {
    grid-auto-columns: minmax(0, 1fr);
  }
  .stat-band.stat-band--fit > :deep(*) {
    padding: 0 0.5rem;
  }
  .stat-band[data-phone-hidden] {
    display: none;
  }
  .stat-band::-webkit-scrollbar {
    display: none;
  }
  .stat-band > :deep(*) {
    min-width: 0;
    padding: 0 calc(var(--card-inset, 1rem) + 0.25rem);
    background: none;
    box-shadow: none;
    border-radius: 0;
  }
  .stat-band > :deep(* + *) {
    border-left: 0.5px solid color-mix(in srgb, var(--theme-border-primary) 70%, transparent);
  }
  .stat-band :deep(.stat-card__icon),
  .stat-band :deep(.stat-card__description),
  .stat-band :deep(.stat-card__trend) {
    display: none;
  }
  .stat-band :deep(.stat-card__value) {
    font-size: 1.25rem;
  }
}
</style>
