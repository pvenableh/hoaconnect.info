<!--
  InboxRow — one row of the inbox (docs/plan-inbox-and-presence.md §2.3), drawn
  as an <AppGroupedRow> is: the record type's icon (a lock for the board room,
  the other person for a direct message), the title, "Dana replied", the time
  and an unread dot. The row is the link; its ⋯ sits beside it, outside the
  link, with Mark read and Stop following.
-->
<script setup lang="ts">
import { DropdownMenu, DropdownMenuItem, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import type { InboxRow } from "#core/shared/threads/rules";
import { inboxIcon, inboxLine, inboxWhen } from "#core/shared/threads/inbox-view";

const NuxtLink = resolveComponent("NuxtLink");

const props = defineProps<{
  row: InboxRow;
  /** Where the row opens, already under the community's slug; null when the record has no page. */
  to: string | null;
  /** A direct message's other person. */
  peer?: { name: string; avatar: string | null } | null;
  busy?: boolean;
}>();
const emit = defineEmits<{ read: []; stop: []; open: [] }>();

const title = computed(() => (props.row.kind === "dm" && props.peer?.name) || props.row.title);
const initials = computed(() =>
  (props.peer?.name || props.row.title || "?")
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((w) => w[0]!.toUpperCase())
    .join("")
);
const counted = computed(() => props.row.unread && !props.row.muted);
const meta = computed(() => (props.row.muted ? `${inboxLine(props.row)} · Not following` : inboxLine(props.row)));
</script>

<template>
  <div class="inbox-row" :class="{ 'inbox-row--muted': row.muted }" data-testid="inbox-row">
    <component
      :is="to ? NuxtLink : 'div'"
      :to="to ?? undefined"
      class="inbox-row__main"
      :class="{ 'ios-press': to }"
      @click="to && emit('open')"
    >
      <span class="inbox-row__lead" aria-hidden="true">
        <img v-if="row.kind === 'dm' && peer?.avatar" :src="peer.avatar" alt="" class="inbox-row__avatar" />
        <span v-else-if="row.kind === 'dm'" class="inbox-row__avatar inbox-row__initials">{{ initials }}</span>
        <Icon v-else :name="inboxIcon(row)" class="size-4 t-text-muted" />
      </span>
      <span class="min-w-0 flex-1">
        <span class="type-card block truncate" :class="{ 'font-semibold': counted }">{{ title }}</span>
        <span class="type-meta block truncate">{{ meta }}</span>
      </span>
      <span class="type-meta inbox-row__when">{{ inboxWhen(row.at) }}</span>
      <span class="inbox-row__dot" :class="{ 'inbox-row__dot--on': counted }" role="img" :aria-label="counted ? 'Unread' : undefined" />
    </component>
    <DropdownMenu>
      <DropdownMenuTrigger as-child>
        <AppButton variant="ghost" size="icon" class="inbox-row__more" :disabled="busy" :aria-label="`More for ${title}`" data-testid="inbox-row-more">
          <Icon name="lucide:ellipsis" class="size-4" />
        </AppButton>
      </DropdownMenuTrigger>
      <AppDropdownMenuContent align="end" class="min-w-48">
        <DropdownMenuItem class="min-h-[44px] cursor-pointer gap-2" :disabled="!row.unread" data-testid="inbox-mark-read" @select="emit('read')">
          <Icon name="lucide:check" class="size-4 text-muted-foreground" />
          Mark read
        </DropdownMenuItem>
        <DropdownMenuItem class="min-h-[44px] cursor-pointer gap-2" data-testid="inbox-stop-following" @select="emit('stop')">
          <Icon :name="row.muted ? 'lucide:bell' : 'lucide:bell-off'" class="size-4 text-muted-foreground" />
          {{ row.muted ? "Follow again" : "Stop following" }}
        </DropdownMenuItem>
      </AppDropdownMenuContent>
    </DropdownMenu>
  </div>
</template>

<style scoped>
.inbox-row {
  display: flex;
  align-items: center;
  gap: 0.25rem;
  padding-right: calc(var(--card-inset) - 0.25rem);
}
.inbox-row__main {
  display: flex;
  flex: 1;
  min-width: 0;
  align-items: center;
  gap: 0.75rem;
  padding: 0.75rem 0.25rem 0.75rem calc(var(--card-inset) + 0.375rem);
  color: inherit;
  text-decoration: none;
}
.inbox-row__main:focus-visible {
  outline: 2px solid var(--theme-accent-primary);
  outline-offset: -2px;
}
.inbox-row--muted .inbox-row__main {
  opacity: 0.7;
}
.inbox-row__lead {
  display: inline-flex;
  width: 2rem;
  height: 2rem;
  flex-shrink: 0;
  align-items: center;
  justify-content: center;
}
.inbox-row__avatar {
  width: 2rem;
  height: 2rem;
  border-radius: 9999px;
  object-fit: cover;
}
.inbox-row__initials {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  font-size: 0.75rem;
  font-weight: 600;
  color: var(--theme-text-secondary);
  background: color-mix(in srgb, var(--theme-border-primary) 60%, transparent);
}
.inbox-row__when {
  flex-shrink: 0;
  font-variant-numeric: tabular-nums;
}
.inbox-row__dot {
  width: 0.5rem;
  height: 0.5rem;
  flex-shrink: 0;
  border-radius: 9999px;
}
.inbox-row__dot--on {
  background: var(--theme-accent-primary);
}
.inbox-row__more {
  flex-shrink: 0;
}
</style>
