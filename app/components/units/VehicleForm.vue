<script setup lang="ts">
import { toast } from "vue-sonner";
import { PREPARING_PHOTO, WEB_PHOTO_TYPES, fitForUpload } from "#core/app/utils/photo-upload";
import type { VehicleRecord, UnitRecordMember } from "#core/app/composables/useUnitRecords";
import { dateInputToTimestamp, timestampToDateInput } from "#core/shared/units/record-dates";

const props = defineProps<{
  members: UnitRecordMember[];
  record?: VehicleRecord | null;
  /** The vehicle's unit: its current spaces are the choices for the space. */
  unitId?: string | null;
}>();
const emit = defineEmits<{ (e: "submit", payload: Record<string, any>): void; (e: "cancel"): void }>();

const { upload, getUrl } = useDirectusFiles();
/** A photo being redrawn to fit the 4 MB upload cap (fitForUpload). */
const preparing = ref(false);

const memberId = ref<string>(props.record?.member_id?.id || props.members[0]?.id || "");
const make = ref(props.record?.make || "");
const model = ref(props.record?.model || "");
const color = ref(props.record?.color || "");
const year = ref(props.record?.year || "");
const licensePlate = ref(props.record?.license_plate || "");
// The space replaces the free-text spot (docs/spec-spaces.md, "Vehicles move
// to spaces"): one of the unit's current spaces, or none.
const originalSpace = props.record?.space?.id ?? "";
const spaceId = ref<string>(originalSpace);
const { list: listSpaces } = useSpaces();
const spaceOptions = ref<{ id: string; label: string }[]>([]);
const spacesLoaded = ref(false);
onMounted(async () => {
  if (!props.unitId) return;
  try {
    // A runner gets the unit's spaces by filter; anyone else only their own, so filter again.
    const { spaces } = await listSpaces({ unit: props.unitId });
    spaceOptions.value = spaces.filter((s) => s.unit?.id === props.unitId).map((s) => ({ id: s.id, label: s.label }));
    if (originalSpace && !spaceOptions.value.some((s) => s.id === originalSpace) && props.record?.space) {
      spaceOptions.value.unshift({ id: originalSpace, label: props.record.space.label });
    }
    spacesLoaded.value = true;
  } catch (err) {
    console.error("Couldn't load the unit's spaces:", err);
  }
});
const imageId = ref<string | null>(props.record?.image || null);
const startDate = ref(timestampToDateInput(props.record?.start_date));
const uploading = ref(false);
const submitting = ref(false);

const imageUrl = computed(() => (imageId.value ? getUrl(imageId.value, { width: 96, height: 96, fit: "cover" }) : null));

const onFile = async (e: Event) => {
  const picked = (e.target as HTMLInputElement).files?.[0];
  (e.target as HTMLInputElement).value = "";
  if (!picked) return;
  const ready = await fitForUpload(picked, { types: WEB_PHOTO_TYPES, preparing });
  if (ready.error) {
    toast.error(ready.error);
    return;
  }
  const file = ready.file;
  uploading.value = true;
  try {
    const res: any = await upload(file, { title: `${make.value} ${model.value}`.trim() || "Vehicle photo" });
    imageId.value = res?.id || res?.data?.id || null;
  } catch (err) {
    console.error("Vehicle image upload failed:", err);
  } finally {
    uploading.value = false;
  }
};

const canSubmit = computed(() => make.value.trim() && memberId.value);

const submit = () => {
  if (!canSubmit.value || submitting.value) return;
  submitting.value = true;
  emit("submit", {
    member_id: memberId.value,
    make: make.value.trim(),
    model: model.value || null,
    color: color.value.trim() || null,
    year: year.value || null,
    license_plate: licensePlate.value || null,
    // Only a space someone chose: an unloaded list never clears one.
    ...(spacesLoaded.value && spaceId.value !== originalSpace ? { space: spaceId.value || null } : {}),
    image: imageId.value,
    start_date: dateInputToTimestamp(startDate.value) ?? undefined,
  });
};
</script>

