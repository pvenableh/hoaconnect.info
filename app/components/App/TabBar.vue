<script setup lang="ts">
// The calm shell below 1024px: a floating bar of up to four apps and More
// (calm shell P4c, plan §2 concept A). Presentational. Tapping an app with
// several pages asks for its page list instead of navigating, so any page is
// two taps away (P4r); a one-page app's tab is a plain link. Left and Right move
// along the bar; Home and End jump.
import type { RailItem } from "#core/shared/nav/shell";
import type { NavAppId } from "#core/shared/nav/registry";

const props = defineProps<{
  items: RailItem[];
  activeId?: NavAppId | null;
  /** There are apps behind More. */
  hasMore?: boolean;
  /** The open page belongs to one of them. */
  moreActive?: boolean;
  moreBadge?: number;
  /** Apps with more than one page: tapping one opens its list. */
  listed?: NavAppId[];
}>();
const emit = defineEmits<{ open: [id: NavAppId]; more: [] }>();

// The immersive pages and toasts stand clear of the bar by this height.
const bar = ref<HTMLElement | null>(null);
useChromeHeight(bar, "--app-dock-h");

// Without `listed`, only the open app's tab asks for its list. With it, a
// one-page app never does: its tab is just a link (no one-item sheet).
const opensList = (id: NavAppId) => (props.listed ? props.listed.includes(id) : id === props.activeId);
function onTab(event: MouseEvent, id: NavAppId) {
  if (!opensList(id) || event.metaKey || event.ctrlKey || event.shiftKey) return;
  event.preventDefault();
  emit("open", id);
}

function onKeydown(event: KeyboardEvent) {
  const tabs = Array.from((event.currentTarget as HTMLElement).querySelectorAll<HTMLElement>("a, button"));
  const at = tabs.indexOf(event.target as HTMLElement);
  if (at < 0) return;
  const next = {
    ArrowRight: (at + 1) % tabs.length,
    ArrowLeft: (at - 1 + tabs.length) % tabs.length,
    Home: 0,
    End: tabs.length - 1,
  }[event.key];
  if (next === undefined) return;
  event.preventDefault();
  tabs[next]?.focus();
}

const count = (n: number) => (n > 99 ? "99+" : n);
</script>

<template>
  <nav ref="bar" class="app-tabbar glass-surface glass-surface--strong" aria-label="Apps" data-app-tabbar @keydown="onKeydown">
    <NuxtLink
      v-for="item in items"
      :key="item.id"
      :to="item.to"
      class="app-tabbar__item"
      :class="{ 'app-tabbar__item--on': item.id === activeId }"
      :aria-current="item.id === activeId ? 'true' : undefined"
      :aria-haspopup="opensList(item.id) ? 'dialog' : undefined"
      :data-tab-app="item.id"
      @click.capture="onTab($event, item.id)"
    >
      <Icon :name="`lucide:${item.icon}`" class="app-tabbar__icon" aria-hidden="true" />
      <span class="app-tabbar__label">{{ item.label }}</span>
      <template v-if="item.badge">
        <span class="app-tabbar__badge" aria-hidden="true">{{ count(item.badge) }}</span>
        <span class="sr-only">, {{ item.badge }} waiting</span>
      </template>
    </NuxtLink>
    <!-- allow-raw-button: a tab in the bar, the same cell as its link siblings -->
    <button
      v-if="hasMore"
      type="button"
      class="app-tabbar__item"
      :class="{ 'app-tabbar__item--on': moreActive }"
      :aria-current="moreActive ? 'true' : undefined"
      aria-haspopup="dialog"
      data-tab-more
      @click="emit('more')"
    >
      <Icon name="lucide:ellipsis" class="app-tabbar__icon" aria-hidden="true" />
      <span class="app-tabbar__label">More</span>
      <template v-if="moreBadge">
        <span class="app-tabbar__badge" aria-hidden="true">{{ count(moreBadge) }}</span>
        <span class="sr-only">, {{ moreBadge }} waiting</span>
      </template>
    </button>
  </nav>
</template>

<style scoped>
.app-tabbar {
  position: fixed;
  z-index: 40;
  left: max(0.75rem, var(--safe-left));
  right: max(0.75rem, var(--safe-right));
  bottom: calc(1rem + var(--safe-bottom));
  max-width: 30rem;
  margin-inline: auto;
  display: flex;
  padding: 0.25rem;
  border-radius: 1.125rem;
}
.app-tabbar__item {
  position: relative;
  flex: 1 1 0;
  min-width: 0;
  min-height: 3rem;
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  gap: 0.125rem;
  border-radius: 0.875rem;
  font-size: max(11px, 0.6875rem);
  color: var(--muted-foreground);
}
.app-tabbar__item--on {
  background: var(--muted);
  color: var(--foreground);
  font-weight: 600;
}
.app-tabbar__icon {
  width: 1.25rem;
  height: 1.25rem;
}
.app-tabbar__label {
  max-width: 100%;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.app-tabbar__badge {
  position: absolute;
  top: 0.125rem;
  left: calc(50% + 0.375rem);
  min-width: 1rem;
  padding: 0 0.25rem;
  border-radius: 0.5rem;
  font-size: 0.625rem;
  line-height: 1rem;
  text-align: center;
  background: var(--destructive);
  color: var(--destructive-foreground);
}
</style>
