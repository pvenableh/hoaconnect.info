<script setup lang="ts">
// The open app's pages as a plain grouped list ("floors"; calm shell P4b).
// Presentational: useCalmShell supplies the groups. Up and Down move between
// pages; Home and End jump.
import type { FloorGroup } from "#core/shared/nav/shell";
import { onListKeydown } from "#core/app/utils/list-keys";

defineProps<{
  /** The app's name, the list's heading. */
  title: string;
  groups: FloorGroup[];
  activeId?: string | null;
  /** Offer the collapse button (the desktop rail; a sheet has its own close). */
  collapsible?: boolean;
}>();
const emit = defineEmits<{ select: [id: string]; collapse: [] }>();
</script>

<template>
  <nav class="app-floors" :aria-label="`${title} pages`" data-app-floors @keydown="onListKeydown">
    <div class="app-floors__head">
      <h2 class="app-floors__title">{{ title }}</h2>
      <button
        v-if="collapsible"
        type="button"
        class="app-floors__collapse"
        aria-label="Hide page list"
        title="Hide page list"
        data-floors-collapse
        @click="emit('collapse')"
      >
        <Icon name="lucide:panel-left-close" class="size-4" aria-hidden="true" />
      </button>
    </div>
    <div v-for="group in groups" :key="group.id" :data-floor-group="group.id || undefined">
      <h3 v-if="group.label" class="app-floors__group">{{ group.label }}</h3>
      <ul>
        <li v-for="item in group.items" :key="item.id">
          <NuxtLink
            :to="item.to"
            class="app-floors__item"
            :class="{ 'app-floors__item--on': item.id === activeId }"
            :aria-current="item.id === activeId ? 'page' : undefined"
            :data-floor="item.id"
            @click="emit('select', item.id)"
          >
            <span class="truncate">{{ item.label }}</span>
            <template v-if="item.badge">
              <span class="app-floors__count" aria-hidden="true">{{ item.badge }}</span>
              <span class="sr-only">, {{ item.badge }} waiting</span>
            </template>
          </NuxtLink>
        </li>
      </ul>
    </div>
  </nav>
</template>

<style scoped>
.app-floors {
  width: var(--app-floors-w, 13rem);
  height: 100%;
  padding: 0.875rem 0.625rem calc(0.875rem + var(--safe-bottom));
  overflow-y: auto;
  border-right: 1px solid var(--border);
  background: var(--background);
}
.app-floors__head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 0.5rem;
  margin: 0 0.5rem 0.5rem;
}
.app-floors__title {
  font-size: 0.9375rem;
  font-weight: 600;
}
.app-floors__collapse {
  padding: 0.25rem;
  border-radius: 0.375rem;
  color: var(--muted-foreground);
}
.app-floors__collapse:hover {
  color: var(--foreground);
}
.app-floors__group {
  margin: 0.75rem 0.5rem 0.25rem;
  font-size: max(11px, 0.6875rem);
  letter-spacing: 0.07em;
  text-transform: uppercase;
  color: var(--muted-foreground);
}
.app-floors__item {
  display: flex;
  justify-content: space-between;
  gap: 0.5rem;
  padding: 0.375rem 0.5rem;
  border-radius: 0.375rem;
  font-size: 0.875rem;
  color: var(--muted-foreground);
}
.app-floors__item:hover {
  color: var(--foreground);
}
.app-floors__item:not(.app-floors__item--on):hover {
  background: color-mix(in srgb, var(--muted) 60%, transparent);
}
.app-floors__item--on {
  background: var(--muted);
  color: var(--foreground);
  font-weight: 600;
}
.app-floors__count {
  font-weight: 400;
}
/* A finger needs 44px; a pointer keeps the compact list. */
@media (pointer: coarse) {
  .app-floors__item {
    align-items: center;
    min-height: 44px;
  }
  .app-floors__collapse {
    display: grid;
    place-items: center;
    width: 44px;
    height: 44px;
  }
}
</style>
