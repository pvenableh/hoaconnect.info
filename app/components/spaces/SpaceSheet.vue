<!--
  SpacesSpaceSheet — one space for whoever runs spaces (docs/spec-spaces.md,
  "Pages" › Run): edit its label, type, map and notes; its assignment history
  (newest first) and the unit's vehicles on it; mark it out of service or back
  in service; delete it while it has no history (Delete is not offered once
  it has any; should the route still refuse, the sheet offers out of service). Assign and Release are
  the page's, so the table and the sheet share one flow.
-->
<script setup lang="ts">
import { vehicleName } from "#core/shared/spaces/vehicles";
import { toast } from "vue-sonner";
import type { RunnerSpace, SpaceAssignment, SpaceMap, SpaceType, SpaceVehicle } from "#core/app/composables/useSpaces";
import { MAX_SPACE_LABEL_LENGTH, MAX_SPACE_MEMBER_NOTE_LENGTH, MAX_SPACE_NOTES_LENGTH, spaceSheetActions } from "#core/shared/spaces/records";

const props = defineProps<{ open: boolean; spaceId: string | null; types: SpaceType[]; maps: SpaceMap[] }>();
const emit = defineEmits<{
  "update:open": [value: boolean];
  changed: [];
  assign: [space: RunnerSpace];
  release: [space: RunnerSpace];
}>();
const isOpen = computed({ get: () => props.open, set: (v) => emit("update:open", v) });

const spacesApi = useSpaces();
const { confirm } = useConfirm();
const { getUrl } = useDirectusFiles();
const NONE = "none";

const space = ref<RunnerSpace | null>(null);
const history = ref<SpaceAssignment[]>([]);
const vehicles = ref<SpaceVehicle[]>([]);
const loading = ref(false);
const saving = useSaving();
const form = reactive({ label: "", typeId: NONE, mapId: NONE, memberNote: "", notes: "" });

function fill(s: RunnerSpace) {
  form.label = s.label;
  form.typeId = s.type.id ?? NONE;
  form.mapId = s.map?.id ?? NONE;
  form.memberNote = s.member_note ?? "";
  form.notes = s.notes ?? "";
}

/** A reread keeps what is typed and not saved, unless `refill` (it was just saved). */
async function load(refill = false) {
  if (!props.spaceId) return;
  loading.value = true;
  try {
    const res = await spacesApi.get(props.spaceId);
    if (res.space.kind !== "full") throw new Error("Not a runner's view");
    const unsaved = !refill && space.value?.id === res.space.id && dirty.value;
    space.value = res.space;
    history.value = res.history ?? [];
    vehicles.value = res.vehicles ?? [];
    if (!unsaved) fill(res.space);
  } catch (e) {
    toast.error(spaceErrorOf(e, "Couldn't open the space.").message);
    isOpen.value = false;
  } finally {
    loading.value = false;
  }
}
watch(
  () => [props.open, props.spaceId] as const,
  ([open]) => {
    if (open) void load();
    else space.value = null;
  },
  { immediate: true }
);
defineExpose({ reload: () => load() });

const typeChoices = computed(() => props.types.filter((t) => !t.archived || t.id === space.value?.type.id));
const dirty = computed(() => {
  const s = space.value;
  if (!s) return false;
  return (
    form.label.trim() !== s.label ||
    form.typeId !== (s.type.id ?? NONE) ||
    form.mapId !== (s.map?.id ?? NONE) ||
    form.memberNote.trim() !== (s.member_note ?? "") ||
    form.notes.trim() !== (s.notes ?? "")
  );
});

async function run(key: string, work: () => Promise<unknown>, fallback: string, done?: string) {
  return saving.run(key, async () => {
    try {
      await work();
      if (done) toast.success(done);
      emit("changed");
      await load(key === "save");
      return true;
    } catch (e) {
      toast.error(spaceErrorOf(e, fallback).message);
      return false;
    }
  });
}

