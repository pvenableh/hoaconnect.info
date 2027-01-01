<script setup lang="ts">
/**
 * My spaces (docs/spec-spaces.md, "Pages" › Member): the parking, storage and
 * other spaces assigned to the units the caller currently occupies (label,
 * type, the board's note for them, since when, their vehicles on it), grouped
 * by unit when they have several, and each map holding one of their spaces,
 * with their spaces highlighted and every other space a blank shape
 * (Decided 2): no label, status or unit, and nothing to open.
 *
 * Below 768 px (W4.5) the map fills the content area edge to edge, between the
 * header and the tab bar, and the list is a medium sheet opened by "Your
 * spaces · N"; tapping one of your spaces on the map opens its row there.
 * Without a map the page is just the list. From 768 px the list sits beside
 * the map. Several maps switch with a segmented control. No booking here.
 *
 * Everything shown is what `GET /api/org/spaces` and `GET /maps` built for this
 * caller; another unit's space never reaches the browser beyond its shape.
 */
import { useEventListener, useMediaQuery } from "@vueuse/core";
import type { MapSpace, OwnSpace, Space, SpaceMap } from "#core/app/composables/useSpaces";
import type { CanvasMark } from "~/components/spaces/SpaceMapCanvas.vue";
import { failureReason } from "#core/shared/failure-reason";

definePageMeta({
  middleware: ["auth", "subscription"],
  layout: "auth",
});

const spacesApi = useSpaces();
await useSelectedOrg();

const { data, status, error, refresh } = await useAsyncData(
  useScreenKey("my-spaces"),
  async () => {
    const [list, maps] = await Promise.all([spacesApi.list(), spacesApi.maps()]);
    return { spaces: list.spaces, maps: maps.maps };
  },
  { server: false, default: () => ({ spaces: [] as Space[], maps: [] as SpaceMap[] }) }
);
const pending = computed(() => status.value === "idle" || status.value === "pending");
const errorText = computed(() => failureReason(error.value, "Your spaces could not be loaded."));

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

// ── Which map, which space ──────────────────────────────────────────────────
const mapId = ref<string | null>(null);
watch(
  maps,
  (list) => {
    if (!list.some((m) => m.id === mapId.value)) mapId.value = list[0]?.id ?? null;
  },
  { immediate: true }
);
const currentMap = computed(() => maps.value.find((m) => m.id === mapId.value) ?? null);
const mapTabs = computed(() => maps.value.map((m) => ({ value: m.id, label: m.title })));
const mapIdModel = computed({ get: () => mapId.value ?? "", set: (v: string) => (mapId.value = v) });

/** Space id → the map the page draws it on. */
const mapOfSpace = computed(() => {
  const out = new Map<string, string>();
  for (const m of maps.value) for (const s of m.spaces) if (s.kind === "own") out.set(s.id, m.id);
  return out;
});
const locatable = computed(() => new Set(mapOfSpace.value.keys()));

const selected = ref<string | null>(null);
const sheetOpen = ref(false);
const desk = useMediaQuery("(min-width: 768px)");
watch(desk, (wide) => {
  if (wide) sheetOpen.value = false;
});

function showRow(key: string) {
  const where = desk.value ? "desk" : "sheet";
  nextTick(() => {
    document.querySelector(`[data-my-spaces="${where}"] [data-space="${CSS.escape(key)}"]`)?.scrollIntoView({ block: "nearest" });
  });
}
/** A tap on one of your spaces on the map: its row, in the sheet on a phone. */
function onPick(key: string) {
  selected.value = key;
  if (!desk.value) sheetOpen.value = true;
  showRow(key);
}
/** "Show" on a row: switch to its map and mark it there. */
function onLocate(spaceId: string) {
  const m = mapOfSpace.value.get(spaceId);
  if (m) mapId.value = m;
  selected.value = spaceId;
  sheetOpen.value = false;
}

// ── Phone: the map fills down to the tab bar ────────────────────────────────
const bleed = ref<HTMLElement | null>(null);
const bleedTop = ref(0);
function measure() {
  if (!bleed.value) return;
  bleedTop.value = Math.round(bleed.value.getBoundingClientRect().top + window.scrollY);
}
watch(bleed, (el) => el && nextTick(measure), { flush: "post" });
useEventListener("resize", measure);

useHead({ title: "Spaces" });
</script>

