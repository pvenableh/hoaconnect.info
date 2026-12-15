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

const saving = useSaving();
async function act(action: SelectionAction) {
  if (!props.count || saving.active.value) return;
  const ask = selectionConfirm(action, props.count, props.noun);
  if (ask && !(await confirm(ask))) return;
  await saving.run(action.label, async () => {
    await action.run();
    emit("action", action.label);
  });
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
  <div :ref="saving.root" class="app-selection-bar float-chrome" role="toolbar" :aria-label="`${noun.other} selected`" data-testid="selection-bar">
    <span class="app-selection-bar__count type-meta tabular-nums" aria-live="polite" data-testid="selection-bar-count">
      {{ live }}
    </span>
    <div class="app-selection-bar__verbs">
      <AppButton
        v-for="a in split.bar"
        :key="a.label"
        size="sm"
        :variant="a.danger ? 'destructive' : 'secondary'"
        :saving="saving.is(a.label)"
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
/* Above the app pill (--app-dock-h: its height and offset)
   and the home indicator, as the pinned composer sits. Chrome, so a solid
   surface. Below the slide-overs (60) and sheets (70). */
.app-selection-bar {
  position: fixed;
  z-index: 45;
  left: var(--float-inset);
  right: var(--float-inset);
  bottom: calc(var(--app-dock-h, 5.5rem) + var(--float-gap) + var(--safe-bottom, 0px));
  display: flex;
  align-items: center;
  gap: 0.5rem;
  min-height: 3.25rem;
  /* One row, so a capsule; the 44px buttons inside are capsules 6px in,
     which keeps the corners concentric. The edge is .float-chrome's. */
  padding: 0.375rem 0.375rem 0.375rem 1.25rem;
  border-radius: var(--shape-pill);
  background: var(--theme-bg-elevated);
  color: var(--theme-text-primary);
}
.app-selection-bar__count {
  flex: 1 1 auto;
  min-width: 0;
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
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