async function save() {
  const s = space.value;
  if (!s || !dirty.value) return;
  const mapChanged = form.mapId !== (s.map?.id ?? NONE);
  if (mapChanged && s.placement.kind !== "none") {
    const ok = await confirm({ title: "Move to another map?", body: `${s.label} loses its place on ${s.map?.title ?? "its map"}. Place it again in the new map's editor.`, confirmLabel: "Move" });
    if (!ok) return;
  }
  await run(
    "save",
    () =>
      spacesApi.update(s.id, {
        label: form.label.trim(),
        typeId: form.typeId === NONE ? null : form.typeId,
        mapId: form.mapId === NONE ? null : form.mapId,
        memberNote: form.memberNote.trim() || null,
        notes: form.notes.trim() || null,
      }),
    "Couldn't save the space.",
    "Saved"
  );
}

const setStatus = (status: "available" | "out_of_service") =>
  space.value &&
  run("status", () => spacesApi.update(space.value!.id, { status }), "Couldn't change the status.", status === "out_of_service" ? "Marked out of service" : "Back in service");

async function remove() {
  const s = space.value;
  if (!s) return;
  const ok = await confirm({ title: `Delete ${s.label}?`, body: "It was never assigned, so nothing of it stays on record.", confirmLabel: "Delete", destructive: true });
  if (!ok) return;
  const hasHistory = await saving.run("delete", async () => {
    try {
      await spacesApi.remove(s.id);
      toast.success(`${s.label} deleted`);
      emit("changed");
      isOpen.value = false;
    } catch (e) {
      const err = spaceErrorOf(e, "Couldn't delete it.");
      if (err.reason === "has_history" && s.status === "available") return true;
      toast.error(err.message);
    }
  });
  if (!hasHistory) return;
  const out = await confirm({ title: `${s.label} has a history`, body: "It stays on record. Mark it out of service so no one is assigned it.", confirmLabel: "Mark out of service" });
  if (out) await setStatus("out_of_service");
}

const actions = computed(() => spaceSheetActions(space.value?.status, history.value.length));

const fmt = (d: string | null) => (d ? new Date(`${d.slice(0, 10)}T00:00:00`).toLocaleDateString(undefined, { year: "numeric", month: "short", day: "numeric" }) : "");
const carName = (v: SpaceVehicle) => vehicleName(v) || "Vehicle";
</script>

