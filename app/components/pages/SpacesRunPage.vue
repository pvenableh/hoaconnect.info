<script setup lang="ts">
/**
 * Spaces for whoever runs them (docs/spec-spaces.md, "Pages" › Run): admin, a
 * board seat, or the `spaces` area. One component behind /admin/spaces and
 * /manage/spaces. Three views in a segmented control:
 *
 * - **Spaces**: every space with filters and search; Assign and Release from
 *   a row; "Add spaces" (one, a pattern or pasted labels); a row opens the
 *   space's sheet (edit, history, vehicles, out of service, delete).
 * - **Maps**: the community's maps; a new one; each opens its editor.
 * - **Types**: the community's space types, edited in place.
 *
 * What the caller may do is the routes' (`canRun`, `canEdit`); the page only
 * hides what they would refuse.
 *
 * On a phone (docs/plan-ux-rollout.md W11.5, 2.9 "Tables"): the spaces are
 * the table's phone rows (space and unit, then the status dot, type and map);
 * a row opens the space's sheet, which carries Assign and Release. Filters and
 * sort sit in one Filter sheet. Spaces have no bookings yet, so who holds a
 * space (its unit) is the row's "who". Drawing a map is a desk tool (2.8):
 * New map is not offered below 768 px; Open still shows the map.
 */
import { toast } from "vue-sonner";
import { refDebounced } from "@vueuse/core";
import type { RunnerSpace, Space, SpaceMap, SpaceTypes } from "#core/app/composables/useSpaces";
import type { DataTableColumn, DataTableSort } from "~/components/App/DataTable.vue";
import { SPACE_STATUSES, type SpaceStatus } from "#core/shared/spaces/records";

const route = useRoute();
const router = useRouter();
const spacesApi = useSpaces();
const { buildOrgPath } = useOrgNavigation();
const { confirm } = useConfirm();
await useSelectedOrg();
// Whole-layout swap (filters, New map) after mount, so the server's desk HTML hydrates.
const phone = usePhoneLayout();

const base = computed(() => (route.path.includes("/manage/") ? "/manage/spaces" : "/admin/spaces"));

type View = "spaces" | "maps" | "types";
const VIEWS: View[] = ["spaces", "maps", "types"];
const view = computed<View>({
  get: () => (VIEWS.includes(route.query.view as View) ? (route.query.view as View) : "spaces"),
  set: (v) => void router.replace({ query: { ...route.query, view: v === "spaces" ? undefined : v } }),
});

// ── Reads ───────────────────────────────────────────────────────────────────
const ALL = "all";
const typeFilter = ref(ALL);
const mapFilter = ref(ALL);
const statusFilter = ref(ALL);
const search = ref("");
const q = refDebounced(search, 250);

const EMPTY_TYPES: SpaceTypes = { types: [], offered: [], icons: [], canEdit: false };
const { data: typesData, refresh: refreshTypes } = await useAsyncData("spaces-run-types", () => spacesApi.types(), { server: false, default: () => EMPTY_TYPES });
const { data: mapsData, refresh: refreshMaps } = await useAsyncData("spaces-run-maps", () => spacesApi.maps(), {
  server: false,
  default: () => ({ maps: [] as SpaceMap[], canRun: false }),
});
const {
  data: listData,
  status: listStatus,
  error: listError,
  refresh: refreshList,
} = await useAsyncData(
  "spaces-run-list",
  () =>
    spacesApi.list({
      type: typeFilter.value === ALL ? null : typeFilter.value,
      map: mapFilter.value === ALL ? null : mapFilter.value,
      status: statusFilter.value === ALL ? null : (statusFilter.value as SpaceStatus),
      q: q.value.trim() || null,
    }),
  { server: false, watch: [typeFilter, mapFilter, statusFilter, q], default: () => ({ spaces: [] as Space[], canRun: false }) }
);
const pending = computed(() => listStatus.value === "idle" || listStatus.value === "pending");
const listErrorText = computed(() => spaceErrorOf(listError.value, "The spaces could not be loaded.").message);

const types = computed(() => typesData.value?.types ?? []);
const maps = computed(() => mapsData.value?.maps ?? []);
const spaces = computed(() => (listData.value?.spaces ?? []).filter((s): s is RunnerSpace => s.kind === "full"));
const canRun = computed(() => listData.value?.canRun === true);
const filtered = computed(() => typeFilter.value !== ALL || mapFilter.value !== ALL || statusFilter.value !== ALL || !!q.value.trim());
const refreshAll = () => Promise.all([refreshList(), refreshMaps()]);

