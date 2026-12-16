<script setup lang="ts">
// Inline editor for the Gallery section (single instance; lives on
// landing.gallery). Hand-picked images (upload/library) or a live storage folder.
// The Closing shows the same photos as a strip and edits them here too (`strip`).
import { useLandingBuilderContext } from "#core/app/composables/useLandingBuilder";
import type { PickedFile } from "#core/app/composables/useOrgStorage";
import { usePhotoDrop } from "#core/app/composables/usePhotoDrop";

defineProps<{ strip?: boolean }>();
const { landing, builder, fileUrl } = useLandingBuilderContext();
const g = computed(() => builder.ensureGallery());

/** A photo already in the strip isn't added twice. */
const add = (ids: string[]) => (g.value.images = [...new Set([...g.value.images, ...ids])]);
const { addFiles, busy, status } = usePhotoDrop(add);
function onChoose(e: Event) {
  const input = e.target as HTMLInputElement;
  const files = [...(input.files ?? [])];
  input.value = "";
  void addFiles(files);
}
const onPick = (files: PickedFile[]) => add(files.map((f) => f?.id).filter((id): id is string => !!id));
const photos = computed({
  get: () => g.value.images.map((id) => ({ id })),
  set: (next) => (g.value.images = next.map((p) => p.id)),
});

const SOURCES = [
  { value: "manual", label: "Picked by hand" },
  { value: "folder", label: "From a folder" },
];
// A folder takes over only once one is chosen: until then the site keeps the
// photos picked by hand (with no folder the public page shows none).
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
    <div v-if="!strip" class="space-y-1.5">
      <Label>Title</Label>
      <AppInput v-model="landing.gallery.caption" placeholder="A Closer Look" />
    </div>
    <div class="space-y-1.5">
      <Label>{{ strip ? "Photo strip above it" : "Photos" }}</Label>
      <AppSegmentedControl v-model="from" :items="SOURCES" size="sm" label="Where the photos come from" />
    </div>

    <template v-if="from === 'manual'">
      <div class="flex flex-wrap items-center gap-1.5">
        <AppButton as="label" variant="outline" size="sm" class="cursor-pointer has-focus-visible:ring-2 has-focus-visible:ring-ring" :class="{ 'pointer-events-none opacity-60': busy }">
          <input type="file" accept="image/*" multiple class="sr-only" :disabled="busy" @change="onChoose" />
          <Icon name="lucide:upload" class="mr-1.5 size-4" /> {{ status || "Add photos" }}
        </AppButton>
        <StorageFilePickerButton accept="image" source="image" label="Library" icon="lucide:folder-open" variant="outline" size="sm" :multiple="true" @select="onPick" />
      </div>
      <p v-if="!photos.length" class="rounded-lg border border-dashed t-border px-3 py-5 text-center text-sm t-text-muted">Drop photos anywhere on this section.</p>
      <template v-else>
        <AppSortable v-model="photos" item-key="id" label="photo" :undo="false" class="flex flex-wrap gap-3">
          <template #item="{ element, index }">
            <div class="relative cursor-grab active:cursor-grabbing" title="Drag to reorder">
              <img :src="fileUrl(element.id, 'small')" :alt="`Photo ${index + 1}`" class="h-20 w-28 rounded border t-border object-cover" draggable="false" />
              <AppButton
                type="button"
                variant="destructive"
                size="icon"
                class="absolute -top-2 -right-2 size-6 shadow"
                title="Remove photo. Alt and an arrow key moves it."
                :aria-label="`Remove photo ${index + 1}`"
                @click="removeImage(index)"
              >
                <Icon name="lucide:x" class="w-3.5 h-3.5" />
              </AppButton>
            </div>
          </template>
        </AppSortable>
        <p class="text-xs t-text-muted">Drag to reorder, or drop more photos here.</p>
      </template>
    </template>

    <template v-else>
      <p v-if="landing.gallery.source === 'folder' && !landing.gallery.folder" class="text-sm text-warning" role="alert">
        No folder is chosen, so this section has no photos to show. Choose a folder below.
      </p>
      <LandingBuilderFolderPicker :model-value="landing.gallery.folder || null" @update:model-value="onFolder" />
    </template>
  </div>
</template>
