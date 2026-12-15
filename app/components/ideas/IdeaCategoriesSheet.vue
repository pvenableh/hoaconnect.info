<!--
  IdeasIdeaCategoriesSheet — the community's idea categories, edited where they
  are used (docs/spec-ideas.md, "Pages" › Categories; Decided 7): add, rename,
  drag to reorder, archive and bring back. A category an idea is filed under is
  archived, never deleted; the route refuses (409 `in_use`) and the sheet says
  so. Each change is saved as it is made, so there is no Save button.
-->
<script setup lang="ts">
import { toast } from "vue-sonner";
import type { IdeaCategory } from "#core/app/composables/useIdeas";
import { MAX_ACTIVE_CATEGORIES, MAX_CATEGORY_LABEL_LENGTH } from "#core/shared/ideas/records";
import { failureReason } from "#core/shared/failure-reason";

const props = defineProps<{ open: boolean; categories: IdeaCategory[] }>();
const emit = defineEmits<{ "update:open": [value: boolean]; changed: [] }>();

const ideas = useIdeas();
const { prompt, confirm } = useConfirm();
const isOpen = computed({ get: () => props.open, set: (v) => emit("update:open", v) });

const list = ref<IdeaCategory[]>([]);
watch(
  () => props.categories,
  (next) => {
    list.value = [...next].sort((a, b) => a.sort - b.sort);
  },
  { immediate: true }
);
const active = computed(() => list.value.filter((c) => !c.archived));
const archived = computed(() => list.value.filter((c) => c.archived));

const newLabel = ref("");
const saving = useSaving();

async function run(key: string, work: () => Promise<unknown>, fallback: string) {
  const ok = await saving.run(key, async () => {
    try {
      await work();
      emit("changed");
      return true;
    } catch (e: any) {
      toast.error(failureReason(e, fallback));
      return false;
    }
  });
  return ok === true;
}

async function add() {
  const label = newLabel.value.trim();
  if (!label) return;
  if (await run("add", () => ideas.addCategory(label), "Couldn't add the category.")) newLabel.value = "";
}

async function rename(c: IdeaCategory) {
  const label = await prompt({
    title: "Rename category",
    label: "Name",
    defaultValue: c.label,
    required: true,
    maxLength: MAX_CATEGORY_LABEL_LENGTH,
    confirmLabel: "Rename",
    save: async (text) => {
      if (text === c.label) return;
      await ideas.updateCategory(c.id, { label: text }).catch((e: any) => {
        throw new Error(failureReason(e, "Couldn't rename it."));
      });
    },
  });
  if (label && label !== c.label) emit("changed");
}

const setArchived = (c: IdeaCategory, value: boolean) =>
  run(`archive:${c.id}`, () => ideas.updateCategory(c.id, { archived: value }), value ? "Couldn't archive it." : "Couldn't bring it back.");

async function remove(c: IdeaCategory) {
  const ok = await confirm({
    title: `Delete "${c.label}"?`,
    body: "Only a category no idea is filed under can be deleted. One in use is archived instead.",
    destructive: true,
  });
  if (!ok) return;
  const inUse = await saving.run(`delete:${c.id}`, async () => {
    try {
      await ideas.deleteCategory(c.id);
      emit("changed");
    } catch (e: any) {
      if (e?.data?.data?.reason === "in_use" || e?.data?.reason === "in_use" || e?.statusCode === 409) return true;
      toast.error(failureReason(e, "Couldn't delete it."));
    }
  });
  if (!inUse) return;
  const archive = await confirm({
    title: `Ideas are filed under "${c.label}"`,
    body: "Archive it instead: those ideas keep it, and new ideas can't choose it.",
    confirmLabel: "Archive",
  });
  if (archive) await setArchived(c, true);
}

/** The new order names every category once, archived ones after the active. */
async function reorder(next: IdeaCategory[]) {
  const ids = [...next, ...archived.value].map((c) => c.id);
  const before = list.value;
  list.value = [...next, ...archived.value];
  // Refused: back to the order that is saved, not the one that isn't.
  if (!(await run("order", () => ideas.reorderCategories(ids), "Couldn't save the order."))) list.value = before;
}
</script>

