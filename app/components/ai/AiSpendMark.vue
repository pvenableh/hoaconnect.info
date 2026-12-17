<!--
  AiSpendMark: the one "this spends AI credits" marker (docs/plan-ai-companion.md §3.4).

  A small bolt beside any control whose press spends credits. Its value is that
  it is consistent: on every paid control and on no free one, so its absence is
  as trustworthy as its presence. `audit:ai-marks` fails a component that calls a
  model route without it.

  Beside the control, not inside it: a button cannot hold a second tab stop.
  The mark is its own stop (Tab reaches it, focus opens the tip, Escape closes
  it), and a screen reader reads the sentence where the mark sits.
  `inert` is for a row inside a menu or list that owns its keys (Spotlight): no
  tab stop and no tip, the sentence is still read and the hover title shows.

  Props:
    label   optional visible words after the bolt
    muted   dim it for dense chrome
    inert   no tab stop, no tip (inside a list that owns its own keys)
-->
<script setup lang="ts">
import { Tooltip, TooltipProvider, TooltipTrigger } from "@/components/ui/tooltip";

withDefaults(defineProps<{ label?: string; muted?: boolean; inert?: boolean }>(), { muted: false, inert: false });

const EXPLAIN = "Uses AI. Spends credits from your community's balance.";
</script>

<template>
  <span v-if="inert" class="ai-mark ai-mark--spend" :class="{ 'opacity-60': muted }" :title="EXPLAIN" data-ai-mark="spend">
    <Icon name="lucide:zap" class="ai-mark__bolt" aria-hidden="true" />
    <span v-if="label" class="type-micro" aria-hidden="true">{{ label }}</span>
    <span class="sr-only">{{ EXPLAIN }}</span>
  </span>
  <TooltipProvider v-else :delay-duration="150">
    <Tooltip>
      <TooltipTrigger as-child>
        <span class="ai-mark ai-mark--spend ai-mark--tab" :class="{ 'opacity-60': muted }" tabindex="0" data-ai-mark="spend">
          <Icon name="lucide:zap" class="ai-mark__bolt" aria-hidden="true" />
          <span v-if="label" class="type-micro" aria-hidden="true">{{ label }}</span>
          <span class="sr-only">{{ EXPLAIN }}</span>
        </span>
      </TooltipTrigger>
      <AppTooltipContent side="top" :side-offset="6" class="z-[80] max-w-56 text-xs">
        {{ EXPLAIN }}
      </AppTooltipContent>
    </Tooltip>
  </TooltipProvider>
</template>

<style scoped>
.ai-mark {
  display: inline-flex;
  align-items: center;
  gap: 0.25rem;
  vertical-align: middle;
  cursor: help;
  border-radius: 9999px;
}
.ai-mark--spend {
  color: var(--warning, currentColor);
}
.ai-mark--tab:focus-visible {
  outline: 2px solid var(--ring, currentColor);
  outline-offset: 2px;
}
.ai-mark__bolt {
  width: 0.875rem;
  height: 0.875rem;
}
</style>
