<script setup lang="ts">
// Inline editor for the Amenities section. Amenities are hoa_amenities rows (org
// data, not landing config) — edited here on site.amenities and upserted/deleted
// on save by the page.
import { useLandingBuilderContext, type BuilderAmenity } from "#core/app/composables/useLandingBuilder";
import { iconFor } from "#core/shared/landing/icons";

const { site } = useLandingBuilderContext();

const PLAIN = "lucide:sparkles";
const add = () => site.amenities.push({ title: "", icon: PLAIN, description: "" });
/** A new amenity still on the plain icon takes one from its own words. */
function suggestIcon(a: BuilderAmenity) {
  if (!a.id && a.icon === PLAIN) a.icon = iconFor(a.title) || PLAIN;
}
function remove(i: number) {
  const a = site.amenities[i];
  if (a?.id) site.removedAmenityIds.push(a.id);
  site.amenities.splice(i, 1);
}
</script>

<template>
  <div class="space-y-3">
    <div class="flex items-center justify-between">
      <p class="text-sm t-text-muted">Highlights shown in a grid on your site.</p>
      <AppButton variant="outline" size="sm" @click="add">
        <Icon name="lucide:plus" class="w-4 h-4 mr-1.5" /> Add
      </AppButton>
    </div>
    <div v-if="!site.amenities.length" class="text-xs t-text-muted">No amenities yet.</div>
    <div v-for="(a, i) in site.amenities" :key="i" class="rounded-xl border t-border p-3 space-y-2">
      <div class="flex items-center gap-2">
        <LandingBuilderIconPicker v-model="a.icon" :text="`${a.title} ${a.description ?? ''}`" />
        <AppInput v-model="a.title" placeholder="Title (e.g. Rooftop Pool)" class="flex-1" @focusout="suggestIcon(a)" />
        <AppButton variant="ghost" size="sm" class="w-8 h-8 p-0" :aria-label="`Remove ${a.title || 'this amenity'}`" @click="remove(i)">
          <Icon name="lucide:trash-2" class="w-4 h-4 text-red-500" />
        </AppButton>
      </div>
      <AppInput v-model="a.description" placeholder="Short description" />
    </div>
  </div>
</template>
