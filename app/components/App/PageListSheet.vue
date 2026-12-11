<script setup lang="ts">
// The page list as a sheet (calm shell P4c): the open app's pages, or, behind
// More, the pages of every app the tab bar has no room for. The sheet, its
// focus trap and the return of focus to the opener are AppBottomSheet's.
import type { FloorGroup } from "#core/shared/nav/shell";

defineProps<{
  open: boolean;
  /** The sheet's name: the app, or "More". */
  title: string;
  lists: { id: string; title: string; groups: FloorGroup[] }[];
  activeId?: string | null;
}>();
const emit = defineEmits<{ "update:open": [value: boolean] }>();
</script>

<template>
  <AppBottomSheet :open="open" :title="title" always-sheet close-button :confirm-discard="false" @update:open="emit('update:open', $event)">
    <div class="app-page-sheet" :class="{ 'app-page-sheet--one': lists.length === 1 }" data-page-list-sheet>
      <AppFloorList
        v-for="list in lists"
        :key="list.id"
        :title="list.title"
        :groups="list.groups"
        :active-id="activeId"
        @select="emit('update:open', false)"
      />
    </div>
  </AppBottomSheet>
</template>

<style scoped>
.app-page-sheet {
  --app-floors-w: 100%;
}
.app-page-sheet :deep(.app-floors) {
  height: auto;
  padding: 0 0 0.75rem;
  overflow: visible;
  border-right: 0;
  background: transparent;
}
/* One list: the sheet's own title already names the app. */
.app-page-sheet--one :deep(.app-floors__head) {
  display: none;
}
.app-page-sheet :deep(.app-floors__item) {
  align-items: center;
  min-height: 44px;
  font-size: 1rem;
}
</style>
