<script setup lang="ts">
/**
 * The map editor (docs/spec-spaces.md, "Maps" and "Pages" › Map editor), behind
 * /admin/spaces/maps/:id and /manage/spaces/maps/:id.
 *
 * - **Floor plan**: upload an image (JPEG, PNG, WebP), or one page of a PDF
 *   rendered in the browser with the presentation import's pdf.js code, long
 *   edge 2400. Choose a space in the side list, click the plan to place its
 *   pin; drag a pin to move it; arrow keys nudge the focused pin (Shift for a
 *   bigger step); Delete or "Take off" removes it. Zoom and pan for a large plan.
 * - **Grid**: choose a space, click an empty cell to place it; click a filled
 *   cell to clear it.
 *
 * Nothing is written until Save, which sends every place on the map at once
 * (`PUT /maps/:id/pins`); a clash comes back with the labels at fault. Every
 * map also has a list view (its spaces by label), the accessible view. Viewing
 * works at phone width; placing asks for a wider screen.
 */
import { toast } from "vue-sonner";
import type { RunnerSpace, Space, SpaceMap } from "#core/app/composables/useSpaces";
import { openPdf } from "#core/app/composables/usePresentationImport";
import { PREPARING_PHOTO, WEB_PHOTO_TYPES, fitForUpload, needsFit } from "#core/app/utils/photo-upload";
import type { DataTableColumn } from "~/components/App/DataTable.vue";
import type { CanvasMark } from "~/components/spaces/SpaceMapCanvas.vue";
import { MAX_MAP_IMAGE_EDGE, type Placement } from "#core/shared/spaces/records";
import { failureReason } from "#core/shared/failure-reason";

const route = useRoute();
const spacesApi = useSpaces();
const { buildOrgPath } = useOrgNavigation();
const { confirm, prompt } = useConfirm();
await useSelectedOrg();

const mapId = computed(() => String(route.params.id ?? ""));
const base = computed(() => (route.path.includes("/manage/") ? "/manage/spaces" : "/admin/spaces"));
const backTo = computed(() => buildOrgPath(`${base.value}?view=maps`));

const { data, status, error, refresh } = await useAsyncData(
  () => `space-map-${mapId.value}`,
  async () => {
    const [{ map, canRun }, noMap] = await Promise.all([spacesApi.getMap(mapId.value), spacesApi.list({ map: "none" })]);
    return { map, canRun, noMap: noMap.spaces.filter((s: Space): s is RunnerSpace => s.kind === "full") };
  },
  { server: false, watch: [mapId] }
);
const pending = computed(() => status.value === "idle" || status.value === "pending");
const map = computed<SpaceMap | null>(() => data.value?.map ?? null);
const canRun = computed(() => data.value?.canRun === true);

// ── The working copy ────────────────────────────────────────────────────────
/** Every space the editor knows: this map's, then those on no map (they can be brought on). */
const known = computed<RunnerSpace[]>(() => {
  const own = (map.value?.spaces ?? []).filter((s): s is RunnerSpace => s.kind === "full");
  return [...own, ...(data.value?.noMap ?? [])];
});
const byId = computed(() => new Map(known.value.map((s) => [s.id, s])));
const onMap = computed(() => new Set((map.value?.spaces ?? []).flatMap((s) => (s.kind === "full" ? [s.id] : []))));

const samePlace = (a: Placement, b: Placement) => JSON.stringify(a) === JSON.stringify(b);
const places = ref<Record<string, Placement>>({});
/** The space being placed or moved. */
const selected = ref<string | null>(null);
/** The whole page is held while it runs; the canvas is no control, so its moves ask. */
const saving = useSaving();
/** Labels the server named in a clash on the last save. */
const clashes = ref<string[]>([]);
/** The places as last read, and the map they belong to. */
let read: { map: string | null; places: Record<string, Placement> } = { map: null, places: {} };
/** The next read answers our own Save, so it is the whole truth. */
let settled = false;
function reset() {
  const next: Record<string, Placement> = {};
  for (const s of known.value) if (onMap.value.has(s.id)) next[s.id] = s.placement;
  const id = map.value?.id ?? null;
  // A reread after a new plan or the settings keeps the places not saved yet.
  const keep = !settled && id !== null && id === read.map;
  const mine = keep
    ? Object.fromEntries(Object.entries(places.value).filter(([s, p]) => byId.value.has(s) && (!read.places[s] || !samePlace(read.places[s]!, p))))
    : {};
  settled = false;
  read = { map: id, places: next };
  places.value = { ...next, ...mine };
  if (keep) return;
  selected.value = null;
  clashes.value = [];
}
watch(data, reset, { immediate: true });

