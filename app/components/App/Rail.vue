<script setup lang="ts">
// The calm shell's slim rail: one link per app, Setup at the foot (calm shell
// P4b, plan §2 concept A). Presentational: useCalmShell supplies the items.
// Up and Down move between apps; Home and End jump.
import type { RailItem } from "#core/shared/nav/shell";
import type { NavAppId } from "#core/shared/nav/registry";
import { onListKeydown } from "#core/app/utils/list-keys";

const props = defineProps<{
  items: RailItem[];
  activeId?: NavAppId | null;
  /** The page list is collapsed: choosing an app opens it. */
  collapsed?: boolean;
}>();
const emit = defineEmits<{ select: [id: NavAppId]; expand: [] }>();

const main = computed(() => props.items.filter((i) => !i.foot));
const foot = computed(() => props.items.filter((i) => i.foot));
</script>

<template>
  <nav class="app-rail" aria-label="Apps" data-app-rail @keydown="onListKeydown">
    <ul v-for="(group, g) in [main, foot]" :key="g" class="app-rail__list" :class="{ 'app-rail__list--foot': g === 1 }">
      <li v-for="item in group" :key="item.id">
        <NuxtLink
          :to="item.to"
          class="app-rail__item"
          :class="{ 'app-rail__item--on': item.id === activeId }"
          :aria-current="item.id === activeId ? 'true' : undefined"
          :data-rail-app="item.id"
          @click="emit('select', item.id)"
        >
          <Icon :name="`lucide:${item.icon}`" class="app-rail__icon" aria-hidden="true" />
          <span>{{ item.label }}</span>
          <template v-if="item.badge">
            <span class="app-rail__badge" aria-hidden="true">{{ item.badge > 99 ? "99+" : item.badge }}</span>
            <span class="sr-only">, {{ item.badge }} waiting</span>
          </template>
        </NuxtLink>
      </li>
    </ul>
    <button
      v-if="collapsed"
      type="button"
      class="app-rail__item app-rail__expand"
      aria-label="Show page list"
      title="Show page list"
      data-rail-expand
      @click="emit('expand')"
    >
      <Icon name="lucide:panel-left-open" class="app-rail__icon" aria-hidden="true" />
    </button>
  </nav>
</template>

<style scoped>
.app-rail {
  display: flex;
  flex-direction: column;
  align-items: center;
  width: var(--app-rail-w, 4.5rem);
  height: 100%;
  padding: 0.75rem 0 calc(0.75rem + var(--safe-bottom));
  overflow-y: auto;
  border-right: 1px solid var(--border);
  background: color-mix(in srgb, var(--muted) 50%, transparent);
}
.app-rail__list {
  display: flex;
  flex-direction: column;
  gap: 0.25rem;
}
.app-rail__list--foot {
  margin-top: auto;
}
.app-rail__item {
  position: relative;
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 0.25rem;
  width: 4rem;
  padding: 0.5rem 0;
  border-radius: 0.5rem;
  font-size: max(11px, 0.6875rem);
  color: var(--muted-foreground);
}
.app-rail__item:hover {
  color: var(--foreground);
}
.app-rail__item:not(.app-rail__item--on):hover {
  background: color-mix(in srgb, var(--background) 65%, transparent);
}
@media (pointer: coarse) {
  .app-rail__expand {
    min-height: 44px;
    justify-content: center;
  }
}
.app-rail__item--on {
  background: var(--background);
  color: var(--foreground);
  font-weight: 600;
  box-shadow: 0 0 0 1px var(--border);
}
.app-rail__icon {
  width: 1.125rem;
  height: 1.125rem;
}
.app-rail__badge {
  position: absolute;
  top: 0.125rem;
  right: 0.5rem;
  min-width: 1rem;
  padding: 0 0.25rem;
  border-radius: 999px;
  background: var(--destructive);
  color: var(--destructive-foreground);
  font-size: 0.625rem;
  line-height: 1rem;
  text-align: center;
}
</style>