const STATUS_TEXT: Record<SpaceStatus, string> = { available: "Free", assigned: "Assigned", out_of_service: "Out of service" };
const counts = computed(() => ({ spaces: spaces.value.length, maps: maps.value.length, types: types.value.filter((t) => !t.archived).length }));
const segments = computed(() => [
  { value: "spaces", label: "Spaces", icon: "lucide:square-parking" },
  { value: "maps", label: "Maps", icon: "lucide:map", count: counts.value.maps },
  { value: "types", label: "Types", icon: "lucide:tags" },
]);

const columns: DataTableColumn<RunnerSpace>[] = [
  { key: "label", label: "Space", sortable: true },
  { key: "type", label: "Type", value: (s) => s.type.label, sortable: true },
  { key: "map", label: "Map", value: (s) => s.map?.title ?? null, sortable: true },
  { key: "status", label: "Status", value: (s) => STATUS_TEXT[s.status], sortable: true },
  { key: "unit", label: "Unit", value: (s) => s.unit?.unit_number ?? null, sortable: true },
  { key: "vehicles", label: "Vehicles", value: (s) => s.vehicle_count ?? 0, sortable: true, align: "right" },
  { key: "actions", label: "", align: "right" },
];
// The phone row (W5.3 contract): space and unit, then the status dot, type and
// map. Vehicles and the row's Assign / Release live in the space's sheet.
const spacesPhone = { primary: "label", trailing: "unit", status: "status", meta: ["type", "map"] };
const PHONE_PAGE = 25;

// ── Phone filters: one sheet (type, map, status, sort), chips that remove ───
const filtersOpen = ref(false);
const sort = ref<DataTableSort | null>(null);
const sortItems = [
  { value: "none", label: "As listed" },
  { value: "label:asc", label: "Space, A to Z" },
  { value: "unit:asc", label: "Unit" },
  { value: "status:asc", label: "Status" },
];
const sortValue = computed({
  get: () => (sort.value ? `${sort.value.key}:${sort.value.dir}` : "none"),
  set: (v: string) => {
    const [key, dir] = v.split(":");
    sort.value = key && key !== "none" ? { key, dir: dir === "desc" ? "desc" : "asc" } : null;
  },
});
const filterChips = computed(() => {
  const chips: { key: string; label: string }[] = [];
  if (typeFilter.value !== ALL)
    chips.push({ key: "type", label: typeFilter.value === "none" ? "No type" : types.value.find((t) => t.id === typeFilter.value)?.label ?? "One type" });
  if (mapFilter.value !== ALL)
    chips.push({ key: "map", label: mapFilter.value === "none" ? "On no map" : maps.value.find((m) => m.id === mapFilter.value)?.title ?? "One map" });
  if (statusFilter.value !== ALL) chips.push({ key: "status", label: STATUS_TEXT[statusFilter.value as SpaceStatus] ?? statusFilter.value });
  return chips;
});
function removeChip(key: string) {
  if (key === "type") typeFilter.value = ALL;
  if (key === "map") mapFilter.value = ALL;
  if (key === "status") statusFilter.value = ALL;
}

// ── Sheets ──────────────────────────────────────────────────────────────────
const adding = ref(false);
const openSpaceId = ref<string | null>(null);
const spaceSheetOpen = ref(false);
const spaceSheet = ref<{ reload: () => Promise<void> } | null>(null);
function openSpace(s: RunnerSpace) {
  openSpaceId.value = s.id;
  spaceSheetOpen.value = true;
}

const assigning = ref<RunnerSpace | null>(null);
const assignOpen = ref(false);
function assign(s: RunnerSpace) {
  assigning.value = s;
  assignOpen.value = true;
}
async function afterAssign() {
  await refreshAll();
  if (spaceSheetOpen.value) await spaceSheet.value?.reload();
}