<template>
  <form class="space-y-4" novalidate @submit.prevent="submit">
    <div class="flex items-center gap-3">
      <!-- allow-hairline-surface — a 64px photo WELL, not a card. The hairline is
           what shows the well is empty before a photo lands in it (the sibling
           empty state next to it is the same box, dashed). Swapping it for the
           refracted rim would put an inner top highlight across the top of the
           uploaded photo, which reads as glare on the image rather than an edge
           around the box. -->
      <div class="w-16 h-16 rounded-xl overflow-hidden t-bg-subtle flex items-center justify-center shrink-0 border t-border">
        <img v-if="imageUrl" :src="imageUrl" alt="" class="w-full h-full object-cover" />
        <Icon v-else name="lucide:car" class="w-6 h-6 t-text-muted" />
      </div>
      <label class="text-sm t-text-secondary cursor-pointer inline-flex items-center gap-1.5 hover:t-text">
        <Icon v-if="uploading || preparing" name="lucide:loader-2" class="w-4 h-4 animate-spin" />
        <Icon v-else name="lucide:upload" class="w-4 h-4" />
        {{ preparing ? PREPARING_PHOTO : imageId ? "Replace photo" : "Add photo" }}
        <input type="file" accept="image/*" class="hidden" @change="onFile" />
      </label>
    </div>

    <div class="grid grid-cols-2 gap-3">
      <div>
        <label class="block text-sm font-medium t-text-secondary mb-1.5">Make *</label>
        <AppInput v-model="make" placeholder="e.g. Toyota" />
      </div>
      <div>
        <label class="block text-sm font-medium t-text-secondary mb-1.5">Model</label>
        <AppInput v-model="model" placeholder="e.g. Camry" />
      </div>
      <div>
        <label class="block text-sm font-medium t-text-secondary mb-1.5">Color</label>
        <AppInput v-model="color" placeholder="e.g. Black" />
      </div>
      <div>
        <label class="block text-sm font-medium t-text-secondary mb-1.5">Year</label>
        <AppInput v-model="year" placeholder="e.g. 2021" />
      </div>
      <div>
        <label class="block text-sm font-medium t-text-secondary mb-1.5">License plate</label>
        <AppInput v-model="licensePlate" placeholder="e.g. 7ABC123" />
      </div>
      <div>
        <label class="block text-sm font-medium t-text-secondary mb-1.5">Space</label>
        <select v-model="spaceId" class="w-full px-3 py-2 border rounded-md bg-background text-sm" :disabled="!spacesLoaded">
          <option value="">None</option>
          <option v-for="s in spaceOptions" :key="s.id" :value="s.id">{{ s.label }}</option>
        </select>
        <p v-if="spacesLoaded && !spaceOptions.length" class="text-xs t-text-muted mt-1">This unit has no space assigned.</p>
      </div>
      <div>
        <label class="block text-sm font-medium t-text-secondary mb-1.5">Responsible resident *</label>
        <select v-model="memberId" class="w-full px-3 py-2 border rounded-md bg-background text-sm">
          <option v-for="m in members" :key="m.id" :value="m.id">
            {{ m.first_name }} {{ m.last_name }}
          </option>
        </select>
      </div>
      <div>
        <label class="block text-sm font-medium t-text-secondary mb-1.5">Registered since</label>
        <DateInput v-model="startDate" />
      </div>
    </div>

    <div class="flex justify-end gap-2 pt-1">
      <AppButton type="button" variant="ghost" class="rounded-md" @click="emit('cancel')">Cancel</AppButton>
      <AppButton type="submit" class="rounded-md" :disabled="!canSubmit || submitting">
        <Icon v-if="submitting" name="lucide:loader-2" class="w-4 h-4 mr-1.5 animate-spin" />
        {{ record ? "Save" : "Add vehicle" }}
      </AppButton>
    </div>
  </form>
</template>
