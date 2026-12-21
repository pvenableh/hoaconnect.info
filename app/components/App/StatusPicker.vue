<!--
  AppStatusPicker: a record's status as one coloured dot, for beside its title.
  A tooltip names it; pressing it opens a menu to change it.

    <AppStatusPicker :model-value="status" :options="OPTIONS" noun="project" :saving="…" @update:model-value="…" />

  Presentational: it asks for a value and never keeps one, so a refused change
  leaves the dot on what is on file. The menu writes every status beside its
  colour, and a page that shows this on a phone writes the word too (there is no
  tooltip under a finger): colour is never the only sign.
-->
<script setup lang="ts">
import { DropdownMenu, DropdownMenuItem, DropdownMenuLabel, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { Tooltip, TooltipProvider, TooltipTrigger } from "@/components/ui/tooltip";

import type { StatusOption } from "./header-types";

const props = defineProps<{
  modelValue?: string | null;
  options: StatusOption[];
  /** What it is the status of: "project". */
  noun?: string;
  /** The change is being written: the dot breathes and cannot be pressed. */
  saving?: boolean;
}>();
const emit = defineEmits<{ "update:modelValue": [value: string] }>();

/** The menu is up (a page may hold its own shortcuts meanwhile). */
const open = defineModel<boolean>("open", { default: false });
// The menu is told what to sit under: the tooltip nested inside it claims the
// trigger as its own anchor, and without one the menu opened above the window.
const trigger = ref<HTMLElement | null>(null);
const current = computed(() => props.options.find((o) => o.value === props.modelValue) ?? null);
const label = computed(() => current.value?.label ?? "No status");

function pick(value: string) {
  if (value !== props.modelValue) emit("update:modelValue", value);
}
</script>

<template>
  <span class="status-picker">
    <TooltipProvider :delay-duration="150">
      <DropdownMenu v-model:open="open">
        <!-- No tooltip over its own menu, nor when the menu hands focus back. -->
        <Tooltip :disabled="open" ignore-non-keyboard-focus>
          <TooltipTrigger as-child>
            <DropdownMenuTrigger as-child>
              <!-- allow-raw-button: a bare dot, with the target drawn round it -->
              <button
                ref="trigger"
                type="button"
                class="status-picker__trigger"
                :aria-label="`${noun ? `${noun[0]!.toUpperCase()}${noun.slice(1)} status` : 'Status'}: ${label}. Change`"
                :disabled="saving"
                :data-saving="saving ? '' : undefined"
                data-status-picker
              >
                <span class="status-picker__dot" :class="{ 'status-picker__dot--saving': saving }" :data-tone="current?.tone ?? 'neutral'" />
              </button>
            </DropdownMenuTrigger>
          </TooltipTrigger>
          <AppTooltipContent side="bottom" align="start" class="z-[80]">
            {{ label }} <span class="t-text-muted">· Click to change</span>
          </AppTooltipContent>
        </Tooltip>
        <AppDropdownMenuContent :reference="trigger ?? undefined" align="start" class="z-[75] min-w-48">
          <DropdownMenuLabel class="type-meta t-text-secondary">Status</DropdownMenuLabel>
          <DropdownMenuItem
            v-for="o in options"
            :key="o.value"
            role="menuitemradio"
            :aria-checked="o.value === modelValue"
            class="min-h-[44px] cursor-pointer gap-3"
            :data-status-option="o.value"
            @select="pick(o.value)"
          >
            <span class="status-picker__dot" :data-tone="o.tone" aria-hidden="true" />
            <span class="flex-1">{{ o.action ?? o.label }}</span>
            <span v-if="o.action" class="type-meta t-text-muted">{{ o.label }}</span>
            <Icon v-if="o.value === modelValue" name="lucide:check" class="size-4" aria-hidden="true" />
          </DropdownMenuItem>
          <p v-if="options.length < 2" class="px-3 py-2 type-meta t-text-muted">No moves from here.</p>
        </AppDropdownMenuContent>
      </DropdownMenu>
    </TooltipProvider>
  </span>
</template>

<style scoped>
.status-picker {
  display: inline-flex;
  flex: none;
}
/* The target is wider than the dot, and pulled out so the dot itself starts on
   the page's column. */
.status-picker__trigger {
  --_target: 28px;
  display: grid;
  place-items: center;
  width: var(--_target);
  height: var(--_target);
  margin-left: calc((14px - var(--_target)) / 2);
  border-radius: 50%;
  cursor: pointer;
  outline: none;
}
/* The halo and the focus ring hug the dot, not the target: at 44px a ring ran off
   a phone's edge and into the title. */
.status-picker__trigger .status-picker__dot {
  transition: box-shadow var(--motion-fast, 160ms) ease;
}
.status-picker__trigger:hover .status-picker__dot,
.status-picker__trigger[data-state="open"] .status-picker__dot {
  box-shadow: 0 0 0 6px color-mix(in srgb, var(--theme-text-primary) 9%, transparent);
}
.status-picker__trigger:focus-visible .status-picker__dot {
  outline: 2px solid var(--theme-accent-primary);
  outline-offset: 3px;
}
@media (pointer: coarse), (max-width: 639.98px) {
  .status-picker__trigger {
    --_target: 44px;
    margin-right: -10px;
    /* Beside a title in running text the row keeps the title's height. */
    margin-block: -8px;
  }
}
.status-picker__dot {
  flex: none;
  width: 14px;
  height: 14px;
  border-radius: 50%;
  background: var(--theme-text-muted);
}
.status-picker__dot[data-tone="good"] {
  background: var(--success);
}
.status-picker__dot[data-tone="warn"] {
  background: var(--warning);
}
.status-picker__dot[data-tone="bad"] {
  background: var(--destructive);
}
.status-picker__dot[data-tone="info"] {
  background: var(--info);
}
.status-picker__dot[data-tone="violet"] {
  background: var(--tint-violet-ink);
}
.status-picker__dot--saving {
  animation: status-picker-saving 1.2s ease-in-out infinite;
}
@keyframes status-picker-saving {
  50% {
    opacity: 0.35;
  }
}
@media (prefers-reduced-motion: reduce) {
  .status-picker__dot--saving {
    animation: none;
    opacity: 0.5;
  }
}
</style>
