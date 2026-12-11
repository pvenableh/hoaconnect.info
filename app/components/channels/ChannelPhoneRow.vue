<!--
  ChannelsChannelPhoneRow — one channel in the phone roster (docs/plan-ux-rollout.md
  W2.1): a grouped row that pushes into the thread, with the two reversible
  swipe verbs of section 2.3. Swipe right: Mark read (only while there is
  something unread). Swipe left: Mute or Unmute. Both are also in the row's ⋯,
  with Move to folder for admins (menu only; it opens a sheet the list owns).
  Below 768 px only: the two-pane roster keeps its compact rows.
-->
<script setup lang="ts">
import { DropdownMenuItem } from "@/components/ui/dropdown-menu";
import type { SwipeAction } from "#core/app/composables/useSwipeRow";

const props = defineProps<{
  title: string;
  icon: string;
  /** The thread's route: the row pushes into it. */
  to: string;
  /** The line under the title: a folder, "Pinned", "default". */
  meta?: string;
  unread?: number;
  muted?: boolean;
  selected?: boolean;
  /** Offer Move to folder in the ⋯ menu. */
  canMove?: boolean;
}>();

const NuxtLink = resolveComponent("NuxtLink");
const emit = defineEmits<{
  (e: "read"): void;
  (e: "mute"): void;
  (e: "move"): void;
}>();

const badge = computed(() => {
  const n = props.unread || 0;
  return n > 99 ? "99+" : n ? String(n) : "";
});

const leading = computed<SwipeAction[]>(() =>
  props.unread ? [{ label: "Mark read", icon: "lucide:message-square-check", tone: "accent", run: () => emit("read") }] : [],
);
const trailing = computed<SwipeAction[]>(() => [
  props.muted
    ? { label: "Unmute", icon: "lucide:bell", tone: "neutral", run: () => emit("mute") }
    : { label: "Mute", icon: "lucide:bell-off", tone: "neutral", run: () => emit("mute") },
]);
</script>

<template>
  <AppSwipeRow as="li" :label="title" :leading="leading" :trailing="trailing" data-testid="channel-phone-row">
    <component
      :is="NuxtLink"
      :to="to"
      class="channel-phone-row ios-press"
      :aria-current="selected ? 'page' : undefined"
      :aria-label="badge ? `${title}, ${unread} unread` : title"
      data-testid="channel-phone-link"
    >
      <span class="channel-phone-row__icon" aria-hidden="true">
        <Icon :name="icon" class="size-4" />
      </span>
      <span class="min-w-0 flex-1 text-left">
        <span class="type-card block truncate" :class="badge ? 'font-semibold' : ''">{{ title }}</span>
        <span v-if="meta" class="type-meta block truncate">{{ meta }}</span>
      </span>
      <Icon v-if="muted" name="lucide:bell-off" class="size-3.5 shrink-0 t-text-muted" aria-label="Muted" />
      <span v-if="badge" class="channel-phone-row__badge type-micro" aria-hidden="true">{{ badge }}</span>
    </component>
    <template v-if="canMove" #menu>
      <DropdownMenuItem class="min-h-[44px] cursor-pointer gap-2" data-testid="channel-move" @select="emit('move')">
        <Icon name="lucide:folder-input" class="size-4 text-muted-foreground" />
        Move to folder
      </DropdownMenuItem>
    </template>
  </AppSwipeRow>
</template>

<style scoped>
.channel-phone-row {
  display: flex;
  width: 100%;
  align-items: center;
  gap: 0.75rem;
  min-height: 3.25rem;
  padding: 0.625rem 0.25rem 0.625rem calc(var(--card-inset, 0.75rem) + 0.375rem);
  color: inherit;
  text-decoration: none;
}
.channel-phone-row__icon {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  flex-shrink: 0;
  width: 2rem;
  height: 2rem;
  border-radius: 9999px;
  background: var(--theme-bg-subtle);
  color: var(--theme-text-muted);
}
.channel-phone-row__badge {
  flex-shrink: 0;
  min-width: 1.375rem;
  padding: 0 0.375rem;
  border-radius: 9999px;
  background: hsl(var(--primary));
  color: hsl(var(--primary-foreground));
  font-weight: 700;
  line-height: 1.375rem;
  text-align: center;
  font-variant-numeric: tabular-nums;
}
</style>