<template>
  <AppBottomSheet
    v-model:open="isOpen"
    title="Categories"
    :description="`What members file ideas under. Drag to reorder; up to ${MAX_ACTIVE_CATEGORIES} in use at once.`"
    size="md"
    :confirm-discard="false"
  >
    <div :ref="saving.root" class="grid gap-4 py-4" data-testid="idea-categories">
      <form class="flex gap-2" @submit.prevent="add">
        <Label for="idea-category-new" class="sr-only">New category</Label>
        <AppInput id="idea-category-new" v-model="newLabel" placeholder="New category" :maxlength="MAX_CATEGORY_LABEL_LENGTH" class="min-w-0 flex-1" />
        <AppButton type="submit" class="shrink-0" :saving="saving.is('add')" :disabled="!newLabel.trim()">Add</AppButton>
      </form>

      <AppSortable
        :model-value="active"
        item-key="id"
        label="categories"
        :item-name="(c: IdeaCategory) => c.label"
        handle=".idea-category-grip"
        orientation="vertical"
        class="space-y-1"
        :disabled="saving.active.value"
        @update:model-value="reorder"
      >
        <template #item="{ element, index, count, moveTo }">
          <div class="flex items-center gap-1 rounded-lg border t-border px-2 py-1 text-sm t-text" :data-category="element.id">
            <span class="idea-category-grip cursor-grab t-text-muted" aria-hidden="true"><Icon name="lucide:grip-vertical" class="size-4" /></span>
            <span class="min-w-0 flex-1 truncate">{{ element.label }}</span>
            <!-- On a phone, drag or Alt + arrows reorder; the buttons need the width -->
            <AppButton type="button" size="icon" variant="ghost" class="size-7 hidden sm:inline-flex" :disabled="index === 0" :aria-label="`Move ${element.label} up`" @click="moveTo(index - 1)">
              <Icon name="lucide:chevron-up" class="size-4" />
            </AppButton>
            <AppButton type="button" size="icon" variant="ghost" class="size-7 hidden sm:inline-flex" :disabled="index === count - 1" :aria-label="`Move ${element.label} down`" @click="moveTo(index + 1)">
              <Icon name="lucide:chevron-down" class="size-4" />
            </AppButton>
            <AppButton type="button" size="icon" variant="ghost" class="size-7" :aria-label="`Rename ${element.label}`" @click="rename(element)">
              <Icon name="lucide:pencil" class="size-4" />
            </AppButton>
            <AppButton type="button" size="icon" variant="ghost" class="size-7" :aria-label="`Archive ${element.label}`" @click="setArchived(element, true)">
              <Icon name="lucide:archive" class="size-4" />
            </AppButton>
            <AppButton type="button" size="icon" variant="ghost" class="size-7" :aria-label="`Delete ${element.label}`" @click="remove(element)">
              <Icon name="lucide:trash-2" class="size-4" />
            </AppButton>
          </div>
        </template>
      </AppSortable>

      <section v-if="archived.length" class="grid gap-1" aria-labelledby="idea-categories-archived">
        <h3 id="idea-categories-archived" class="type-label t-text-muted">Archived</h3>
        <p class="text-xs t-text-muted">Ideas filed under these keep them. New ideas can't choose them.</p>
        <div v-for="c in archived" :key="c.id" class="flex items-center gap-2 rounded-lg border t-border px-2 py-1 text-sm t-text-secondary">
          <span class="min-w-0 flex-1 truncate">{{ c.label }}</span>
          <AppButton type="button" size="sm" variant="ghost" :saving="saving.is(`archive:${c.id}`)" @click="setArchived(c, false)">Bring back</AppButton>
          <AppButton type="button" size="icon" variant="ghost" class="size-7" :aria-label="`Delete ${c.label}`" @click="remove(c)">
            <Icon name="lucide:trash-2" class="size-4" />
          </AppButton>
        </div>
      </section>
    </div>
    <template #footer>
      <AppButton type="button" @click="isOpen = false">Done</AppButton>
    </template>
  </AppBottomSheet>
</template>
