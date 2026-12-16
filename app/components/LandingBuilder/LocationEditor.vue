<script setup lang="ts">
// Inline editor for the Location section (single instance; lives on
// landing.location). Map + walk/bike/transit scores + curated nearby places +
// editorial stats + walk-time band + the "Active Living" lifestyle gallery.
import { useLandingBuilderContext } from "#core/app/composables/useLandingBuilder";

const { landing, builder } = useLandingBuilderContext();
const loc = computed(() => builder.ensureLocation());

const addHighlight = () => loc.value.highlights.push({ name: "", walk_time: "", distance: "" });
const removeHighlight = (i: number) => loc.value.highlights.splice(i, 1);
const addStat = () => loc.value.stats.push({ value: "", unit: "", label: "" });
const removeStat = (i: number) => loc.value.stats.splice(i, 1);
const addWalkTime = () => loc.value.walk_times.push({ minutes: "", label: "" });
const removeWalkTime = (i: number) => loc.value.walk_times.splice(i, 1);

function ensureLifestyle() {
  if (!loc.value.lifestyle) loc.value.lifestyle = { eyebrow: "", heading: "", items: [] };
  return loc.value.lifestyle;
}
const addLifestyleItem = () =>
  ensureLifestyle().items.push({ icon: "", title: "", desc: "", image: null });
const removeLifestyleItem = (i: number) => loc.value.lifestyle?.items.splice(i, 1);
</script>