const placeOf = (id: string): Placement => places.value[id] ?? { kind: "none" };
const isPlaced = (id: string) => placeOf(id).kind !== "none";
const changes = computed(() =>
  Object.entries(places.value).filter(([id, p]) => {
    const original = onMap.value.has(id) ? byId.value.get(id)?.placement ?? { kind: "none" as const } : null;
    return !original || !samePlace(original, p);
  })
);
const dirty = computed(() => changes.value.length > 0);

const byLabel = (a: RunnerSpace, b: RunnerSpace) => a.label.localeCompare(b.label, undefined, { numeric: true });
const unplaced = computed(() => known.value.filter((s) => onMap.value.has(s.id) || places.value[s.id]).filter((s) => !isPlaced(s.id)).sort(byLabel));
const offMap = computed(() => (data.value?.noMap ?? []).filter((s) => !places.value[s.id]).sort(byLabel));
const placedCount = computed(() => Object.values(places.value).filter((p) => p.kind !== "none").length);

// ── Selecting and placing ───────────────────────────────────────────────────
// Below 768 px the map is looked at, not drawn on (plan-ux-rollout 2.8).
const phone = usePhoneLayout();
const editable = computed(() => canRun.value && !phone.value && view.value === "map");

function select(id: string) {
  selected.value = selected.value === id ? null : id;
}
function nextUnplaced(after: string | null) {
  const list = unplaced.value.filter((s) => s.id !== after);
  return list[0]?.id ?? null;
}
function onPlace(p: Placement) {
  if (saving.active.value) return;
  const id = selected.value;
  if (!id) {
    toast.message("Choose a space in the list first.");
    return;
  }
  if (p.kind === "cell") {
    const taken = Object.entries(places.value).find(([other, q]) => other !== id && q.kind === "cell" && q.row === p.row && q.column === p.column);
    if (taken) return;
  }
  const wasPlaced = isPlaced(id);
  places.value = { ...places.value, [id]: p };
  // Placing from the list moves on to the next unplaced space; moving a placed one keeps it chosen.
  if (!wasPlaced) selected.value = nextUnplaced(id);
}
function onMove(id: string, p: Placement) {
  if (saving.active.value) return;
  places.value = { ...places.value, [id]: p };
  selected.value = id;
}
function takeOff(id: string) {
  if (saving.active.value) return;
  places.value = { ...places.value, [id]: { kind: "none" } };
  if (selected.value === id) selected.value = null;
}
/** Bring a space that is on no map onto this one (unplaced until it is placed). */
function bringOn(id: string) {
  places.value = { ...places.value, [id]: { kind: "none" } };
  selected.value = id;
}
function onPick(id: string) {
  selected.value = id;
}

const marks = computed<CanvasMark[]>(() =>
  Object.entries(places.value).flatMap(([id, p]) => {
    if (p.kind === "none") return [];
    const s = byId.value.get(id);
    if (!s) return [];
    return [
      {
        key: id,
        placement: p,
        label: s.label,
        tone: s.status === "out_of_service" ? ("out" as const) : ("space" as const),
        title: `${s.label}${s.unit ? `, unit ${s.unit.unit_number}` : ""}`,
      },
    ];
  })
);