<template>
  <div class="md:min-h-screen t-bg t-text t-transition">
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

      <!-- No map: just the list, at every width. -->
      <SpacesMySpacesList v-else-if="!currentMap" :groups="groups" place="page" />

      <div v-else class="md:grid md:grid-cols-[minmax(18rem,22rem)_minmax(0,1fr)] md:gap-6 md:items-start">
        <!-- Desk: the list beside the map. On a phone it is the sheet below. -->
        <aside class="hidden md:block" aria-label="Your spaces">
          <SpacesMySpacesList :groups="groups" :highlight="selected" :locatable="locatable" place="desk" @locate="onLocate" />
        </aside>

        <section class="space-y-3 md:sticky md:top-[calc(var(--app-chrome-h,4rem)+1rem)]" aria-labelledby="space-map-title">
          <AppSegmentedControl v-if="mapTabs.length > 1" v-model="mapIdModel" :items="mapTabs" label="Maps" fill />
          <div>
            <h2 id="space-map-title" class="type-section t-text" :class="{ 'sr-only': mapTabs.length > 1 }">{{ currentMap.title }}</h2>
            <p class="type-meta">Yours here: {{ ownOn(currentMap).join(", ") }}. Other spaces are shown as plain shapes.</p>
          </div>
          <div ref="bleed" class="my-spaces-bleed relative -mx-4 sm:-mx-6 md:mx-0" :style="{ '--bleed-top': `${bleedTop}px` }">
            <SpacesSpaceMapCanvas
              :key="currentMap.id"
              :kind="currentMap.kind"
              :image="imageOf(currentMap)"
              :width="currentMap.width"
              :height="currentMap.height"
              :rows="currentMap.grid_rows"
              :columns="currentMap.grid_columns"
              :marks="marksOf(currentMap)"
              :selected-key="selected"
              pickable
              :label="`${currentMap.title}: your spaces highlighted`"
              @pick="onPick"
            />
            <div class="my-spaces-open md:hidden">
              <AppButton type="button" variant="secondary" class="shadow-lg" data-testid="my-spaces-open" @click="sheetOpen = true">
                <Icon name="lucide:list" class="size-4" />
                <span>Your spaces · {{ own.length }}</span>
              </AppButton>
            </div>
          </div>
        </section>

        <AppBottomSheet
          v-model:open="sheetOpen"
          title="Your spaces"
          :detents="['medium']"
          :confirm-discard="false"
          :recede="false"
          close-button
        >
          <SpacesMySpacesList :groups="groups" :highlight="selected" :locatable="locatable" heading="h3" place="sheet" @locate="onLocate" />
        </AppBottomSheet>
      </div>
    </PageContainer>
  </div>
</template>

<style scoped>
.my-spaces-open {
  position: absolute;
  left: 50%;
  bottom: 1rem;
  transform: translateX(-50%);
  z-index: 3;
}
/* Below 768 px the map runs edge to edge from where it starts down to the tab
   pill (--app-dock-h: its height and offset, and a breath); the
   negative margin takes back the page's own bottom padding beyond that. */
@media (max-width: 767.98px) {
  .my-spaces-bleed {
    height: max(16rem, calc(100dvh - var(--bleed-top) - var(--app-dock-h, 5.5rem) - 0.5rem - var(--safe-bottom, 0px)));
    margin-bottom: -2rem;
  }
  .my-spaces-bleed :deep(.space-map) {
    height: 100%;
    grid-template-rows: minmax(0, 1fr);
  }
  .my-spaces-bleed :deep(.space-map[data-kind="floor_plan"]) {
    grid-template-rows: auto minmax(0, 1fr);
  }
  .my-spaces-bleed :deep(.space-map[data-kind="floor_plan"] > :first-child) {
    padding-inline: 1rem;
  }
  .my-spaces-bleed :deep(.space-map__viewport),
  .my-spaces-bleed :deep(.space-map__grid-scroll) {
    max-height: none;
    height: 100%;
    border-radius: 0;
    padding-bottom: 4.5rem;
  }
  /* A plan wider than it is tall sits in the middle, not at the top. Auto
     margins, so a zoomed plan still scrolls to its top edge. */
  .my-spaces-bleed :deep(.space-map__viewport) {
    display: flex;
    flex-direction: column;
  }
  .my-spaces-bleed :deep(.space-map__plane) {
    flex-shrink: 0;
    margin-block: auto;
  }
}
</style>