<template>
  <div v-if="landing.location" class="space-y-4">
    <p class="text-xs t-text-muted">
      A map, walk, bike and transit scores, and places nearby. Scores and places you leave blank
      come from Neighborhood in Site settings. The map appears once we've found your address on it.
    </p>
    <div class="grid grid-cols-1 sm:grid-cols-2 gap-3">
      <div class="space-y-1.5">
        <Label>Heading</Label>
        <AppInput v-model="landing.location.heading" placeholder="The Flamingo Park Neighborhood" />
      </div>
      <div class="grid grid-cols-3 gap-3">
        <div class="space-y-1.5">
          <Label>Walk</Label>
          <AppInput v-model.number="landing.location.walk_score" type="number" min="0" max="100" placeholder="94" />
        </div>
        <div class="space-y-1.5">
          <Label>Bike</Label>
          <AppInput v-model.number="landing.location.bike_score" type="number" min="0" max="100" placeholder="89" />
        </div>
        <div class="space-y-1.5">
          <Label>Transit</Label>
          <AppInput v-model.number="landing.location.transit_score" type="number" min="0" max="100" placeholder="72" />
        </div>
      </div>
    </div>
    <div class="space-y-1.5">
      <Label>Text</Label>
      <textarea
        v-model="landing.location.intro"
        rows="2"
        placeholder="A sentence or two about the area"
        class="flex w-full rounded-md border border-input bg-background px-3 py-2 text-sm shadow-sm focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring"
      />
    </div>

    <div class="flex items-center justify-between">
      <Label>Nearby places</Label>
      <AppButton variant="outline" size="sm" @click="addHighlight">
        <Icon name="lucide:plus" class="w-4 h-4 mr-1.5" /> Add place
      </AppButton>
    </div>
    <div v-for="(p, j) in landing.location.highlights" :key="j" class="flex items-center gap-2">
      <AppInput v-model="p.name" placeholder="The Beach" class="flex-1" />
      <AppInput v-model="p.walk_time" placeholder="6 min" class="w-24" />
      <AppInput v-model="p.distance" placeholder="0.5 mi" class="w-24" />
      <AppButton variant="ghost" size="sm" class="w-8 h-8 p-0" :aria-label="`Remove ${p.name || 'this place'}`" @click="removeHighlight(j)">
        <Icon name="lucide:trash-2" class="w-4 h-4 text-red-500" />
      </AppButton>
    </div>

    <div class="flex items-center justify-between">
      <Label>Facts about the area</Label>
      <AppButton variant="outline" size="sm" @click="addStat">
        <Icon name="lucide:plus" class="w-4 h-4 mr-1.5" /> Add fact
      </AppButton>
    </div>
    <div v-for="(s, k) in landing.location.stats" :key="k" class="flex items-center gap-2">
      <AppInput v-model="s.value" placeholder="12" class="w-20" />
      <AppInput v-model="s.unit" placeholder="min" class="w-24" />
      <AppInput v-model="s.label" placeholder="to the beach" class="flex-1" />
      <AppButton variant="ghost" size="sm" class="w-8 h-8 p-0" :aria-label="`Remove fact ${k + 1}`" @click="removeStat(k)">
        <Icon name="lucide:trash-2" class="w-4 h-4 text-red-500" />
      </AppButton>
    </div>

    <!-- Walk-time number band -->
    <div class="flex items-center justify-between pt-2 border-t t-border">
      <div>
        <Label>Minutes on foot</Label>
        <p class="text-xs t-text-muted">A row of big numbers, like 6 min to the ocean.</p>
      </div>
      <AppButton variant="outline" size="sm" @click="addWalkTime">
        <Icon name="lucide:plus" class="w-4 h-4 mr-1.5" /> Add walk
      </AppButton>
    </div>
    <div v-for="(w, k) in landing.location.walk_times" :key="`wt-${k}`" class="flex items-center gap-2">
      <AppInput v-model="w.minutes" placeholder="6" class="w-20" />
      <AppInput v-model="w.label" placeholder="to the Ocean" class="flex-1" />
      <AppButton variant="ghost" size="sm" class="w-8 h-8 p-0" :aria-label="`Remove walk ${k + 1}`" @click="removeWalkTime(k)">
        <Icon name="lucide:trash-2" class="w-4 h-4 text-red-500" />
      </AppButton>
    </div>

    <!-- Lifestyle gallery -->
    <div class="pt-2 border-t t-border space-y-2">
      <div class="flex items-center justify-between">
        <div>
          <Label>Things to do nearby</Label>
          <p class="text-xs t-text-muted">Cards with a photo, an icon and a few words.</p>
        </div>
        <AppButton variant="outline" size="sm" @click="addLifestyleItem">
          <Icon name="lucide:plus" class="w-4 h-4 mr-1.5" /> Add card
        </AppButton>
      </div>
      <div v-if="landing.location.lifestyle" class="grid grid-cols-2 gap-2">
        <AppInput v-model="landing.location.lifestyle.eyebrow" placeholder="Small label (Life in Flamingo Park)" aria-label="Small label above the cards" />
        <AppInput v-model="landing.location.lifestyle.heading" placeholder="Title (Steps from the beach)" aria-label="Title above the cards" />
      </div>
      <div
        v-for="(it, k) in landing.location.lifestyle?.items || []"
        :key="`ls-${k}`"
        class="rounded-md border t-border p-2.5 space-y-2"
      >
        <div class="flex items-center gap-2">
          <LandingBuilderIconPicker v-model="it.icon" :text="`${it.title} ${it.desc ?? ''}`" />
          <AppInput v-model="it.title" placeholder="Beach mornings" :aria-label="`Title of card ${k + 1}`" class="flex-1" />
          <AppButton variant="ghost" size="sm" class="w-8 h-8 p-0" :aria-label="`Remove ${it.title || 'this card'}`" @click="removeLifestyleItem(k)">
            <Icon name="lucide:trash-2" class="w-4 h-4 text-red-500" />
          </AppButton>
        </div>
        <AppInput v-model="it.desc" placeholder="Sunrise run on the sand" :aria-label="`Text of card ${k + 1}`" />
        <LandingBuilderImageField v-model="it.image" thumb-class="h-12 w-12" title="Card photo" />
      </div>
    </div>
  </div>
</template>