// ── Save ────────────────────────────────────────────────────────────────────
async function save() {
  const m = map.value;
  if (!m || !dirty.value) return;
  await saving.run(async () => {
    clashes.value = [];
    try {
      const placements = Object.entries(places.value).map(([spaceId, placement]) => ({ spaceId, placement }));
      const res = await spacesApi.savePins(m.id, placements);
      toast.success(res.changed === 1 ? "1 place saved" : `${res.changed} places saved`);
      settled = true;
      await refresh();
      await nextTick();
      settled = false;
    } catch (e) {
      const err = spaceErrorOf(e, "Couldn't save the map.");
      clashes.value = err.labels;
      toast.error(err.message);
    }
  });
}

onBeforeRouteLeave(async () => {
  if (!dirty.value) return true;
  return await confirm({ title: "Leave without saving?", body: "The pins and cells you placed since the last save are lost.", confirmLabel: "Leave", destructive: true });
});

// ── Floor plan upload ───────────────────────────────────────────────────────
const fileInput = ref<HTMLInputElement | null>(null);
// Placing goes on while the plan uploads: the reread keeps what isn't saved.
const planSaving = useSaving();
const uploadStep = ref("Uploading the plan…");
async function onFile(e: Event) {
  const input = e.target as HTMLInputElement;
  const file = input.files?.[0];
  input.value = "";
  const m = map.value;
  if (!file || !m) return;
  uploadStep.value = "Uploading the plan…";
  if (m.image && !(await confirm({ title: "Replace the plan?", body: "Pins keep their places as shares of the image, so a plan of the same layout keeps them where they were.", confirmLabel: "Replace" }))) return;
  await planSaving.run(async () => {
    try {
      let blob: Blob = file;
      let name = file.name;
      if (file.type === "application/pdf" || /\.pdf$/i.test(file.name)) {
        uploadStep.value = "Opening the PDF…";
        const pdf = await openPdf(file, MAX_MAP_IMAGE_EDGE);
        try {
          let page = 1;
          if (pdf.pageCount > 1) {
            const answer = await prompt({
              title: "Which page is the plan?",
              label: `Page (1–${pdf.pageCount})`,
              defaultValue: "1",
              required: true,
              confirmLabel: "Use this page",
            });
            if (!answer) return;
            page = Math.round(Number(answer));
            if (!Number.isFinite(page) || page < 1 || page > pdf.pageCount) {
              toast.error(`Choose a page from 1 to ${pdf.pageCount}.`);
              return;
            }
          }
          uploadStep.value = `Rendering page ${page}…`;
          blob = (await pdf.render(page)).image;
          name = "plan.jpg";
        } finally {
          pdf.close();
        }
      } else if (!/^image\/(jpeg|png|webp|heic|heif)$/.test(file.type)) {
        toast.error("Choose a JPEG, PNG or WebP image, or a PDF.");
        return;
      } else {
        // One upload is one Vercel request (4.5 MB): a plan over 4 MB is redrawn
        // to fit, never below 2048 px on its longest side so labels stay legible.
        const fit = { types: WEB_PHOTO_TYPES, minEdge: 2048 };
        if (needsFit(file, fit)) uploadStep.value = PREPARING_PHOTO;
        const out = await fitForUpload(file, fit);
        if (out.error) {
          toast.error(out.error);
          return;
        }
        blob = out.file;
        name = out.file.name;
      }
      uploadStep.value = "Uploading the plan…";
      await spacesApi.uploadMapImage(m.id, blob, name);
      toast.success("Plan uploaded");
      await refresh();
    } catch (err) {
      toast.error(failureReason(err, "Couldn't upload the plan."));
    }
  });
}

// ── Views and settings ──────────────────────────────────────────────────────
const view = ref<"map" | "list">("map");
const views = [
  { value: "map", label: "Map", icon: "lucide:map" },
  { value: "list", label: "List", icon: "lucide:list" },
];
const settingsOpen = ref(false);
async function onSettingsSaved() {
  await refresh();
}

const placeText = (p: Placement) =>
  p.kind === "pin" ? "Pinned" : p.kind === "cell" ? `Row ${p.row}, column ${p.column}` : "Not placed";
