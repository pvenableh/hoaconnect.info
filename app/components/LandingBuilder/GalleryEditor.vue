<script setup lang="ts">
// Inline editor for the Gallery section (single instance; lives on
// landing.gallery). Hand-picked images (upload/library) or a live storage folder.
import { useLandingBuilderContext } from "#core/app/composables/useLandingBuilder";
import type { PickedFile } from "#core/app/composables/useOrgStorage";
import { toast } from "vue-sonner";
import { PREPARING_PHOTO, WEB_PHOTO_TYPES, fitForUpload } from "#core/app/utils/photo-upload";

const { landing, builder, uploadImage, fileUrl } = useLandingBuilderContext();
const g = computed(() => builder.ensureGallery());

const saving = useSaving();
/** A photo being redrawn to fit the 4 MB upload cap (fitForUpload). */
const preparing = ref(false);
async function onUpload(e: Event) {
  const picked = (e.target as HTMLInputElement).files?.[0];
  (e.target as HTMLInputElement).value = "";
  if (!picked) return;
  await saving.run(async () => {
    try {
      const ready = await fitForUpload(picked, { types: WEB_PHOTO_TYPES, preparing });
      if (ready.error) {
        toast.error(ready.error);
        return;
      }
      const id = await uploadImage(ready.file, "Gallery image");
      if (id) g.value.images.push(id);
    } catch {
      toast.error("Image upload failed");
    }
  });
}
function onPick(files: PickedFile[]) {
  for (const f of files) if (f?.id) g.value.images.push(f.id);
}

const SOURCES = [
  { value: "manual", label: "Picked by hand" },
  { value: "folder", label: "From a folder" },
];
// A folder takes over only once one is chosen: until then the site keeps the
// photos picked by hand (with no folder the public page reads the whole library).
const from = ref<string>(g.value.source);
watch(from, (v) => {
  if (v === "manual") g.value.source = "manual";
  else if (g.value.folder) g.value.source = "folder";
});
function onFolder(id: string | null) {
  if (!id) return;
  g.value.folder = id;
  g.value.source = "folder";
}
const removeImage = (i: number) => g.value.images.splice(i, 1);
</script>

<template>
  <div v-if="landing.gallery" class="space-y-4">
    <div class="space-y-1.5">
      <Label>Title</Label>
      <AppInput v-model="landing.gallery.caption" placeholder="A Closer Look" />
    </div>
    <div class="space-y-1.5">
      <Label>Photos</Label>
      <AppSegmentedControl v-model="from" :items="SOURCES" size="sm" label="Where the photos come from" />
    </div>

    <template v-if="from === 'manual'">
      <div class="flex items-center justify-between">
        <Label>Images</Label>
        <div class="flex items-center gap-1.5">
          <label class="inline-flex">
            <input type="file" accept="image/*" class="hidden" @change="onUpload" />
            <span class="inline-flex items-center gap-1.5 rounded-md border t-border px-2.5 h-8 text-xs font-medium cursor-pointer hover:t-bg-subtle" :class="{ 'opacity-60 pointer-events-none': saving.is() }">
              <Icon :name="saving.is() ? 'lucide:loader-circle' : 'lucide:upload'" class="w-3.5 h-3.5" :class="{ 'animate-spin': saving.is() }" /> {{ preparing ? PREPARING_PHOTO : saving.is() ? "Uploading…" : "Upload" }}
            </span>
          </label>
          <StorageFilePickerButton accept="image" source="image" label="Library" icon="lucide:folder-open" variant="outline" size="sm" :multiple="true" @select="onPick" />
        </div>
      </div>
      <AppEmptyState
        v-if="!landing.gallery.images.length"
        size="sm"
        icon="lucide:images"
        title="No images yet"
        description="Upload photos, or pick them from your library."
      />
      <div v-else class="flex flex-wrap gap-3">
        <div v-for="(id, j) in landing.gallery.images" :key="id" class="relative">
          <img :src="fileUrl(id, 'small')" class="h-20 w-28 object-cover rounded border t-border" />
          <AppButton
            type="button"
            variant="destructive"
            size="icon"
            class="absolute -top-2 -right-2 size-6 shadow"
            title="Remove image"
            aria-label="Remove image"
            @click="removeImage(j)"
          >
            <Icon name="lucide:x" class="w-3.5 h-3.5" />
          </AppButton>
        </div>
      </div>
    </template>

    <template v-else>
      <p v-if="landing.gallery.source === 'folder' && !landing.gallery.folder" class="text-sm text-warning" role="alert">
        No folder is chosen, so every photo in your files shows on your site, including receipts and photos sent in messages. Choose a folder below.
      </p>
      <LandingBuilderFolderPicker :model-value="landing.gallery.folder || null" @update:model-value="onFolder" />
    </template>
  </div>
</template>
