<!--
  SpacesMySpacesList — a resident's own spaces as grouped inset lists, one per
  unit (a heading only when there are several). Each row: the type's icon, the
  label, "Type · Map", the board's note for them, since when, and their
  vehicles on it. Used by `[slug]/spaces` in the phone sheet and beside the map
  on the desk.

  `highlight` marks the row picked on the map (aria-current); `locatable` names
  the spaces drawn on a map the page shows, which get "Show on map" (`locate`).
-->
<script setup lang="ts">
import { vehicleName } from "#core/shared/spaces/vehicles";
import type { OwnSpace } from "#core/app/composables/useSpaces";

withDefaults(
  defineProps<{
    groups: { id: string; number: string; spaces: OwnSpace[] }[];
    highlight?: string | null;
    locatable?: ReadonlySet<string>;
    /** Heading level for the unit headings. */
    heading?: "h2" | "h3";
    /** Where the list sits, for finding a row: "sheet" or "desk". */
    place?: string;
  }>(),
  { highlight: null, locatable: () => new Set<string>(), heading: "h2", place: "page" }
);

const emit = defineEmits<{ locate: [spaceId: string] }>();

const { getUrl } = useDirectusFiles();
const since = (d: string | null) =>
  d ? new Date(`${d}T00:00:00`).toLocaleDateString(undefined, { year: "numeric", month: "short", day: "numeric" }) : null;
const carName = (v: { year: string | null; color: string | null; make: string | null; model: string | null }) => vehicleName(v) || "Vehicle";
</script>

<template>
  <div class="space-y-5" :data-my-spaces="place">
    <section v-for="g in groups" :key="g.id" class="space-y-2" :aria-label="groups.length > 1 ? `Unit ${g.number}` : 'Your spaces'">
      <component :is="heading" v-if="groups.length > 1" class="type-section t-text px-1">Unit {{ g.number }}</component>
      <AppGroupedList as="ul">
        <li
          v-for="s in g.spaces"
          :key="s.id"
          class="my-space-row"
          :class="{ 'my-space-row--current': highlight === s.id }"
          :data-space="s.id"
          :aria-current="highlight === s.id ? 'true' : undefined"
        >
          <span class="size-10 shrink-0 rounded-xl bg-primary text-primary-foreground flex items-center justify-center" aria-hidden="true">
            <Icon :name="`lucide:${s.type.icon}`" class="size-5" />
          </span>
          <div class="min-w-0 flex-1 space-y-1">
            <div class="flex items-start gap-2">
              <div class="min-w-0 flex-1">
                <h3 class="type-card t-text truncate">{{ s.label }}</h3>
                <p class="type-meta truncate">
                  {{ s.type.label }}<template v-if="s.map"> · {{ s.map.title }}</template>
                </p>
              </div>
              <AppButton
                v-if="locatable.has(s.id)"
                type="button"
                variant="ghost"
                size="sm"
                class="shrink-0 -my-1"
                :aria-label="`Show ${s.label} on the map`"
                @click="emit('locate', s.id)"
              >
                <Icon name="lucide:map-pin" class="size-4" />
                <span>Show</span>
              </AppButton>
            </div>
            <p v-if="s.member_note" class="type-meta t-text-secondary">{{ s.member_note }}</p>
            <p v-if="since(s.starts_on)" class="type-meta">Yours since {{ since(s.starts_on) }}</p>
            <ul v-if="s.vehicles?.length" class="space-y-1.5 pt-1" :aria-label="`Vehicles on ${s.label}`">
              <li v-for="v in s.vehicles" :key="v.id" class="flex items-center gap-2">
                <span class="size-7 shrink-0 rounded-lg overflow-hidden t-bg-subtle flex items-center justify-center">
                  <img v-if="v.image" :data-tone="v.image_tone ?? undefined" :src="getUrl(v.image, { width: 56, height: 56, fit: 'cover' }) || ''" alt="" class="size-full object-cover" />
                  <Icon v-else name="lucide:car" class="size-4 t-text-muted" />
                </span>
                <span class="type-meta t-text min-w-0 truncate">{{ carName(v) }}</span>
                <span v-if="v.license_plate" class="type-meta shrink-0">{{ v.license_plate }}</span>
              </li>
            </ul>
          </div>
        </li>
      </AppGroupedList>
    </section>
  </div>
</template>

<style scoped>
.my-space-row {
  display: flex;
  align-items: flex-start;
  gap: 0.75rem;
  padding: 0.75rem calc(var(--card-inset) + 0.375rem);
  scroll-margin: 1rem;
}
.my-space-row--current {
  background: color-mix(in srgb, var(--primary) 9%, transparent);
}
</style>
