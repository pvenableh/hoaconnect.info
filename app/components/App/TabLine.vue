<script setup lang="ts">
/**
 * AppTabLine — views of one list, drawn as text with a 2px underline.
 *
 * Built on ui/tabs, so roles, roving tabindex and keys come from reka-ui:
 * Left/Right move and select (automatic activation), Home/End jump. The
 * underline slides and stretches with useSlidingThumb (the rail's lens). Counts are plain muted numbers.
 * Below 640px the line scrolls sideways with an edge fade. A tab is a view,
 * never an action.
 */
import { Tabs, TabsList, TabsTrigger } from "@/components/ui/tabs";
import type { TabLineItem } from "./header-types";

const props = withDefaults(
  defineProps<{ items: TabLineItem[]; modelValue: string; label?: string }>(),
  { label: "Views" },
);
const emit = defineEmits<{ "update:modelValue": [value: string] }>();

const activeIndex = computed(() => props.items.findIndex((i) => i.value === props.modelValue));
// The rail's sliding lens (Liquid Glass v2, P1 and P7): it stretches toward the
// next tab and settles, sized by scaleX so the slide is transform-only.
const { trackEl, setItemRef, thumbStyle } = useSlidingThumb(activeIndex, {
  scaleWidth: true,
  watchSource: () => props.items.map((i) => i.label + (i.count ?? "")).join("|"),
});

function onChange(value: string | number) {
  const v = String(value);
  if (v === props.modelValue) return;
  emit("update:modelValue", v);
  const item = props.items.find((i) => i.value === v);
  if (item?.to) navigateTo(item.to);
}
</script>

<template>
  <Tabs :model-value="modelValue" class="tab-line" @update:model-value="onChange">
    <div ref="trackEl" class="tab-line__track">
      <TabsList :aria-label="label" class="tab-line__list">
        <TabsTrigger
          v-for="(item, i) in items"
          :key="item.value"
          :ref="setItemRef(i)"
          :value="item.value"
          :disabled="item.disabled"
          class="tab-line__tab type-body"
          :data-testid="`tab-${item.value}`"
        >
          <span>{{ item.label }}</span>
          <span v-if="item.count" class="tab-line__count type-meta">{{ item.count }}</span>
        </TabsTrigger>
      </TabsList>
      <span class="tab-line__bar" :style="thumbStyle" aria-hidden="true" />
    </div>
  </Tabs>
</template>

<style scoped>
.tab-line {
  gap: 0;
  max-width: 100%;
}
.tab-line__track {
  position: relative;
  overflow-x: auto;
  scrollbar-width: none;
  box-shadow: inset 0 -1px 0 var(--theme-border-subtle, var(--theme-border, currentColor));
}
.tab-line__track::-webkit-scrollbar {
  display: none;
}
/* Edge fade only below 640px, where the line can overflow. */
@media (max-width: 639.98px) {
  .tab-line__track {
    mask-image: linear-gradient(to right, black calc(100% - 20px), transparent 100%);
  }
}
.tab-line :deep(.tab-line__list) {
  height: auto;
  width: max-content;
  gap: 1.25rem;
  border-radius: 0;
  background: transparent;
  padding: 0;
  justify-content: flex-start;
}
.tab-line :deep(.tab-line__tab) {
  flex: none;
  height: auto;
  min-height: 44px;
  border: 0;
  border-radius: 0;
  background: transparent;
  box-shadow: none;
  padding: 0.5rem 0;
  gap: 0.375rem;
  font-weight: 500;
  color: var(--theme-text-tertiary);
  transition: color var(--motion-fast, 160ms) ease;
}
.tab-line :deep(.tab-line__tab:hover:not([data-disabled])) {
  color: var(--theme-text-secondary);
}
.tab-line :deep(.tab-line__tab[data-state="active"]) {
  background: transparent;
  box-shadow: none;
  color: var(--theme-text-primary);
  font-weight: 600;
}
/* A short label ("All") still gets a finger-wide target. */
@media (pointer: coarse) {
  .tab-line :deep(.tab-line__tab) {
    min-width: 44px;
  }
}
.tab-line__count {
  font-variant-numeric: tabular-nums;
  font-weight: 400;
  color: var(--theme-text-muted);
}
.tab-line__bar {
  position: absolute;
  left: 0;
  bottom: 0;
  height: 2px;
  background: var(--theme-text-primary);
  /* The rail lens's motion (rail.css .app-rail__lens). */
  transition:
    transform 520ms var(--spring),
    opacity 200ms var(--ease-out-expo);
  pointer-events: none;
}
@media (prefers-reduced-motion: reduce) {
  .tab-line__bar {
    transition: opacity 120ms ease;
  }
}
</style>
