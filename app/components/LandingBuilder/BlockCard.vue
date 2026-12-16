<script setup lang="ts">
// One section on the builder canvas: drag handle, type badge, show/hide toggle,
// duplicate (content only), remove, and an expand-to-edit inline editor chosen by
// block type. The hero is a separate pinned card (HeroCard) — this handles every
// reorderable section. Mirrors EmailBuilder/BlockItem.
//
// Another host (the page editor) reuses the card for its own block types: it
// passes `label`/`icon`/`subtitle` for a type this card does not know, an
// optional `warning` line, and its own editor in the `editor` slot.
import type { LandingBlock, LandingBlockType } from "#core/shared/utils/landing";
import { SECTION_KINDS, type SectionKind, type SketchKind } from "#core/shared/landing/sketches";
import { contentKind, photoLimit } from "#core/shared/landing/section-kinds";
import { useOptionalLandingBuilderContext } from "#core/app/composables/useLandingBuilder";
import { usePhotoDrop } from "#core/app/composables/usePhotoDrop";
import { toast } from "vue-sonner";

const props = defineProps<{
  block: LandingBlock | { id: string; type: string; enabled: boolean; [k: string]: any };
  isFirst: boolean;
  isLast: boolean;
  expanded: boolean;
  label?: string;
  icon?: string;
  subtitle?: string;
  /** A line flagged under the title (a record the block names is gone). */
  warning?: string | null;
}>();
const emit = defineEmits<{
  (e: "remove", id: string): void;
  (e: "move", payload: { id: string; direction: "up" | "down" }): void;
  (e: "duplicate", id: string): void;
  (e: "update:expanded", value: boolean): void;
}>();

type Meta = { label: string; hint: string; sketch?: SketchKind; icon: string };
const kindMeta = (kind: SectionKind): Meta => ({ ...SECTION_KINDS.find((k) => k.kind === kind)!, sketch: kind, icon: "lucide:square" });
const BLOCK_META: Record<Exclude<LandingBlockType, "content">, Meta> = {
  about: { label: "About", icon: "lucide:text", hint: "A short description of your community" },
  amenities: { label: "Amenities", icon: "lucide:sparkles", hint: "Highlights shown in a grid" },
  listings: kindMeta("listings"),
  faq: kindMeta("questions"),
  board: { label: "Board", icon: "lucide:users", hint: "Your board of directors" },
  contact: kindMeta("closing"),
  location: { label: "Map and area", icon: "lucide:map-pin", hint: "Map, scores and nearby places" },
  gallery: { label: "Gallery", icon: "lucide:images", hint: "Photos from your library, edge to edge" },
};

const meta = computed<Meta>(() => {
  if (props.block.type === "content") return kindMeta(contentKind(props.block as LandingBlock));
  return BLOCK_META[props.block.type as keyof typeof BLOCK_META] ?? { label: "Section", icon: "lucide:square", hint: "" };
});
const title = computed(() => props.label ?? (props.block.title || props.block.category || meta.value.label));
const subtitle = computed(() => props.subtitle ?? (title.value === meta.value.label ? meta.value.hint : meta.value.label));
/** The drawing beside the title; a host's own block type brings an icon instead. */
const sketch = computed(() => (props.icon ? undefined : meta.value.sketch));
const iconName = computed(() => props.icon ?? meta.value.icon);

// Photos dropped anywhere on a written section's card, open or closed, join it;
// on the Gallery's, its hand-picked photos (a Closing without a Gallery section
// edits those as its strip).
const ctx = useOptionalLandingBuilderContext();
const intoGallery = computed(
  () =>
    !!ctx &&
    (props.block.type === "gallery" ||
      (props.block.type === "contact" && props.block.look === "closing" && !!ctx.landing.value.gallery && !ctx.builder.has("gallery")))
);
const takesPhotos = computed(() => props.block.type === "content" || intoGallery.value);
const { addFiles, status: dropStatus } = usePhotoDrop((ids) => {
  if (intoGallery.value) {
    ctx?.builder.ensureGallery().images.push(...ids);
    return;
  }
  const block = props.block as LandingBlock;
  block.images = [...(block.images ?? []), ...ids.map((file) => ({ file, caption_title: "", caption_body: "", fit: "cover" as const }))];
});
function onFiles(files: File[]) {
  if (!takesPhotos.value) return void toast.error("This section doesn't take photos here. Drop them on a written section or the Gallery.");
  if (intoGallery.value && ctx?.landing.value.gallery?.source === "folder")
    return void toast.error("These photos come from a folder. Add the photos to that folder, or switch to Picked by hand.");
  if (props.block.type === "content" && !photoLimit(props.block.layout)) return void toast.error("A Numbers section doesn't show photos. Drop them on another section.");
  emit("update:expanded", true);
  void addFiles(files);
}
</script>

