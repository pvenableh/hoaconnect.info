<!--
  IdeasIdeaFilters — the Ideas board's filters on a phone (docs/plan-ux-rollout.md
  W4.1, docs/ux-standards.md "Shapes"): one Filter button opening a sheet with
  category, status and sort; each applied filter as a chip that removes it. The
  desk keeps the page's inline selects. Both write the same models, so the board
  refetches the same way.
-->
<script setup lang="ts">
import type { IdeaSort } from "#core/shared/ideas/view";

interface Choice {
  value: string;
  label: string;
}

const props = defineProps<{
  /** The "no filter" value of category and status. */
  all: string;
  categoryItems: readonly Choice[];
  statusItems: readonly Choice[];
  sortItems: readonly { value: IdeaSort; label: string }[];
}>();
const category = defineModel<string>("category", { required: true });
const status = defineModel<string>("status", { required: true });
const sort = defineModel<IdeaSort>("sort", { required: true });

const open = ref(false);

const categoryLabel = (v: string) => (v === "none" ? "No category" : (props.categoryItems.find((c) => c.value === v)?.label ?? "Category"));
const chips = computed(() => {
  const out: { key: "category" | "status"; label: string }[] = [];
  if (category.value !== props.all) out.push({ key: "category", label: categoryLabel(category.value) });
  if (status.value !== props.all) out.push({ key: "status", label: props.statusItems.find((s) => s.value === status.value)?.label ?? status.value });
  return out;
});
function remove(key: "category" | "status") {
  if (key === "category") category.value = props.all;
  else status.value = props.all;
}
function clear() {
  category.value = props.all;
  status.value = props.all;
}
</script>

<template>
  <div class="flex flex-wrap items-center gap-2" data-testid="ideas-filter-bar">
    <AppButton variant="outline" size="sm" data-testid="ideas-filter-open" @click="open = true">
      <Icon name="lucide:sliders-horizontal" class="size-4 mr-1.5" aria-hidden="true" />
      Filter
    </AppButton>
    <AppButton
      v-for="c in chips"
      :key="c.key"
      variant="secondary"
      size="sm"
      :aria-label="`Remove filter: ${c.label}`"
      :data-testid="`ideas-chip-${c.key}`"
      @click="remove(c.key)"
    >
      {{ c.label }}
      <Icon name="lucide:x" class="size-3.5 ml-1" aria-hidden="true" />
    </AppButton>

    <AppBottomSheet v-model:open="open" title="Filter ideas" :detents="['medium', 'large']" :confirm-discard="false">
      <div class="space-y-4 py-2" data-testid="ideas-filter-sheet">
        <div class="space-y-1.5">
          <Label for="ideas-sheet-category" class="type-label t-text-muted">Category</Label>
          <Select v-model="category">
            <AppSelectTrigger id="ideas-sheet-category" class="w-full rounded-md" data-testid="ideas-sheet-category">
              <SelectValue />
            </AppSelectTrigger>
            <AppSelectContent>
              <SelectItem :value="all">All categories</SelectItem>
              <SelectItem v-for="c in categoryItems" :key="c.value" :value="c.value">{{ c.label }}</SelectItem>
              <SelectItem value="none">No category</SelectItem>
            </AppSelectContent>
          </Select>
        </div>
        <div class="space-y-1.5">
          <Label for="ideas-sheet-status" class="type-label t-text-muted">Status</Label>
          <Select v-model="status">
            <AppSelectTrigger id="ideas-sheet-status" class="w-full rounded-md" data-testid="ideas-sheet-status">
              <SelectValue />
            </AppSelectTrigger>
            <AppSelectContent>
              <SelectItem :value="all">Any status</SelectItem>
              <SelectItem v-for="s in statusItems" :key="s.value" :value="s.value">{{ s.label }}</SelectItem>
            </AppSelectContent>
          </Select>
        </div>
        <div class="space-y-1.5">
          <Label for="ideas-sheet-sort" class="type-label t-text-muted">Sort</Label>
          <Select v-model="sort">
            <AppSelectTrigger id="ideas-sheet-sort" class="w-full rounded-md" data-testid="ideas-sheet-sort">
              <SelectValue />
            </AppSelectTrigger>
            <AppSelectContent>
              <SelectItem v-for="s in sortItems" :key="s.value" :value="s.value">{{ s.label }}</SelectItem>
            </AppSelectContent>
          </Select>
        </div>
      </div>
      <template #footer>
        <AppButton v-if="chips.length" variant="outline" data-testid="ideas-filter-clear" @click="clear">Clear filters</AppButton>
        <AppButton data-testid="ideas-filter-done" @click="open = false">Done</AppButton>
      </template>
    </AppBottomSheet>
  </div>
</template>
