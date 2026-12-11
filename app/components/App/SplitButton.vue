<script setup lang="ts">
/**
 * AppSplitButton — a filled main action with a chevron for its siblings.
 * items[0] is the default action. One item renders a plain primary button.
 */
import { DropdownMenu, DropdownMenuItem, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import type { SplitItem } from "./header-types";

const props = withDefaults(defineProps<{ items: SplitItem[]; size?: "md" | "sm"; disabled?: boolean }>(), {
  size: "md",
});
const emit = defineEmits<{ select: [item: SplitItem] }>();

const first = computed(() => props.items[0]);
const rest = computed(() => props.items.slice(1));

function run(item: SplitItem) {
  emit("select", item);
  if (item.onSelect) item.onSelect();
  else if (item.to) navigateTo(item.to);
}
const btnSize = computed(() => (props.size === "sm" ? "sm" : "default"));
</script>

<template>
  <div v-if="first" class="split-button" :class="{ 'split-button--single': !rest.length }" data-split-button>
    <AppButton
      :size="btnSize"
      :disabled="disabled"
      class="split-button__main"
      :data-testid="first.testid"
      @click="run(first)"
    >
      <Icon v-if="first.icon" :name="first.icon" class="size-4" />
      <slot name="trigger-label">{{ first.label }}</slot>
    </AppButton>
    <DropdownMenu v-if="rest.length">
      <DropdownMenuTrigger as-child>
        <AppButton
          :size="btnSize"
          :disabled="disabled"
          class="split-button__chevron"
          aria-label="More options"
          data-testid="split-button-chevron"
        >
          <Icon name="lucide:chevron-down" class="size-4" />
        </AppButton>
      </DropdownMenuTrigger>
      <AppDropdownMenuContent align="end" class="min-w-56">
        <DropdownMenuItem
          v-for="item in rest"
          :key="item.label"
          class="min-h-[44px] cursor-pointer gap-2"
          :data-testid="item.testid"
          @select="run(item)"
        >
          <Icon v-if="item.icon" :name="item.icon" class="size-4 text-muted-foreground" />
          <span class="flex flex-col">
            {{ item.label }}
            <span v-if="item.description" class="type-meta text-muted-foreground">{{ item.description }}</span>
          </span>
        </DropdownMenuItem>
      </AppDropdownMenuContent>
    </DropdownMenu>
  </div>
</template>

<style scoped>
.split-button {
  display: inline-flex;
  align-items: stretch;
}
/* 8px radius, not a pill; the seam is a hairline between the two parts. */
.split-button :deep(button) {
  border-radius: 8px;
}
.split-button:not(.split-button--single) :deep(.split-button__main) {
  border-top-right-radius: 0;
  border-bottom-right-radius: 0;
}
.split-button :deep(.split-button__chevron) {
  border-top-left-radius: 0;
  border-bottom-left-radius: 0;
  padding-inline: 0.5rem;
  box-shadow: inset 1px 0 0 color-mix(in srgb, currentColor 25%, transparent);
}
</style>