<template>
  <AppDropTarget
    v-slot="{ over }"
    :accepts="['Files']"
    class="rounded-xl border t-border t-bg overflow-hidden"
    :class="{ 'opacity-60': !block.enabled }"
    @files="onFiles"
  >
    <p v-if="over && takesPhotos" class="px-3 py-2 text-sm t-text-accent">Drop to add your photos</p>
    <div class="flex items-center gap-2 px-2.5 py-2">
      <!-- A span, not a button: Firefox won't start a drag on a button. Canvas moves the section on the arrow keys. -->
      <span
        class="drag-handle cursor-grab active:cursor-grabbing t-text-muted shrink-0 rounded focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
        role="button"
        tabindex="0"
        title="Drag to reorder, or press the up and down arrow keys"
        :aria-label="`Move ${title}: press the up or down arrow key`"
      >
        <Icon name="lucide:grip-vertical" class="w-4 h-4" />
      </span>
      <!-- The whole name opens the section; the pencil does the same from the keyboard. -->
      <div class="flex min-w-0 flex-1 cursor-pointer items-center gap-2" data-testid="section-name" @click="emit('update:expanded', !expanded)">
        <LandingBuilderSketch v-if="sketch" :kind="sketch" class="w-12 shrink-0 rounded border t-border t-text" />
        <Icon v-else :name="iconName" class="w-4 h-4 t-text-accent shrink-0" />
        <div class="min-w-0 flex-1">
          <div class="text-sm font-medium t-text truncate">{{ title }}</div>
          <div class="text-xs t-text-muted truncate">{{ dropStatus || subtitle }}</div>
          <div v-if="warning" class="text-xs text-destructive flex items-center gap-1 mt-0.5">
            <Icon name="lucide:triangle-alert" class="w-3.5 h-3.5 shrink-0" />
            <span class="truncate">{{ warning }}</span>
          </div>
        </div>
      </div>

      <div class="flex items-center gap-0.5 shrink-0">
        <AppSwitch v-model="block.enabled" class="mr-1" title="Show or hide" :aria-label="`Show ${title} on the site`" />
        <button
          type="button"
          class="p-1.5 rounded-md hover:t-bg-subtle"
          :class="expanded ? 'text-primary' : 't-text-secondary'"
          title="Edit"
          :aria-label="`Edit ${title}`"
          :aria-expanded="expanded"
          @click="emit('update:expanded', !expanded)"
        >
          <Icon name="lucide:pencil" class="w-4 h-4" />
        </button>
        <button
          type="button"
          class="p-1.5 rounded-md hover:bg-red-50 hover:text-red-600 t-text-secondary dark:hover:bg-red-500/10"
          title="Remove"
          :aria-label="`Remove ${title}`"
          @click="emit('remove', block.id)"
        >
          <Icon name="lucide:trash-2" class="w-4 h-4" />
        </button>
      </div>
    </div>

    <div v-if="expanded" class="border-t t-border px-3 py-3 t-bg-subtle/50">
      <slot v-if="$slots.editor" name="editor" :block="block" />
      <LandingBuilderContentEditor v-else-if="block.type === 'content'" :block="(block as LandingBlock)" />
      <div v-else-if="block.type === 'location'" class="space-y-4">
        <LandingBuilderHeadFields :block="(block as LandingBlock)" label-placeholder="Location" />
        <LandingBuilderLocationEditor />
      </div>
      <div v-else-if="block.type === 'gallery'" class="space-y-4">
        <LandingBuilderHeadFields :block="(block as LandingBlock)" label-placeholder="A Closer Look" />
        <LandingBuilderGalleryEditor />
      </div>
      <LandingBuilderListingsEditor v-else-if="block.type === 'listings'" :block="(block as LandingBlock)" />
      <LandingBuilderFaqEditor v-else-if="block.type === 'faq'" :block="(block as LandingBlock)" />
      <LandingBuilderAmenitiesEditor v-else-if="block.type === 'amenities'" />
      <LandingBuilderAboutEditor v-else-if="block.type === 'about'" />
      <LandingBuilderContactEditor v-else-if="block.type === 'contact'" :block="(block as LandingBlock)" />
      <LandingBuilderBoardEditor v-else-if="block.type === 'board'" />
    </div>
  </AppDropTarget>
</template>
