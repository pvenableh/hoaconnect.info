<!--
  SpacesSpaceTypesEditor — the community's space types (docs/spec-spaces.md,
  Decided 5), edited like the idea categories: add, rename, pick an icon from
  the allowed list, drag to reorder, archive and bring back. A type a space is
  filed under is archived, never deleted; the route refuses (409 `in_use`) and
  the editor offers to archive instead. Each change is saved as it is made.
-->
<script setup lang="ts">
import { toast } from "vue-sonner";
import type { SpaceType, SpaceTypes } from "#core/app/composables/useSpaces";
import { MAX_ACTIVE_SPACE_TYPES, MAX_SPACE_TYPE_LABEL_LENGTH } from "#core/shared/spaces/records";
import { DEFAULT_SPACE_TYPE_ICON, type SpaceTypeIcon } from "#core/shared/spaces/types";

const props = defineProps<{ types: SpaceTypes }>();
const emit = defineEmits<{ changed: [] }>();

const spacesApi = useSpaces();
const { prompt, confirm } = useConfirm();

const list = ref<SpaceType[]>([]);
watch(
  () => props.types.types,
  (next) => {
    list.value = [...next].sort((a, b) => a.sort - b.sort);
  },
  { immediate: true }
);
const active = computed(() => list.value.filter((t) => !t.archived));
const archived = computed(() => list.value.filter((t) => t.archived));
const icons = computed<SpaceTypeIcon[]>(() => (props.types.icons?.length ? props.types.icons : [DEFAULT_SPACE_TYPE_ICON]));
const canEdit = computed(() => props.types.canEdit);

const newLabel = ref("");
const newIcon = ref<SpaceTypeIcon>(DEFAULT_SPACE_TYPE_ICON);
const saving = useSaving();

async function run(key: string, work: () => Promise<unknown>, fallback: string) {
  return saving.run(key, async () => {
    try {
      await work();
      emit("changed");
      return true;
    } catch (e) {
      toast.error(spaceErrorOf(e, fallback).message);
      return false;
    }
  });
}

async function add() {
  const label = newLabel.value.trim();
  if (!label) return;
  if (await run("add", () => spacesApi.addType({ label, icon: newIcon.value }), "Couldn't add the type.")) {
    newLabel.value = "";
    newIcon.value = DEFAULT_SPACE_TYPE_ICON;
  }
}

async function rename(t: SpaceType) {
  const label = await prompt({ title: "Rename type", label: "Name", defaultValue: t.label, required: true, maxLength: MAX_SPACE_TYPE_LABEL_LENGTH, confirmLabel: "Rename",
    save: async (text) => {
      if (text === t.label) return;
      await spacesApi.updateType(t.id, { label: text }).catch((e) => {
        throw new Error(spaceErrorOf(e, "Couldn't rename it.").message);
      });
    },
  });
  if (label && label !== t.label) emit("changed");
}

const setIcon = (t: SpaceType, icon: unknown) =>
  typeof icon === "string" &&
  icon !== t.icon &&
  saving.run(
    `icon:${t.id}`,
    async () => {
      try {
        await spacesApi.updateType(t.id, { icon: icon as SpaceTypeIcon });
        // The picked icon stays while the page rereads the types.
        list.value = list.value.map((x) => (x.id === t.id ? { ...x, icon: icon as SpaceTypeIcon } : x));
        emit("changed");
      } catch (e) {
        toast.error(spaceErrorOf(e, "Couldn't change the icon.").message);
      }
    },
    { choice: icon },
  );

const setArchived = (t: SpaceType, value: boolean) =>
  run(`archive:${t.id}`, () => spacesApi.updateType(t.id, { archived: value }), value ? "Couldn't archive it." : "Couldn't bring it back.");

async function remove(t: SpaceType) {
  const ok = await confirm({ title: `Delete "${t.label}"?`, body: "Only a type no space is filed under can be deleted. One in use is archived instead.", destructive: true });
  if (!ok) return;
  const inUse = await saving.run(`delete:${t.id}`, async () => {
    try {
      await spacesApi.removeType(t.id);
      emit("changed");
    } catch (e) {
      const err = spaceErrorOf(e, "Couldn't delete it.");
      if (err.reason === "in_use") return true;
      toast.error(err.message);
    }
  });
  if (!inUse) return;
  const archive = await confirm({ title: `Spaces are filed under "${t.label}"`, body: "Archive it instead: those spaces keep it, and new spaces can't choose it.", confirmLabel: "Archive" });
  if (archive) await setArchived(t, true);
}

