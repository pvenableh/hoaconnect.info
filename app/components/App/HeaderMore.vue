<!--
  AppHeaderMore — a phone's overflow menu for a page header's secondary actions
  (plan §3.4: a header keeps one primary action; the rest go behind "More").

  Put it in a page's `#actions` slot just before the primary action, listing the
  actions the page's desktop layout shows elsewhere or as secondary buttons. It
  renders only below 640 px (CSS, so server and client agree); from 640 px up it
  draws nothing and the page's own buttons are the ones seen. An item either
  navigates (`to`) or runs `onSelect`.
-->
<script setup lang="ts">
import { DropdownMenu, DropdownMenuItem, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";

export interface HeaderMoreItem {
  label: string;
  icon?: string;
  to?: string;
  onSelect?: () => void;
  testid?: string;
}

defineProps<{ items: HeaderMoreItem[] }>();

const pick = (item: HeaderMoreItem) => {
  if (item.onSelect) item.onSelect();
  else if (item.to) navigateTo(item.to);
};
</script>

<template>
  <DropdownMenu v-if="items.length">
    <DropdownMenuTrigger as-child>
      <AppButton variant="outline" class="header-more sm:hidden" data-header-more aria-label="More actions">
        <Icon name="lucide:ellipsis" class="size-4" />
        More
      </AppButton>
    </DropdownMenuTrigger>
    <AppDropdownMenuContent align="end" class="min-w-56">
      <DropdownMenuItem
        v-for="item in items"
        :key="item.label"
        class="min-h-11 cursor-pointer gap-2"
        :data-testid="item.testid"
        @select="pick(item)"
      >
        <Icon v-if="item.icon" :name="item.icon" class="size-4 text-muted-foreground" />
        {{ item.label }}
      </DropdownMenuItem>
    </AppDropdownMenuContent>
  </DropdownMenu>
</template>