/** Release and Delete, one key per space or map. */
const rows = useSaving({ rows: true });
async function release(s: RunnerSpace) {
  const ok = await confirm({
    title: `Release ${s.label}?`,
    body: `It is no longer unit ${s.unit?.unit_number ?? ""}'s from today, and any of their vehicles linked to it lose the link. The unit's residents are told in the app.`,
    confirmLabel: "Release",
  });
  if (!ok) return;
  await rows.run(s.id, async () => {
    try {
      await spacesApi.release(s.id);
      toast.success(`${s.label} released`);
      await afterAssign();
    } catch (e) {
      toast.error(spaceErrorOf(e, "Couldn't release the space.").message);
    }
  });
}

// ── Maps ────────────────────────────────────────────────────────────────────
const mapSheetOpen = ref(false);
const editingMap = ref<SpaceMap | null>(null);
function newMap() {
  editingMap.value = null;
  mapSheetOpen.value = true;
}
function mapSettings(m: SpaceMap) {
  editingMap.value = m;
  mapSheetOpen.value = true;
}
async function onMapSaved(m: SpaceMap) {
  const created = !editingMap.value;
  await refreshAll();
  if (created) await navigateTo(editorPath(m.id));
}
const editorPath = (id: string) => buildOrgPath(`${base.value}/maps/${id}`);
const placedOn = (m: SpaceMap) => m.spaces.filter((s) => s.placement.kind !== "none").length;

async function removeMap(m: SpaceMap) {
  const ok = await confirm({
    title: `Delete "${m.title}"?`,
    body: `Its ${m.spaces.length} ${m.spaces.length === 1 ? "space stays" : "spaces stay"}, on no map${m.image ? ", and the uploaded plan is deleted" : ""}.`,
    confirmLabel: "Delete",
    destructive: true,
  });
  if (!ok) return;
  await rows.run(m.id, async () => {
    try {
      await spacesApi.removeMap(m.id);
      toast.success("Map deleted");
      await refreshAll();
    } catch (e) {
      toast.error(spaceErrorOf(e, "Couldn't delete the map.").message);
    }
  });
}

async function onTypesChanged() {
  await Promise.all([refreshTypes(), refreshList()]);
}

function clearFilters() {
  typeFilter.value = mapFilter.value = statusFilter.value = ALL;
  search.value = "";
}
/** The Filter sheet's Clear leaves the search alone (W5.2). */
function clearSheetFilters() {
  typeFilter.value = mapFilter.value = statusFilter.value = ALL;
}

useHead({ title: "Spaces" });
</script>

