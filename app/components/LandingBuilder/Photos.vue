<script setup lang="ts">
// A section's photos: add several at once, drop them in, drag to reorder, and
// caption each. Their shape follows the kind of section.
import { useBuilderImages } from "#core/app/composables/useLandingBuilder";
import type { PickedFile } from "#core/app/composables/useOrgStorage";
import { usePhotoDrop } from "#core/app/composables/usePhotoDrop";
import type { LandingImage } from "#core/shared/utils/landing";

const props = withDefaults(defineProps<{ limit?: number }>(), { limit: Infinity });
const model = defineModel<LandingImage[]>({ required: true });
const emit = defineEmits<{ (e: "show-all"): void }>();

const { fileUrl, library } = useBuilderImages();
const photo = (file: string): LandingImage => ({ file, caption_title: "", caption_body: "", fit: "cover" });
const add = (ids: string[]) => (model.value = [...model.value, ...ids.map(photo)]);
const { addFiles, busy, status } = usePhotoDrop(add);

function onChoose(e: Event) {
  const input = e.target as HTMLInputElement;
  const files = [...(input.files ?? [])];
  input.value = "";
  void addFiles(files);
}
const onPick = (files: PickedFile[]) => add(files.map((f) => f.id).filter((id): id is string => !!id));
const unseen = computed(() => (Number.isFinite(props.limit) ? Math.max(0, model.value.filter((p) => p.file).length - props.limit) : 0));
</script>

<template>
  <div class="space-y-2">
    <div class="flex flex-wrap items-center justify-between gap-2">
      <p class="text-sm font-medium t-text">Photos</p>
      <div class="flex items-center gap-1.5">
        <AppButton as="label" variant="outline" size="sm" class="cursor-pointer has-focus-visible:ring-2 has-focus-visible:ring-ring" :class="{ 'pointer-events-none opacity-60': busy }">
          <input type="file" accept="image/*" multiple class="sr-only" :disabled="busy" @change="onChoose" />
          <Icon name="lucide:upload" class="mr-1.5 size-4" /> {{ status || "Add photos" }}
        </AppButton>
        <StorageFilePickerButton v-if="library !== false" accept="image" source="image" label="Library" icon="lucide:folder-open" variant="outline" size="sm" :multiple="true" @select="onPick" />
      </div>
    </div>
    <p v-if="!model.length" class="rounded-lg border border-dashed t-border px-3 py-5 text-center text-sm t-text-muted">Drop photos anywhere on this section.</p>
    <LandingBuilderRows v-else v-model="model" noun="photo" :name-of="(p: LandingImage) => p.caption_title ?? ''">
      <template #default="{ item, index }">
        <img v-if="item.file" :src="fileUrl(item.file, 'small')" alt="" class="h-16 w-24 shrink-0 rounded-md object-cover" :class="{ 'opacity-40': index >= limit }" />
        <span v-else class="flex h-16 w-24 shrink-0 items-center justify-center rounded-md border border-dashed t-border t-text-muted"><Icon name="lucide:image" class="size-5" /></span>
        <div class="min-w-0 flex-1 space-y-1">
          <AppInput v-model="item.caption_title" placeholder="Caption (optional)" :aria-label="`Caption of photo ${index + 1}`" />
          <AppInput v-model="item.caption_body" placeholder="A few more words (optional)" :aria-label="`More about photo ${index + 1}`" />
        </div>
      </template>
    </LandingBuilderRows>
    <p v-if="unseen" class="flex flex-wrap items-center gap-x-2 text-sm t-text-muted" role="status">
      This kind of section shows only the first photo.
      <AppButton type="button" variant="link" size="sm" class="h-auto p-0" @click="emit('show-all')">Show them all</AppButton>
    </p>
  </div>
</template>
