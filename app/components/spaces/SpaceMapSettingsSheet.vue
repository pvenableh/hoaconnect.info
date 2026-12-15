<!--
  SpacesSpaceMapSettingsSheet — a new map, or a map's title, kind and grid size
  (docs/spec-spaces.md, "Maps"). A floor plan takes its image in the editor; a
  grid is rows × columns (1–40 each). A map's kind changes only while none of
  its spaces is placed (the route refuses otherwise, 409 `placed`), so the
  sheet warns first and says what to do. Shrinking a grid under its placed
  cells is refused too, naming the spaces in the way.
-->
<script setup lang="ts">
import { toast } from "vue-sonner";
import type { SpaceMap } from "#core/app/composables/useSpaces";
import { MAX_GRID_SIZE, MAX_SPACE_MAP_TITLE_LENGTH, MIN_GRID_SIZE, type SpaceMapKind } from "#core/shared/spaces/records";

const props = withDefaults(defineProps<{ open: boolean; map?: SpaceMap | null }>(), { map: null });
const emit = defineEmits<{ "update:open": [value: boolean]; saved: [map: SpaceMap] }>();
const isOpen = computed({ get: () => props.open, set: (v) => emit("update:open", v) });

const spacesApi = useSpaces();
const title = ref("");
const kind = ref<SpaceMapKind>("floor_plan");
const rows = ref("2");
const columns = ref("14");
const saving = useSaving();
const kinds = [
  { value: "floor_plan", label: "Floor plan", icon: "lucide:image" },
  { value: "grid", label: "Grid", icon: "lucide:grid-3x3" },
];

watch(
  () => props.open,
  (open) => {
    if (!open) return;
    title.value = props.map?.title ?? "";
    kind.value = props.map?.kind ?? "floor_plan";
    rows.value = String(props.map?.grid_rows ?? 2);
    columns.value = String(props.map?.grid_columns ?? 14);
  },
  { immediate: true }
);

const placed = computed(() => (props.map?.spaces ?? []).filter((s) => s.placement.kind !== "none").length);
const kindChanging = computed(() => !!props.map && kind.value !== props.map.kind);
const size = (v: string) => {
  const n = Number(v);
  return Number.isInteger(n) && n >= MIN_GRID_SIZE && n <= MAX_GRID_SIZE ? n : null;
};
const canSave = computed(() => {
  if (!title.value.trim()) return false;
  if (kindChanging.value && placed.value) return false;
  return kind.value !== "grid" || (size(rows.value) != null && size(columns.value) != null);
});

async function save() {
  if (!canSave.value) return;
  await saving.run(async () => {
    const input = {
      title: title.value.trim(),
      kind: kind.value,
      gridRows: kind.value === "grid" ? size(rows.value) : null,
      gridColumns: kind.value === "grid" ? size(columns.value) : null,
    };
    try {
      const { map } = props.map ? await spacesApi.updateMap(props.map.id, input) : await spacesApi.createMap(input);
      toast.success(props.map ? "Map saved" : "Map created");
      emit("saved", map);
      isOpen.value = false;
    } catch (e) {
      const err = spaceErrorOf(e, "Couldn't save the map.");
      toast.error(err.labels.length && !err.message.includes(err.labels[0]!) ? `${err.message} ${err.labels.join(", ")}` : err.message);
    }
  });
}
</script>

<template>
  <AppBottomSheet v-model:open="isOpen" :title="map ? 'Map settings' : 'New map'" description="A floor plan is an image with pins; a grid is rows and columns of cells." size="sm">
    <form id="space-map-form" :ref="saving.root" class="grid gap-4 py-4" @submit.prevent="save">
      <div class="grid gap-1.5">
        <Label for="space-map-title">Title</Label>
        <AppInput id="space-map-title" v-model="title" placeholder="Garage level P1" :maxlength="MAX_SPACE_MAP_TITLE_LENGTH" />
      </div>
      <div class="grid gap-1.5">
        <Label>Kind</Label>
        <AppSegmentedControl v-model="kind" :items="kinds" size="sm" fill label="Kind of map" />
        <p v-if="kindChanging && placed" role="alert" class="text-sm text-destructive">
          {{ placed }} {{ placed === 1 ? "space is" : "spaces are" }} placed on this map. Take them off in the editor first, then change its kind.
        </p>
        <p v-else-if="kindChanging && map?.kind === 'floor_plan' && map.image" class="text-xs t-text-muted">The uploaded plan is kept, but a grid doesn't show it.</p>
      </div>
      <div v-if="kind === 'grid'" class="grid grid-cols-2 gap-3">
        <div class="grid gap-1.5">
          <Label for="space-map-rows">Rows</Label>
          <AppInput id="space-map-rows" v-model="rows" inputmode="numeric" :aria-invalid="size(rows) == null" />
        </div>
        <div class="grid gap-1.5">
          <Label for="space-map-columns">Columns</Label>
          <AppInput id="space-map-columns" v-model="columns" inputmode="numeric" :aria-invalid="size(columns) == null" />
        </div>
        <p class="col-span-2 text-xs t-text-muted">{{ MIN_GRID_SIZE }}–{{ MAX_GRID_SIZE }} each. Cells can stay empty.</p>
      </div>
    </form>
    <template #footer>
      <AppButton type="button" variant="ghost" @click="isOpen = false">Cancel</AppButton>
      <AppButton type="submit" form="space-map-form" :saving="saving.is()" :disabled="!canSave">{{ map ? "Save" : "Create" }}</AppButton>
    </template>
  </AppBottomSheet>
</template>
