<script setup lang="ts">
import { vehicleName } from "#core/shared/spaces/vehicles";
/**
 * My spaces (docs/spec-spaces.md, "Pages" › Member): the parking, storage and
 * other spaces assigned to the units the caller currently occupies, each as a
 * card (label, type, the board's note for them, since when, their vehicles on
 * it), grouped by unit when they have several. Below, each map holding one of
 * their spaces, with their spaces highlighted and every other space a blank
 * shape (Decided 2): no label, status or unit, and nothing to open.
 *
 * Everything shown is what `GET /api/org/spaces` and `GET /maps` built for this
 * caller; another unit's space never reaches the browser beyond its shape.
 */
import type { MapSpace, OwnSpace, Space, SpaceMap } from "#core/app/composables/useSpaces";
import type { CanvasMark } from "~/components/spaces/SpaceMapCanvas.vue";

definePageMeta({
  middleware: ["auth", "subscription"],
  layout: "auth",
});

const spacesApi = useSpaces();
await useSelectedOrg();

const { data, status, error, refresh } = await useAsyncData(
  "my-spaces",
  async () => {
    const [list, maps] = await Promise.all([spacesApi.list(), spacesApi.maps()]);
    return { spaces: list.spaces, maps: maps.maps };
  },
  { server: false, default: () => ({ spaces: [] as Space[], maps: [] as SpaceMap[] }) }
);
const pending = computed(() => status.value === "idle" || status.value === "pending");
const errorText = computed(() => (error.value?.data as { statusMessage?: string } | undefined)?.statusMessage || "Your spaces could not be loaded.");

const own = computed(() => (data.value?.spaces ?? []).filter((s): s is OwnSpace => s.kind === "own"));

/** One group per unit, in unit order; a single unit shows no heading. */
const groups = computed(() => {
  const byUnit = new Map<string, { id: string; number: string; spaces: OwnSpace[] }>();
  for (const s of own.value) {
    const id = s.unit?.id ?? "";
    if (!byUnit.has(id)) byUnit.set(id, { id, number: s.unit?.unit_number ?? "", spaces: [] });
    byUnit.get(id)!.spaces.push(s);
  }
  return [...byUnit.values()].sort((a, b) => a.number.localeCompare(b.number, undefined, { numeric: true }));
});

const maps = computed(() => data.value?.maps ?? []);
const marksOf = (m: SpaceMap): CanvasMark[] =>
  m.spaces.map((s: MapSpace, i) =>
    s.kind === "shape"
      ? { key: `shape-${i}`, placement: s.placement, tone: "shape" }
      : { key: s.id, placement: s.placement, label: s.label, tone: "own", title: s.label }
  );
const ownOn = (m: SpaceMap) => m.spaces.filter((s): s is OwnSpace => s.kind === "own").map((s) => s.label);
const imageOf = (m: SpaceMap) => (m.image ? spacesApi.mapImageUrl(m.image) : null);

const { getUrl } = useDirectusFiles();
const since = (d: string | null) =>
  d ? new Date(`${d}T00:00:00`).toLocaleDateString(undefined, { year: "numeric", month: "short", day: "numeric" }) : null;
const carName = (v: { year: string | null; color: string | null; make: string | null; model: string | null }) => vehicleName(v) || "Vehicle";

useHead({ title: "Spaces" });
</script>

<template>
  <div class="min-h-screen t-bg t-text t-transition">
    <PageContainer class="space-y-6">
      <AppPageHeader title="Spaces" description="The parking, storage and other spaces assigned to your home." />

      <div v-if="pending" class="py-16 flex justify-center"><span class="spinner-ios" role="status" aria-label="Loading your spaces" /></div>

      <div v-else-if="error" class="ios-card">
        <AppEmptyState icon="lucide:square-parking" title="Spaces aren't available" :description="errorText" size="sm">
          <template #actions>
            <AppButton variant="outline" @click="refresh()">Try again</AppButton>
          </template>
        </AppEmptyState>
      </div>

      <div v-else-if="!own.length" class="ios-card">
        <AppEmptyState
          icon="lucide:square-parking"
          title="No spaces on record"
          description="Your unit has no parking or storage space on record. Ask the board if you think it should."
          size="sm"
        />
      </div>

      <template v-else>
        <section v-for="g in groups" :key="g.id" class="space-y-3" :aria-label="groups.length > 1 ? `Unit ${g.number}` : 'Your spaces'">
          <h2 v-if="groups.length > 1" class="type-section t-text">Unit {{ g.number }}</h2>
          <div class="grid gap-4 sm:grid-cols-2 xl:grid-cols-3">
            <article v-for="s in g.spaces" :key="s.id" class="ios-card p-4 space-y-3" :data-space="s.id">
              <div class="flex items-start gap-3">
                <span class="size-10 shrink-0 rounded-xl bg-primary text-primary-foreground flex items-center justify-center" aria-hidden="true">
                  <Icon :name="`lucide:${s.type.icon}`" class="size-5" />
                </span>
                <div class="min-w-0">
                  <h3 class="type-card t-text truncate">{{ s.label }}</h3>
                  <p class="text-sm t-text-muted">
                    {{ s.type.label }}<template v-if="s.map"> · {{ s.map.title }}</template>
                  </p>
                </div>
              </div>
              <p v-if="s.member_note" class="text-sm t-text-secondary">{{ s.member_note }}</p>
              <p v-if="since(s.starts_on)" class="text-xs t-text-muted">Yours since {{ since(s.starts_on) }}</p>
              <ul v-if="s.vehicles?.length" class="space-y-2" :aria-label="`Vehicles on ${s.label}`">
                <li v-for="v in s.vehicles" :key="v.id" class="flex items-center gap-2 text-sm">
                  <span class="size-8 shrink-0 rounded-lg overflow-hidden t-bg-subtle flex items-center justify-center">
                    <img v-if="v.image" :src="getUrl(v.image, { width: 64, height: 64, fit: 'cover' }) || ''" alt="" class="size-full object-cover" />
                    <Icon v-else name="lucide:car" class="size-4 t-text-muted" />
                  </span>
                  <span class="min-w-0 truncate t-text">{{ carName(v) }}</span>
                  <span v-if="v.license_plate" class="text-xs t-text-muted shrink-0">{{ v.license_plate }}</span>
                </li>
              </ul>
            </article>
          </div>
        </section>

        <section v-for="m in maps" :key="m.id" class="space-y-2" :aria-labelledby="`space-map-${m.id}`">
          <h2 :id="`space-map-${m.id}`" class="type-section t-text">{{ m.title }}</h2>
          <p class="text-sm t-text-muted">Yours here: {{ ownOn(m).join(", ") }}. Other spaces are shown as plain shapes.</p>
          <SpacesSpaceMapCanvas
            :kind="m.kind"
            :image="imageOf(m)"
            :width="m.width"
            :height="m.height"
            :rows="m.grid_rows"
            :columns="m.grid_columns"
            :marks="marksOf(m)"
            :label="`${m.title}: your spaces highlighted`"
          />
        </section>
      </template>
    </PageContainer>
  </div>
</template>