<template>
  <AppBottomSheet v-model:open="isOpen" :title="space?.label ?? 'Space'" :description="space ? `${space.type.label}${space.map ? ` · ${space.map.title}` : ''}` : undefined" size="lg" :dirty="dirty">
    <div v-if="loading && !space" class="py-12 flex justify-center"><span class="spinner-ios" role="status" aria-label="Loading the space" /></div>
    <div v-else-if="space" :ref="saving.root" class="grid gap-6 py-4" data-testid="space-sheet">
      <section class="flex flex-wrap items-center gap-2" aria-label="Status">
        <SpacesSpaceStatusChip :status="space.status" />
        <span v-if="space.unit" class="text-sm t-text">Unit {{ space.unit.unit_number }}<template v-if="space.starts_on"> since {{ fmt(space.starts_on) }}</template></span>
        <span class="flex-1" />
        <AppButton type="button" v-if="space.status === 'available'" size="sm" @click="emit('assign', space)">Assign</AppButton>
        <AppButton type="button" v-if="space.status === 'assigned'" size="sm" variant="outline" @click="emit('assign', space)">Replace</AppButton>
        <AppButton type="button" v-if="space.status === 'assigned'" size="sm" variant="outline" @click="emit('release', space)">Release</AppButton>
      </section>

      <form id="space-edit-form" class="grid gap-4" @submit.prevent="save">
        <div class="grid gap-1.5">
          <Label for="space-edit-label">Label</Label>
          <AppInput id="space-edit-label" v-model="form.label" :maxlength="MAX_SPACE_LABEL_LENGTH" />
        </div>
        <div class="grid grid-cols-2 gap-3">
          <div class="grid gap-1.5">
            <Label for="space-edit-type">Type</Label>
            <Select v-model="form.typeId">
              <AppSelectTrigger id="space-edit-type" class="w-full"><SelectValue /></AppSelectTrigger>
              <AppSelectContent>
                <SelectItem v-for="t in typeChoices" :key="t.id" :value="t.id">{{ t.label }}</SelectItem>
                <SelectItem :value="NONE">No type</SelectItem>
              </AppSelectContent>
            </Select>
          </div>
          <div class="grid gap-1.5">
            <Label for="space-edit-map">Map</Label>
            <Select v-model="form.mapId">
              <AppSelectTrigger id="space-edit-map" class="w-full"><SelectValue /></AppSelectTrigger>
              <AppSelectContent>
                <SelectItem :value="NONE">No map</SelectItem>
                <SelectItem v-for="m in maps" :key="m.id" :value="m.id">{{ m.title }}</SelectItem>
              </AppSelectContent>
            </Select>
          </div>
        </div>
        <div class="grid gap-1.5">
          <Label for="space-edit-member-note">Note for the unit</Label>
          <AppInput id="space-edit-member-note" v-model="form.memberNote" :maxlength="MAX_SPACE_MEMBER_NOTE_LENGTH" placeholder="Shown to the unit it is assigned to" />
        </div>
        <div class="grid gap-1.5">
          <Label for="space-edit-notes">Board notes</Label>
          <AppTextarea id="space-edit-notes" v-model="form.notes" rows="2" :maxlength="MAX_SPACE_NOTES_LENGTH" placeholder="Only those who run spaces see these" />
        </div>
      </form>

      <section class="grid gap-2" aria-labelledby="space-sheet-vehicles">
        <h3 id="space-sheet-vehicles" class="type-label t-text-muted">Vehicles on it</h3>
        <ul v-if="vehicles.length" class="divide-y t-border-divider">
          <li v-for="v in vehicles" :key="v.id" class="flex items-center gap-2 py-2 text-sm">
            <span class="size-8 shrink-0 rounded-lg overflow-hidden t-bg-subtle flex items-center justify-center">
              <img v-if="v.image" :data-tone="v.image_tone ?? undefined" :src="getUrl(v.image, { width: 64, height: 64, fit: 'cover' }) || ''" alt="" class="size-full object-cover" />
              <Icon v-else name="lucide:car" class="size-4 t-text-muted" />
            </span>
            <span class="min-w-0 truncate t-text">{{ carName(v) }}</span>
            <span v-if="v.license_plate" class="text-xs t-text-muted shrink-0">{{ v.license_plate }}</span>
          </li>
        </ul>
        <p v-else class="text-sm t-text-muted">No vehicle uses it. Vehicles are linked from the unit's records.</p>
      </section>

      <section class="grid gap-2" aria-labelledby="space-sheet-history">
        <h3 id="space-sheet-history" class="type-label t-text-muted">History</h3>
        <ol v-if="history.length" class="divide-y t-border-divider">
          <li v-for="h in history" :key="h.id" class="py-2 text-sm">
            <p class="t-text">
              Unit {{ h.unit_number }} · {{ fmt(h.starts_on) }} → {{ h.ends_on ? fmt(h.ends_on) : "now" }}
            </p>
            <p class="text-xs t-text-muted">
              <template v-if="h.assigned_by">Assigned by {{ h.assigned_by }}</template><template v-if="h.ended_by"> · ended by {{ h.ended_by }}</template><template v-if="h.note"> · {{ h.note }}</template>
            </p>
          </li>
        </ol>
        <p v-else class="text-sm t-text-muted">Never assigned.</p>
      </section>

      <section class="flex flex-wrap gap-2" aria-label="More">
        <AppButton type="button" v-if="actions.outOfService" variant="outline" size="sm" :saving="saving.is('status')" @click="setStatus('out_of_service')">Mark out of service</AppButton>
        <AppButton type="button" v-if="actions.backInService" variant="outline" size="sm" :saving="saving.is('status')" @click="setStatus('available')">Back in service</AppButton>
        <AppButton type="button" v-if="actions.delete" variant="ghost" size="sm" class="text-destructive" :saving="saving.is('delete')" saving-label="Deleting…" @click="remove">Delete</AppButton>
      </section>
    </div>
    <template #footer>
      <AppButton type="button" variant="ghost" @click="isOpen = false">Close</AppButton>
      <AppButton type="submit" form="space-edit-form" :saving="saving.is('save')" :disabled="!dirty">Save</AppButton>
    </template>
  </AppBottomSheet>
</template>