const STATUS_TEXT = { available: "Free", assigned: "Assigned", out_of_service: "Out of service" } as const;
const listRows = computed(() =>
  known.value
    .filter((s) => places.value[s.id])
    .map((s) => ({ ...s, place: placeText(placeOf(s.id)) }))
    .sort(byLabel)
);
type ListRow = (typeof listRows.value)[number];
const listColumns: DataTableColumn<ListRow>[] = [
  { key: "label", label: "Space", sortable: true },
  { key: "type", label: "Type", value: (s) => s.type.label, hideOnMobile: true },
  { key: "status", label: "Status", value: (s) => STATUS_TEXT[s.status] },
  { key: "unit", label: "Unit", value: (s) => s.unit?.unit_number ?? "—", sortable: true },
  { key: "place", label: "Place" },
];

const imageUrl = computed(() => (map.value?.image ? spacesApi.mapImageUrl(map.value.image) : null));
useHead({ title: () => map.value?.title ?? "Map" });
</script>

<template>
  <div :ref="saving.root" class="min-h-screen t-bg t-text t-transition">
    <PageContainer class="space-y-6">
      <div v-if="pending && !map" class="py-16 flex justify-center"><span class="spinner-ios" role="status" aria-label="Loading the map" /></div>

      <template v-else-if="error || !map">
        <AppPageHeader title="Map" :back-to="backTo" back-label="Maps" />
        <div class="ios-card">
          <AppEmptyState icon="lucide:map" title="This map isn't available" :description="spaceErrorOf(error, 'It may have been deleted.').message" size="sm">
            <template #actions>
              <AppButton variant="outline" as-child><NuxtLink :to="backTo">All maps</NuxtLink></AppButton>
            </template>
          </AppEmptyState>
        </div>
      </template>

      <template v-else>
        <AppPageHeader
          :title="map.title"
          :description="map.kind === 'grid' ? `Grid, ${map.grid_rows} × ${map.grid_columns}. ${placedCount} placed.` : `Floor plan. ${placedCount} placed.`"
          :back-to="backTo"
          back-label="Maps"
        >
          <template v-if="canRun" #actions>
            <AppButton variant="outline" @click="settingsOpen = true">
              <Icon name="lucide:settings-2" class="size-4 mr-1.5" />
              Settings
            </AppButton>
            <AppButton v-if="map.kind === 'floor_plan'" variant="outline" :saving="planSaving.is()" :saving-label="uploadStep" data-testid="space-map-upload" @click="fileInput?.click()">
              <Icon name="lucide:upload" class="size-4 mr-1.5" />
              {{ map.image ? "Replace plan" : "Upload plan" }}
            </AppButton>
            <AppButton v-if="!phone || dirty" :saving="saving.is()" :disabled="!dirty" data-testid="space-map-save" @click="save">Save</AppButton>
          </template>
        </AppPageHeader>
        <input ref="fileInput" type="file" accept="image/jpeg,image/png,image/webp,application/pdf" class="hidden" data-testid="space-map-file" @change="onFile" />

        <div class="flex flex-wrap items-center gap-3">
          <AppSegmentedControl v-model="view" :items="views" size="sm" label="Map or list" />
          <p v-if="dirty" class="text-sm t-text-secondary" role="status">{{ changes.length }} unsaved {{ changes.length === 1 ? "change" : "changes" }}</p>
        </div>

        <div v-if="clashes.length" role="alert" class="text-sm text-destructive">Two spaces share a cell: {{ clashes.join(", ") }}. Move one, then save again.</div>

        <template v-if="view === 'map'">
          <AppDeskOnly
            v-if="canRun && phone"
            label="Place spaces on this map on a computer"
            hint="Open it on a computer to place pins and cells."
          />
          <div class="space-map-editor grid gap-4" :class="{ 'space-map-editor--edit': editable }">
            <aside v-if="editable" class="grid content-start gap-4" aria-label="Spaces to place">
              <section class="grid gap-2" aria-labelledby="map-unplaced">
                <h2 id="map-unplaced" class="type-label t-text-muted">To place ({{ unplaced.length }})</h2>
                <p v-if="!unplaced.length" class="text-sm t-text-muted">Every space on this map is placed.</p>
                <div v-else class="flex flex-wrap gap-1">
                  <AppButton
                    v-for="s in unplaced"
                    :key="s.id"
                    size="sm"
                    :variant="selected === s.id ? 'default' : 'outline'"
                    :aria-pressed="selected === s.id"
                    :data-unplaced="s.id"
                    @click="select(s.id)"
                  >
                    {{ s.label }}
                  </AppButton>
                </div>
              </section>
              <section v-if="selected && isPlaced(selected)" class="grid gap-2" aria-labelledby="map-selected">
                <h2 id="map-selected" class="type-label t-text-muted">Selected</h2>
                <p class="text-sm t-text">{{ byId.get(selected)?.label }} · {{ placeText(placeOf(selected)) }}</p>
                <p v-if="map.kind === 'floor_plan'" class="text-xs t-text-muted">Drag it, or focus it and use the arrow keys (Shift for bigger steps).</p>
                <AppButton size="sm" variant="outline" @click="takeOff(selected)">Take off the map</AppButton>
              </section>
              <section v-if="offMap.length" class="grid gap-2" aria-labelledby="map-off">
                <h2 id="map-off" class="type-label t-text-muted">On no map ({{ offMap.length }})</h2>
                <div class="flex flex-wrap gap-1">
                  <AppButton v-for="s in offMap" :key="s.id" size="sm" variant="ghost" :data-off-map="s.id" @click="bringOn(s.id)">
                    <Icon name="lucide:plus" class="size-3.5 mr-1" />{{ s.label }}
                  </AppButton>
                </div>
              </section>
              <p class="text-xs t-text-muted">
                {{ map.kind === "grid" ? "Choose a space, then click an empty cell. Click a filled cell to clear it." : "Choose a space, then click the plan where it is." }}
                Save writes every place at once.
              </p>
            </aside>
            <div class="min-w-0">
              <div v-if="map.kind === 'floor_plan' && !map.image" class="ios-card">
                <AppEmptyState icon="lucide:image-up" title="No plan yet" description="Upload an image of the floor plan, or a PDF (you choose the page). Pins are placed on it." size="sm">
                  <template v-if="canRun" #actions>
                    <AppButton :saving="planSaving.is()" :saving-label="uploadStep" @click="fileInput?.click()">Upload plan</AppButton>
                  </template>
                </AppEmptyState>
              </div>
              <SpacesSpaceMapCanvas
                v-else
                :kind="map.kind"
                :image="imageUrl"
                :width="map.width"
                :height="map.height"
                :rows="map.grid_rows"
                :columns="map.grid_columns"
                :marks="marks"
                :editable="editable"
                :selected-key="selected"
                :label="`${map.title}${editable ? ': click to place the chosen space' : ''}`"
                @place="onPlace"
                @move="onMove"
                @remove="takeOff"
                @pick="onPick"
              />
            </div>
          </div>
        </template>

        <AppDataTable
          v-else
          :columns="listColumns"
          :rows="listRows"
          empty-icon="lucide:square-parking"
          empty-title="No spaces on this map"
          empty-description="Choose this map for a space in its sheet, or add spaces onto it."
        >
          <template #cell-label="{ row }">
            <span class="inline-flex items-center gap-2 font-medium t-text">
              <Icon :name="`lucide:${row.type.icon}`" class="size-4 t-text-muted" aria-hidden="true" />{{ row.label }}
            </span>
          </template>
          <template #cell-status="{ row }"><SpacesSpaceStatusChip :status="row.status" /></template>
        </AppDataTable>
      </template>
    </PageContainer>

    <!-- recede off over the drawing canvas (plan-ux-rollout W0.5); it falls through to the AppBottomSheet root. -->
    <SpacesSpaceMapSettingsSheet v-model:open="settingsOpen" :recede="false" :map="map" @saved="onSettingsSaved" />
  </div>
</template>

<style scoped>
@media (min-width: 768px) {
  .space-map-editor--edit {
    grid-template-columns: 16rem minmax(0, 1fr);
  }
}
</style>
