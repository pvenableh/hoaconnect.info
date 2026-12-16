<script setup lang="ts">
// Inline editor for the Contact section: how it looks, the closing's own words
// and photo, and the org's public phone/email (org fields on site.phone and
// site.email). Inquiry routing lives in Site settings.
import { useLandingBuilderContext } from "#core/app/composables/useLandingBuilder";
import type { ContactLook, LandingBlock } from "#core/shared/utils/landing";

const props = defineProps<{ block?: LandingBlock }>();
const { site, landing, builder } = useLandingBuilderContext();
const id = useId();

const LOOKS = [
  { look: "map", sketch: "contact-map", label: "Map and details" },
  { look: "closing", sketch: "closing", label: "Closing photo" },
] as const;

const hasGallery = computed(() => builder.has("gallery"));

// Edited in place, through a local handle.
const b = computed(() => props.block);
const look = computed<ContactLook>({
  get: () => b.value?.look ?? "map",
  set: (v) => {
    if (b.value) b.value.look = v;
  },
});
const photo = computed<string | null>({
  get: () => b.value?.images?.[0]?.file ?? null,
  set: (file) => {
    if (b.value) b.value.images = file ? [{ file, fit: "cover" }] : [];
  },
});
</script>

<template>
  <div class="space-y-4">
    <fieldset v-if="b" class="min-w-0">
      <legend class="mb-1.5 text-sm font-medium">How it looks</legend>
      <div class="grid max-w-sm grid-cols-2 gap-2">
        <label
          v-for="l in LOOKS"
          :key="l.look"
          class="flex min-w-0 cursor-pointer flex-col items-center gap-1.5 rounded-lg border p-2 transition-colors has-focus-visible:ring-2 has-focus-visible:ring-ring"
          :class="look === l.look ? 't-border-accent t-text-accent' : 't-border t-text-muted hover:t-bg-subtle'"
        >
          <input v-model="look" type="radio" class="sr-only" :name="`${id}-look`" :value="l.look" />
          <LandingBuilderSketch :kind="l.sketch" class="w-full max-w-32" />
          <span class="text-sm" :class="look === l.look ? 't-text' : ''">{{ l.label }}</span>
        </label>
      </div>
    </fieldset>

    <template v-if="b && look === 'closing'">
      <div class="space-y-1.5">
        <Label :for="`${id}-title`">Title</Label>
        <AppTextarea :id="`${id}-title`" v-model="b.title" rows="2" placeholder="Come and see it for yourself" />
      </div>
      <div class="space-y-1.5">
        <Label :for="`${id}-body`">Words</Label>
        <AppTextarea :id="`${id}-body`" v-model="b.body" rows="3" placeholder="A last line or two for someone who read this far." />
      </div>
      <div class="space-y-1.5">
        <p class="text-sm font-medium t-text">Photo</p>
        <LandingBuilderImageField v-model="photo" title="Closing photo" />
        <p class="text-xs t-text-muted">We darken it so the words stay easy to read.</p>
      </div>
      <!-- The strip draws the gallery's photos. With a Gallery section on the page they are edited there. -->
      <p v-if="hasGallery" class="text-sm t-text-muted">The photos from your Gallery section run in a strip above it.</p>
      <LandingBuilderGalleryEditor v-else-if="landing.gallery" strip />
      <AppButton v-else type="button" variant="outline" size="sm" @click="builder.ensureGallery()">
        <Icon name="lucide:plus" class="mr-1.5 size-4" /> Add a photo strip above it
      </AppButton>
    </template>

    <div class="grid grid-cols-1 sm:grid-cols-2 gap-3">
      <div class="space-y-1.5">
        <Label :for="`${id}-phone`">Phone</Label>
        <AppInput :id="`${id}-phone`" v-model="site.phone" placeholder="(555) 555-5555" />
      </div>
      <div class="space-y-1.5">
        <Label :for="`${id}-email`">Email</Label>
        <AppInput :id="`${id}-email`" v-model="site.email" placeholder="info@yourbuilding.com" />
      </div>
    </div>
  </div>
</template>
