<!--
  SpacesSpaceAssignSheet — assign a space to a unit (docs/spec-spaces.md,
  "Assigning"). Opened from a space (pick the unit) or from a unit (pick one of
  the free spaces). The start date defaults to today and may be backdated,
  never set in the future; the route decides (today in the community's zone).
  A space already taken is assigned only with "Replace", which ends the
  current assignment the day before the new one starts.
-->
<script setup lang="ts">
import { toast } from "vue-sonner";
import type { RunnerSpace, Space } from "#core/app/composables/useSpaces";
import { MAX_ASSIGNMENT_NOTE_LENGTH } from "#core/shared/spaces/records";

const props = withDefaults(
  defineProps<{
    open: boolean;
    /** Assign this space: the sheet asks for the unit. */
    space?: RunnerSpace | null;
    /** Assign to this unit: the sheet asks for a free space. */
    unitId?: string | null;
    unitNumber?: string | null;
  }>(),
  { space: null, unitId: null, unitNumber: null }
);
const emit = defineEmits<{ "update:open": [value: boolean]; done: [space: RunnerSpace] }>();
const isOpen = computed({ get: () => props.open, set: (v) => emit("update:open", v) });

const spacesApi = useSpaces();
// The page awaited useSelectedOrg; the sheet only reads the selection (no async setup in a sheet).
const selectedOrgId = useState<string | null>("selectedOrgId", () => null);
const { list: listUnits } = useDirectusItems("hoa_units");

const unitChoice = ref("");
const spaceChoice = ref("");
const startsOn = ref<string | null>(null);
const note = ref("");
const replace = ref(false);
const saving = useSaving();

const today = () => {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
};

const units = ref<{ value: string; label: string }[]>([]);
const freeSpaces = ref<RunnerSpace[]>([]);
const loading = ref(false);

async function load() {
  loading.value = true;
  try {
    if (props.space) {
      if (!selectedOrgId.value) return;
      const rows = (await listUnits({
        fields: ["id", "unit_number"],
        filter: { organization: { _eq: selectedOrgId.value }, status: { _eq: "active" } },
        sort: ["unit_number"],
        limit: -1,
      } as never)) as { id: string; unit_number: string | null }[];
      units.value = (rows ?? [])
        .filter((u) => u.id !== props.space?.unit?.id)
        .map((u) => ({ value: u.id, label: `Unit ${u.unit_number ?? "—"}` }))
        .sort((a, b) => a.label.localeCompare(b.label, undefined, { numeric: true }));
    } else {
      const { spaces } = await spacesApi.list({ status: "available" });
      freeSpaces.value = spaces.filter((s: Space): s is RunnerSpace => s.kind === "full");
    }
  } catch (e) {
    toast.error(spaceErrorOf(e, "Couldn't load the choices.").message);
  } finally {
    loading.value = false;
  }
}

watch(
  () => props.open,
  (open) => {
    if (!open) return;
    unitChoice.value = "";
    spaceChoice.value = "";
    startsOn.value = today();
    note.value = "";
    replace.value = false;
    void load();
  },
  { immediate: true }
);

const spaceOptions = computed(() => freeSpaces.value.map((s) => ({ value: s.id, label: `${s.label} · ${s.type.label}` })));
const taken = computed(() => props.space?.status === "assigned" && !!props.space.unit);
const title = computed(() => (props.space ? `Assign ${props.space.label}` : `Assign a space to unit ${props.unitNumber ?? ""}`.trim()));
const canSave = computed(() => {
  if (props.space) return !!unitChoice.value && (!taken.value || replace.value);
  return !!spaceChoice.value && !!props.unitId;
});

async function save() {
  if (!canSave.value) return;
  const spaceId = props.space?.id ?? spaceChoice.value;
  const unitId = props.space ? unitChoice.value : props.unitId!;
  await saving.run(async () => {
    try {
      const res = await spacesApi.assign(spaceId, {
        unitId,
        startsOn: startsOn.value || null,
        note: note.value.trim() || null,
        replace: taken.value ? replace.value : undefined,
      });
      toast.success(`${res.space.label} assigned to unit ${res.space.unit?.unit_number ?? ""}`.trim());
      emit("done", res.space);
      isOpen.value = false;
    } catch (e) {
      toast.error(spaceErrorOf(e, "Couldn't assign the space.").message);
    }
  });
}
</script>

<template>
  <AppBottomSheet v-model:open="isOpen" :title="title" description="The unit's residents are told in the app." size="sm">
    <form id="space-assign-form" :ref="saving.root" class="grid gap-4 py-4" @submit.prevent="save">
      <div v-if="space" class="grid gap-1.5">
        <Label for="space-assign-unit">Unit</Label>
        <AppCombobox id="space-assign-unit" v-model="unitChoice" :options="units" :disabled="loading" placeholder="Choose a unit" empty-text="No unit matches." />
      </div>
      <div v-else class="grid gap-1.5">
        <Label for="space-assign-space">Space</Label>
        <AppCombobox
          id="space-assign-space"
          v-model="spaceChoice"
          :options="spaceOptions"
          :disabled="loading"
          placeholder="Choose a free space"
          empty-text="No free space matches."
        />
        <p v-if="!loading && !freeSpaces.length" class="text-xs t-text-muted">Every space is taken or out of service.</p>
      </div>

      <div v-if="taken" class="grid gap-2">
        <p class="text-sm t-text-secondary">{{ space!.label }} is assigned to unit {{ space!.unit!.unit_number }}.</p>
        <label class="flex items-center justify-between gap-3 text-sm t-text">
          <span>Replace: end unit {{ space!.unit!.unit_number }}'s assignment the day before</span>
          <AppSwitch v-model="replace" data-testid="space-assign-replace" />
        </label>
      </div>

      <div class="grid gap-1.5">
        <Label for="space-assign-start">Starts</Label>
        <DateInput id="space-assign-start" v-model="startsOn" :max="today()" />
        <p class="text-xs t-text-muted">Today, or earlier to record an older arrangement.</p>
      </div>
      <div class="grid gap-1.5">
        <Label for="space-assign-note">Note <span class="t-text-muted">(optional, board only)</span></Label>
        <AppTextarea id="space-assign-note" v-model="note" rows="2" :maxlength="MAX_ASSIGNMENT_NOTE_LENGTH" />
      </div>
    </form>
    <template #footer>
      <AppButton type="button" variant="ghost" @click="isOpen = false">Cancel</AppButton>
      <AppButton type="submit" form="space-assign-form" :saving="saving.is()" saving-label="Assigning…" :disabled="!canSave">Assign</AppButton>
    </template>
  </AppBottomSheet>
</template>
