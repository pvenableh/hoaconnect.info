<!--
  SpacesSpaceAddSheet — add spaces (docs/spec-spaces.md, "Pages" › Run): one
  space with its notes, or many at once from a pattern ("P-1 … P-28") or
  pasted labels, all of one type and on one map, like the units bulk-add
  sheet. The server refuses the whole batch when a label is taken; the sheet
  lists the labels it named so they can be fixed before trying again.
-->
<script setup lang="ts">
import { toast } from "vue-sonner";
import type { SpaceMap, SpaceType } from "#core/app/composables/useSpaces";
import { MAX_SPACE_LABEL_LENGTH, MAX_SPACE_MEMBER_NOTE_LENGTH, MAX_SPACE_NOTES_LENGTH } from "#core/shared/spaces/records";

const props = defineProps<{ open: boolean; types: SpaceType[]; maps: SpaceMap[] }>();
const emit = defineEmits<{ "update:open": [value: boolean]; added: [count: number] }>();
const isOpen = computed({ get: () => props.open, set: (v) => emit("update:open", v) });

const spacesApi = useSpaces();
const NONE = "none";

const mode = ref<"one" | "pattern" | "paste">("one");
const modes = [
  { value: "one", label: "One space" },
  { value: "pattern", label: "Pattern" },
  { value: "paste", label: "Paste labels" },
];
const label = ref("");
const pattern = ref("");
const pasted = ref("");
const typeId = ref<string>(NONE);
const mapId = ref<string>(NONE);
const notes = ref("");
const memberNote = ref("");
const saving = useSaving();
const refusal = ref<{ message: string; labels: string[] } | null>(null);

const activeTypes = computed(() => props.types.filter((t) => !t.archived));
watch(
  () => props.open,
  (open) => {
    if (!open) return;
    label.value = pattern.value = pasted.value = notes.value = memberNote.value = "";
    typeId.value = activeTypes.value[0]?.id ?? NONE;
    mapId.value = NONE;
    refusal.value = null;
  },
  { immediate: true }
);

// A refusal is about what was sent: editing the labels or switching mode takes it away.
watch([mode, label, pattern, pasted], () => {
  if (!saving.active.value) refusal.value = null;
});

const canSave = computed(() => {
  if (mode.value === "one") return !!label.value.trim();
  if (mode.value === "pattern") return !!pattern.value.trim();
  return !!pasted.value.trim();
});

async function save() {
  if (!canSave.value) return;
  await saving.run(async () => {
    refusal.value = null;
    const type = typeId.value === NONE ? null : typeId.value;
    const map = mapId.value === NONE ? null : mapId.value;
    try {
      if (mode.value === "one") {
        const { space } = await spacesApi.create({
          label: label.value.trim(),
          typeId: type,
          mapId: map,
          notes: notes.value.trim() || null,
          memberNote: memberNote.value.trim() || null,
        });
        toast.success(`${space.label} added`);
        emit("added", 1);
      } else {
        const res = await spacesApi.createMany({
          pattern: mode.value === "pattern" ? pattern.value.trim() : null,
          labels: mode.value === "paste" ? pasted.value : null,
          typeId: type,
          mapId: map,
        });
        toast.success(`${res.created} ${res.created === 1 ? "space" : "spaces"} added`);
        emit("added", res.created);
      }
      isOpen.value = false;
    } catch (e) {
      const err = spaceErrorOf(e, "Couldn't add the spaces.");
      refusal.value = { message: err.message, labels: err.labels };
    }
  });
}
</script>

<template>
  <AppBottomSheet v-model:open="isOpen" title="Add spaces" description="Labels are unique in the community; case and spacing are ignored." size="md">
    <form id="space-add-form" :ref="saving.root" class="grid gap-4 py-4" @submit.prevent="save">
      <AppSegmentedControl v-model="mode" :items="modes" size="sm" fill label="How to add" />

      <div v-if="mode === 'one'" class="grid gap-1.5">
        <Label for="space-add-label">Label</Label>
        <AppInput id="space-add-label" v-model="label" placeholder="P-14" :maxlength="MAX_SPACE_LABEL_LENGTH" />
      </div>
      <div v-else-if="mode === 'pattern'" class="grid gap-1.5">
        <Label for="space-add-pattern">Pattern</Label>
        <AppInput id="space-add-pattern" v-model="pattern" placeholder="P-1 … P-28" />
        <p class="text-xs t-text-muted">A first and a last label: "P-1 to P-28", "L01..L12". Up to 500 at once.</p>
      </div>
      <div v-else class="grid gap-1.5">
        <Label for="space-add-paste">Labels</Label>
        <AppTextarea id="space-add-paste" v-model="pasted" rows="5" placeholder="One per line, or separated by commas" />
      </div>

      <div class="grid grid-cols-2 gap-3">
        <div class="grid gap-1.5">
          <Label for="space-add-type">Type</Label>
          <Select v-model="typeId">
            <AppSelectTrigger id="space-add-type" class="w-full"><SelectValue /></AppSelectTrigger>
            <AppSelectContent>
              <SelectItem v-for="t in activeTypes" :key="t.id" :value="t.id">{{ t.label }}</SelectItem>
              <SelectItem :value="NONE">No type</SelectItem>
            </AppSelectContent>
          </Select>
        </div>
        <div class="grid gap-1.5">
          <Label for="space-add-map">Map</Label>
          <Select v-model="mapId">
            <AppSelectTrigger id="space-add-map" class="w-full"><SelectValue /></AppSelectTrigger>
            <AppSelectContent>
              <SelectItem :value="NONE">No map</SelectItem>
              <SelectItem v-for="m in maps" :key="m.id" :value="m.id">{{ m.title }}</SelectItem>
            </AppSelectContent>
          </Select>
        </div>
      </div>
      <p v-if="mapId !== NONE" class="text-xs t-text-muted -mt-2">Place them on the map in its editor.</p>

      <template v-if="mode === 'one'">
        <div class="grid gap-1.5">
          <Label for="space-add-member-note">Note for the unit <span class="t-text-muted">(optional)</span></Label>
          <AppInput id="space-add-member-note" v-model="memberNote" placeholder="Fob opens the left gate" :maxlength="MAX_SPACE_MEMBER_NOTE_LENGTH" />
        </div>
        <div class="grid gap-1.5">
          <Label for="space-add-notes">Board notes <span class="t-text-muted">(optional)</span></Label>
          <AppTextarea id="space-add-notes" v-model="notes" rows="2" placeholder="EV charger, low clearance" :maxlength="MAX_SPACE_NOTES_LENGTH" />
        </div>
      </template>

      <div v-if="refusal" role="alert" class="grid gap-1 text-sm">
        <p class="text-destructive">{{ refusal.message }}</p>
        <ul v-if="refusal.labels.length" class="flex flex-wrap gap-1" aria-label="Labels at fault">
          <li v-for="l in refusal.labels" :key="l" class="rounded-md px-2 py-0.5 text-xs bg-destructive/15 text-destructive">{{ l }}</li>
        </ul>
      </div>
    </form>
    <template #footer>
      <AppButton type="button" variant="ghost" @click="isOpen = false">Cancel</AppButton>
      <AppButton type="submit" form="space-add-form" :saving="saving.is()" saving-label="Adding…" :disabled="!canSave">Add</AppButton>
    </template>
  </AppBottomSheet>
</template>
