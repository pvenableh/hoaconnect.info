<!--
  AppSelectionBar — the phone's selection bar (docs/plan-ux-rollout.md W5.1,
  2.9 "Bulk and filters on a phone").

  A list enters selection from its header ⋯ (`Select`) or a long press on a
  row; this bar then sits above the tab bar: the count (announced), at most
  three verbs, the rest behind ⋯, and `Done`. Escape is Done too. The desk
  keeps its checkbox column and inline bulk bar; this is the phone's form.

  Verbs are `SelectionAction`s (./selection.ts). One that sends or touches
  money (`outward`) always ends in a confirm naming the count, so nothing
  outward-facing runs on one tap. The bar emits `done`; the page clears its
  selection and leaves selection mode.

    <AppSelectionBar
      :count="selected.length"
      :noun="{ one: 'request', other: 'requests' }"
      :actions="[{ label: 'Assign', run: openAssign }, { label: 'Close', run: closeSelected }]"
      :more="[{ label: 'Select All', onSelect: selectAll }]"
      @done="leaveSelection"
    />
-->
<script setup lang="ts">
import type { HeaderMoreItem } from "./header-types";
import { countLabel, selectionConfirm, splitSelectionActions, type SelectionAction, type SelectionNoun } from "./selection";
import { useConfirm } from "#core/app/composables/useConfirm";

const props = withDefaults(
  defineProps<{
    count: number;
    noun: SelectionNoun;
    actions: SelectionAction[];
    /** Further menu rows that are not verbs on the selection (Select All). */
    more?: HeaderMoreItem[];
  }>(),
  { more: () => [] },
);
const emit = defineEmits<{ done: []; action: [label: string] }>();

const { confirm } = useConfirm();
const split = computed(() => splitSelectionActions(props.actions));
const live = computed(() => (props.count ? `${countLabel(props.count, props.noun)} selected` : "None selected"));

async function act(action: SelectionAction) {
  if (!props.count) return;
  const ask = selectionConfirm(action, props.count, props.noun);
  if (ask && !(await confirm(ask))) return;
  await action.run();
  emit("action", action.label);
}

const menuItems = computed<HeaderMoreItem[]>(() => [
  ...split.value.more.map((a) => ({
    label: a.label,
    icon: a.icon,
    danger: a.danger,
    testid: a.testid,
    onSelect: () => void act(a),
  })),
  ...props.more,
]);

// Escape leaves selection, unless a layer above (a sheet, a menu, the confirm)
// answered it first or the key is aimed at a field.
function onKey(e: KeyboardEvent) {
  if (e.key !== "Escape" || e.defaultPrevented) return;
  if (document.querySelector('[role="dialog"], [role="alertdialog"], [role="menu"]')) return;
  e.preventDefault();
  emit("done");
}
onMounted(() => window.addEventListener("keydown", onKey));
onBeforeUnmount(() => window.removeEventListener("keydown", onKey));
</script>

<template>
  <div class="app-selection-bar" role="toolbar" :aria-label="`${noun.other} selected`" data-testid="selection-bar">
    <span class="app-selection-bar__count type-meta tabular-nums" aria-live="polite" data-testid="selection-bar-count">
      {{ live }}
    </span>
    <div class="app-selection-bar__verbs">
      <AppButton
        v-for="a in split.bar"
        :key="a.label"
        size="sm"
        :variant="a.danger ? 'destructive' : 'secondary'"
        :disabled="!count"
        :data-testid="a.testid ?? 'selection-bar-action'"
        @click="act(a)"
      >
        <Icon v-if="a.icon" :name="a.icon" class="size-4 mr-1" aria-hidden="true" />
        {{ a.label }}
      </AppButton>
      <AppHeaderMore v-if="menuItems.length" :items="menuItems" all-widths />
    </div>
    <AppButton size="sm" variant="ghost" data-testid="selection-bar-done" @click="emit('done')">Done</AppButton>
  </div>
</template>

<style scoped>
/* Above the tab bar (its measured height, --app-dock-h, and its 1rem offset)
   and the home indicator, as the pinned composer sits. Chrome, so a solid
   surface. Below the slide-overs (60) and sheets (70). */
.app-selection-bar {
  position: fixed;
  z-index: 45;
  left: 0.75rem;
  right: 0.75rem;
  bottom: calc(var(--app-dock-h, 4.5rem) + 1.5rem + var(--safe-bottom, 0px));
  display: flex;
  align-items: center;
  gap: 0.5rem;
  min-height: 3.25rem;
  padding: 0.375rem 0.375rem 0.375rem 1rem;
  border-radius: 1rem;
  background: var(--theme-bg-elevated);
  box-shadow: var(--card-shadow);
  color: var(--theme-text-primary);
}
.app-selection-bar__count {
  flex: 1 1 auto;
  min-width: 0;
  white-space: nowrap;
}
.app-selection-bar__verbs {
  display: flex;
  align-items: center;
  gap: 0.375rem;
}
.app-selection-bar :deep(button) {
  min-height: 44px;
}
</style>