/** The new order names every type once, archived ones after the active. */
async function reorder(next: SpaceType[]) {
  const ids = [...next, ...archived.value].map((t) => t.id);
  const before = list.value;
  list.value = [...next, ...archived.value];
  // Refused: back to the order that is saved, not the one that isn't.
  if (!(await run("order", () => spacesApi.reorderTypes(ids), "Couldn't save the order."))) list.value = before;
}
</script>

<template>
  <div :ref="saving.root" class="grid gap-4" data-testid="space-types">
    <p class="text-sm t-text-muted">What the community's spaces are. Drag to reorder; up to {{ MAX_ACTIVE_SPACE_TYPES }} in use at once.</p>

    <form v-if="canEdit" class="flex gap-2" @submit.prevent="add">
      <Label for="space-type-new" class="sr-only">New type</Label>
      <Select v-model="newIcon">
        <AppSelectTrigger class="w-16 shrink-0" aria-label="Icon for the new type">
          <Icon :name="`lucide:${newIcon}`" class="size-4" />
        </AppSelectTrigger>
        <AppSelectContent>
          <SelectItem v-for="i in icons" :key="i" :value="i" :aria-label="i">
            <Icon :name="`lucide:${i}`" class="size-4" />
          </SelectItem>
        </AppSelectContent>
      </Select>
      <AppInput id="space-type-new" v-model="newLabel" placeholder="New type" :maxlength="MAX_SPACE_TYPE_LABEL_LENGTH" class="min-w-0 flex-1" />
      <AppButton type="submit" class="shrink-0" :saving="saving.is('add')" :disabled="!newLabel.trim()">Add</AppButton>
    </form>

    <AppSortable
      :model-value="active"
      item-key="id"
      label="space types"
      :item-name="(t: SpaceType) => t.label"
      handle=".space-type-grip"
      orientation="vertical"
      class="space-y-1"
      :disabled="saving.active.value || !canEdit"
      @update:model-value="reorder"
    >
      <template #item="{ element, index, count, moveTo }">
        <div class="flex items-center gap-1 rounded-lg border t-border px-2 py-1 text-sm t-text" :data-type="element.id">
          <span v-if="canEdit" class="space-type-grip cursor-grab t-text-muted" aria-hidden="true"><Icon name="lucide:grip-vertical" class="size-4" /></span>
          <Select v-if="canEdit" :model-value="saving.choice(`icon:${element.id}`, element.icon)" @update:model-value="setIcon(element, $event)">
            <AppSelectTrigger class="w-16 h-8 shrink-0" :aria-label="`Icon for ${element.label}`">
              <Icon :name="`lucide:${saving.choice(`icon:${element.id}`, element.icon)}`" class="size-4" />
            </AppSelectTrigger>
            <AppSelectContent>
              <SelectItem v-for="i in icons" :key="i" :value="i" :aria-label="i">
                <Icon :name="`lucide:${i}`" class="size-4" />
              </SelectItem>
            </AppSelectContent>
          </Select>
          <Icon v-else :name="`lucide:${element.icon}`" class="size-4 t-text-muted" />
          <span class="min-w-0 flex-1 truncate">{{ element.label }}</span>
          <template v-if="canEdit">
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
          </template>
        </div>
      </template>
    </AppSortable>

    <section v-if="archived.length" class="grid gap-1" aria-labelledby="space-types-archived">
      <h3 id="space-types-archived" class="type-label t-text-muted">Archived</h3>
      <p class="text-xs t-text-muted">Spaces filed under these keep them. New spaces can't choose them.</p>
      <div v-for="t in archived" :key="t.id" class="flex items-center gap-2 rounded-lg border t-border px-2 py-1 text-sm t-text-secondary">
        <Icon :name="`lucide:${t.icon}`" class="size-4 t-text-muted" />
        <span class="min-w-0 flex-1 truncate">{{ t.label }}</span>
        <template v-if="canEdit">
          <AppButton type="button" size="sm" variant="ghost" :saving="saving.is(`archive:${t.id}`)" @click="setArchived(t, false)">Bring back</AppButton>
          <AppButton type="button" size="icon" variant="ghost" class="size-7" :aria-label="`Delete ${t.label}`" @click="remove(t)">
            <Icon name="lucide:trash-2" class="size-4" />
          </AppButton>
        </template>
      </div>
    </section>
  </div>
</template>