<template>
  <div class="min-h-screen t-bg t-text t-transition">
    <PageContainer class="space-y-6">
      <AppPageHeader title="Spaces" description="Parking, storage and other spaces: who holds them, and where they are.">
        <template v-if="canRun" #actions>
          <AppButton v-if="view === 'maps' && !phone" data-testid="space-map-new" @click="newMap">
            <Icon name="lucide:plus" class="size-4 mr-1.5" />
            New map
          </AppButton>
          <AppButton v-else-if="view === 'spaces'" data-testid="spaces-add" @click="adding = true">
            <Icon name="lucide:plus" class="size-4 mr-1.5" />
            Add spaces
          </AppButton>
        </template>
      </AppPageHeader>

      <AppTabLine v-model="view" :items="segments" label="Spaces views" />

      <!-- Spaces -->
      <template v-if="view === 'spaces'">
        <!-- Filters: a sheet on a phone (W5.2), the inline row at the desk -->
        <div v-if="phone" class="space-y-3" data-testid="spaces-phone-filters">
          <AppInput v-model="search" type="search" placeholder="Search label or unit" aria-label="Search spaces" data-testid="spaces-search" />
          <AppFilterSheet
            v-model:open="filtersOpen"
            v-model:sort="sortValue"
            title="Filter spaces"
            :chips="filterChips"
            :sort-items="sortItems"
            @remove="removeChip"
            @clear="clearSheetFilters"
          >
            <div class="flex flex-col gap-1.5">
              <Label for="spaces-filter-type" class="type-label t-text-muted">Type</Label>
              <Select v-model="typeFilter">
                <AppSelectTrigger id="spaces-filter-type" class="w-full rounded-md"><SelectValue /></AppSelectTrigger>
                <AppSelectContent>
                  <SelectItem :value="ALL">All types</SelectItem>
                  <SelectItem v-for="t in types" :key="t.id" :value="t.id">{{ t.label }}</SelectItem>
                  <SelectItem value="none">No type</SelectItem>
                </AppSelectContent>
              </Select>
            </div>
            <div class="flex flex-col gap-1.5">
              <Label for="spaces-filter-map" class="type-label t-text-muted">Map</Label>
              <Select v-model="mapFilter">
                <AppSelectTrigger id="spaces-filter-map" class="w-full rounded-md"><SelectValue /></AppSelectTrigger>
                <AppSelectContent>
                  <SelectItem :value="ALL">All maps</SelectItem>
                  <SelectItem v-for="m in maps" :key="m.id" :value="m.id">{{ m.title }}</SelectItem>
                  <SelectItem value="none">On no map</SelectItem>
                </AppSelectContent>
              </Select>
            </div>
            <div class="flex flex-col gap-1.5">
              <Label for="spaces-filter-status" class="type-label t-text-muted">Status</Label>
              <Select v-model="statusFilter">
                <AppSelectTrigger id="spaces-filter-status" class="w-full rounded-md"><SelectValue /></AppSelectTrigger>
                <AppSelectContent>
                  <SelectItem :value="ALL">Any status</SelectItem>
                  <SelectItem v-for="s in SPACE_STATUSES" :key="s" :value="s">{{ STATUS_TEXT[s] }}</SelectItem>
                </AppSelectContent>
              </Select>
            </div>
          </AppFilterSheet>
        </div>
        <div v-else class="spaces-filters grid grid-cols-2 gap-2 sm:flex sm:flex-wrap sm:items-center">
          <AppInput v-model="search" type="search" placeholder="Search label or unit" aria-label="Search spaces" class="col-span-2 sm:w-56" data-testid="spaces-search" />
          <Select v-model="typeFilter">
            <AppSelectTrigger class="w-full sm:w-44 rounded-md" aria-label="Type"><SelectValue /></AppSelectTrigger>
            <AppSelectContent>
              <SelectItem :value="ALL">All types</SelectItem>
              <SelectItem v-for="t in types" :key="t.id" :value="t.id">{{ t.label }}</SelectItem>
              <SelectItem value="none">No type</SelectItem>
            </AppSelectContent>
          </Select>
          <Select v-model="mapFilter">
            <AppSelectTrigger class="w-full sm:w-44 rounded-md" aria-label="Map"><SelectValue /></AppSelectTrigger>
            <AppSelectContent>
              <SelectItem :value="ALL">All maps</SelectItem>
              <SelectItem v-for="m in maps" :key="m.id" :value="m.id">{{ m.title }}</SelectItem>
              <SelectItem value="none">On no map</SelectItem>
            </AppSelectContent>
          </Select>
          <Select v-model="statusFilter">
            <AppSelectTrigger class="col-span-2 w-full sm:w-44 rounded-md" aria-label="Status"><SelectValue /></AppSelectTrigger>
            <AppSelectContent>
              <SelectItem :value="ALL">Any status</SelectItem>
              <SelectItem v-for="s in SPACE_STATUSES" :key="s" :value="s">{{ STATUS_TEXT[s] }}</SelectItem>
            </AppSelectContent>
          </Select>
        </div>

        <div v-if="listError" class="ios-card">
          <AppEmptyState icon="lucide:square-parking" title="Spaces aren't available" :description="listErrorText" size="sm">
            <template #actions>
              <AppButton variant="outline" @click="refreshList()">Try again</AppButton>
            </template>
          </AppEmptyState>
        </div>
        <AppDataTable
          v-else
          :columns="columns"
          :rows="spaces"
          :loading="pending"
          :filtered="filtered"
          empty-icon="lucide:square-parking"
          :empty-title="filtered ? 'No space matches' : 'No spaces yet'"
          :empty-description="filtered ? 'Try another filter or search.' : 'Add the community\'s parking spaces, lockers and racks, one at a time or from a pattern.'"
          v-model:sort="sort"
          :phone="spacesPhone"
          :phone-page-size="PHONE_PAGE"
          data-testid="spaces-table"
          @row-click="openSpace"
        >
          <template #cell-label="{ row }">
            <span class="inline-flex items-center gap-2 font-medium t-text">
              <Icon :name="`lucide:${row.type.icon}`" class="size-4 t-text-muted" aria-hidden="true" />
              {{ row.label }}
            </span>
          </template>
          <template #cell-status="{ row }"><SpacesSpaceStatusChip :status="row.status" /></template>
          <template #cell-unit="{ row }">
            <span v-if="row.unit" class="t-text">{{ row.unit.unit_number }}</span>
            <span v-else class="t-text-muted">—</span>
          </template>
          <template #cell-actions="{ row }">
            <span class="inline-flex gap-1" @click.stop>
              <AppButton v-if="row.status === 'available'" size="sm" variant="outline" :data-assign="row.id" :aria-label="`Assign ${row.label}`" @click="assign(row)">Assign</AppButton>
              <AppButton v-else-if="row.status === 'assigned'" size="sm" variant="ghost" :data-release="row.id" :saving="rows.is(row.id)" saving-label="Releasing…" :aria-label="`Release ${row.label}`" @click="release(row)">Release</AppButton>
            </span>
          </template>
          <template v-if="filtered" #empty>
            <AppEmptyState variant="search" icon="lucide:square-parking" title="No space matches" description="Try another filter or search." size="sm">
              <template #actions>
                <AppButton variant="outline" @click="clearFilters">Clear filters</AppButton>
              </template>
            </AppEmptyState>
          </template>
        </AppDataTable>
      </template>

      <!-- Maps -->
      <template v-else-if="view === 'maps'">
        <AppDeskOnly v-if="phone && canRun" label="Draw and place maps on a computer" hint="Open it on a computer to draw a map." data-testid="space-maps-desk-note" />
        <div v-if="!maps.length" class="ios-card">
          <AppEmptyState
            icon="lucide:map"
            title="No maps yet"
            description="A floor plan (an image or a PDF page) with pins, or a grid of rows and columns. Spaces work without one; a map shows members where theirs is."
            size="sm"
          >
            <template v-if="canRun && !phone" #actions>
              <AppButton @click="newMap">New map</AppButton>
            </template>
          </AppEmptyState>
        </div>
        <div v-else class="grid gap-4 sm:grid-cols-2 xl:grid-cols-3">
          <article v-for="m in maps" :key="m.id" class="ios-card p-4 grid gap-3" :data-map="m.id">
            <div class="flex items-start gap-3">
              <span class="size-10 shrink-0 rounded-xl t-bg-subtle flex items-center justify-center" aria-hidden="true">
                <Icon :name="m.kind === 'grid' ? 'lucide:grid-3x3' : 'lucide:image'" class="size-5 t-text-muted" />
              </span>
              <div class="min-w-0">
                <h2 class="type-card t-text truncate">{{ m.title }}</h2>
                <p class="text-sm t-text-muted">
                  {{ m.kind === "grid" ? `Grid ${m.grid_rows} × ${m.grid_columns}` : m.image ? "Floor plan" : "Floor plan, no image yet" }}
                  · {{ placedOn(m) }} of {{ m.spaces.length }} placed
                </p>
              </div>
            </div>
            <div class="flex flex-wrap gap-2">
              <AppButton size="sm" as-child><NuxtLink :to="editorPath(m.id)">Open</NuxtLink></AppButton>
              <AppButton size="sm" variant="outline" @click="mapSettings(m)">Settings</AppButton>
              <AppButton size="sm" variant="ghost" class="text-destructive" :saving="rows.is(m.id)" saving-label="Deleting…" @click="removeMap(m)">Delete</AppButton>
            </div>
          </article>
        </div>
      </template>

      <!-- Types -->
      <div v-else class="ios-card p-4 sm:p-6">
        <SpacesSpaceTypesEditor :types="typesData ?? EMPTY_TYPES" @changed="onTypesChanged" />
      </div>
    </PageContainer>

    <SpacesSpaceAddSheet v-model:open="adding" :types="types" :maps="maps" @added="refreshAll" />
    <SpacesSpaceSheet
      ref="spaceSheet"
      v-model:open="spaceSheetOpen"
      :space-id="openSpaceId"
      :types="types"
      :maps="maps"
      @changed="refreshAll"
      @assign="assign"
      @release="release"
    />
    <SpacesSpaceAssignSheet v-model:open="assignOpen" :space="assigning" @done="afterAssign" />
    <SpacesSpaceMapSettingsSheet v-model:open="mapSheetOpen" :map="editingMap" @saved="onMapSaved" />
  </div>
</template>
