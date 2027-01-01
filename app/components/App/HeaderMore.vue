<!--
  AppHeaderMore — the ⋯ menu for a page header's secondary actions (calm shell:
  one filled primary action, everything else behind this menu).

  `all-widths` is the calm-shell form: an icon-only ⋯ trigger at every width,
  which AppPageHeader's `more` prop uses. Without it, the legacy form: a
  labelled "More" button below 640 px only, for pages that still list the same
  actions as desktop buttons; those pages move to PageHeader `more` in P2c–e and
  the legacy form goes with them. Rows may be `danger`. An item either navigates
  (`to`) or runs `onSelect`.
-->
<script setup lang="ts">
import { DropdownMenu, DropdownMenuItem, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";

import type { HeaderMoreItem } from "./header-types";

export type { HeaderMoreItem };

defineProps<{ items: HeaderMoreItem[]; allWidths?: boolean }>();

let focusAfter: (() => void) | undefined;

const pick = (item: HeaderMoreItem) => {
  focusAfter = item.focusAfter;
  if (item.onSelect) item.onSelect();
  else if (item.to) navigateTo(item.to);
};

function onCloseAutoFocus(event: Event) {
  const move = focusAfter;
  focusAfter = undefined;
  if (!move) return;
  event.preventDefault();
  void nextTick(move);
}
</script>

<template>
  <DropdownMenu v-if="items.length">
    <DropdownMenuTrigger as-child>
      <AppButton
        variant="outline"
        :size="allWidths ? 'icon' : undefined"
        class="header-more"
        :class="allWidths ? '' : 'sm:hidden'"
        data-header-more
        aria-label="More actions"
      >
        <Icon name="lucide:ellipsis" class="size-4" />
        <template v-if="!allWidths">More</template>
      </AppButton>
    </DropdownMenuTrigger>
    <AppDropdownMenuContent align="end" class="min-w-56" @close-auto-focus="onCloseAutoFocus">
      <DropdownMenuItem
        v-for="item in items"
        :key="item.label"
        class="min-h-[44px] cursor-pointer gap-2"
        :class="item.danger ? 'text-destructive focus:text-destructive' : ''"
        :data-testid="item.testid"
        :disabled="item.disabled"
        @select="pick(item)"
      >
        <Icon v-if="item.icon" :name="item.icon" class="size-4" :class="item.danger ? '' : 'text-muted-foreground'" />
        {{ item.label }}
        <AiSpendMark v-if="item.spendsAi" inert class="ml-auto" />
      </DropdownMenuItem>
    </AppDropdownMenuContent>
  </DropdownMenu>
</template>
