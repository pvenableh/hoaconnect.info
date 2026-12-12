<script setup lang="ts">
// The responsibilities register (plan §3.4, docs/spec-responsibilities.md): who
// handles what, in five sections, as of any day. On the resource scaffold, so it
// reads like every other index: header, search, one status control, the rows,
// and a panel for one job.
//
// nav-gate: admins, every board seat (responsibilities:read) and managers with
// the responsibilities grant. Reading is all a board seat does here; the
// editors' controls (New job, the template, hand-over, edit, retire) show only
// when the route says `viewer.canEdit`, and the visibility switches only for an
// admin. Each route checks again.
//
// Two modes over the same rows and the same as-of day (plan §3.4, Phase 2c):
// Grid (the index) and Map (holders beside jobs, with a slider through time),
// kept in the URL as `?view=map`. Everyone who reads the register gets both.
// The map resolves any day from the rows already loaded (every holder row ever,
// with its office terms), so the slider makes no request; the grid and the panel
// draw what the route built for one day, so they read once for the slider's day
// before they show.
//
// Focus (Session 18): picking a holder FILTERS, in both modes, to the jobs
// they hold (a person directly or through an office), and "Unassigned" is its
// own switch, shown by default here (they are the work to do). Both live in
// the URL (`?holder=`, `?unassigned=0`), so Grid and Map share them and a link
// reopens them; the rules are pure (core/shared/responsibilities/focus.ts).
//
// On a phone (W11.3, docs/plan-ux-rollout.md 2.8): the list only. The map and
// the drag strip are desk tools; a row's ⋯ assigns or hands over through the
// same holder sheet a drop opens, and one line offers the map's link to open on
// a computer. The row is the W5.3 phone contract: the job, then its status dot,
// who holds it and when it was last verified.
import { toast } from "vue-sonner";
import type { HolderVerb } from "~/components/Responsibilities/RowMore.vue";
import { CATEGORIES, FLORIDA_CONDOMINIUM, cadenceLabel, basisLabel } from "#core/shared/responsibilities/config";
import { PICK_KINDS, REGISTER_GROUPS, whoLine, type HolderPick } from "#core/shared/responsibilities/register-view";
import { changeDays, mapModel } from "#core/shared/responsibilities/map";
import { focusLabel, focusMap, focusOptions } from "#core/shared/responsibilities/focus";
import type { HolderView, RegisterRow } from "#core/shared/responsibilities/views";

definePageMeta({
  middleware: ["nav-gate", "subscription"],
  layout: "auth",
});

const { selectedOrgId } = await useSelectedOrg();
const reg = useResponsibilitiesResource(selectedOrgId);
const { resource: register, viewer, visibility, asOf, asOfIsToday, meta } = reg;
const { confirm } = useConfirm();

const creating = ref(false);

// The whole-layout branch (map, header) waits for mount, so hydration agrees;
// the cells follow the table's own phone row (below 640 px).
const phoneLayout = usePhoneLayout();
const { isCompact: phoneRow } = useWidthClass();

// ── Drag a person or office onto a job (Session 13) ─────────────────────────
// A drop opens the holder sheet with the pick already made. The sheet confirms
// the date and calls the same route it always calls: hand-over when the job has
// someone open, otherwise add a holder. Nothing is saved on the drop itself.
const HOLDER_MIME = "application/x-responsibility-holder";
const dropJob = ref<RegisterRow | null>(null);
const dropPick = ref<HolderPick | null>(null);
const dropHolder = ref<HolderView | null>(null);
const dropMode = ref<"hand-over" | "assign">("assign");
const dropSheet = ref(false);

const pickKinds = new Set<string>(PICK_KINDS.map((k) => k.key));
// Focus options are keyed `kind:ref`; only the kinds the holder sheet can take.
const draggable = computed(() =>
  holders.value
    .map((o) => ({ ...o, kind: o.value.slice(0, Math.max(0, o.value.indexOf(":"))), ref: o.value.slice(o.value.indexOf(":") + 1) }))
    .filter((o) => pickKinds.has(o.kind) && o.ref),
);

function startHolderDrag(e: DragEvent, o: { kind: string; ref: string }) {
  if (!e.dataTransfer) return;
  e.dataTransfer.setData(HOLDER_MIME, JSON.stringify({ kind: o.kind, value: o.ref }));
  e.dataTransfer.effectAllowed = "move";
}

function onHolderDrop(job: RegisterRow, payload: string) {
  let pick: HolderPick;
  try {
    pick = JSON.parse(payload) as HolderPick;
  } catch {
    return;
  }
  if (!pick?.value || !pickKinds.has(pick.kind)) return;
  const open: HolderView | null = job.assignees.find((a) => !a.end_date) ?? null;
  dropJob.value = job;
  dropPick.value = pick;
  dropHolder.value = open;
  dropMode.value = open ? "hand-over" : "assign";
  dropSheet.value = true;
}

/** A phone row's ⋯: the holder sheet, as a drop opens it, with nobody picked yet. */
function actOnRow(job: RegisterRow, verb: HolderVerb) {
  dropJob.value = job;
  dropPick.value = null;
  dropHolder.value = verb.holder;
  dropMode.value = verb.mode;
  dropSheet.value = true;
}

const columns = [
  { key: "title", label: "Job", sortable: true },
  { key: "who", label: "Who", value: (r: RegisterRow) => whoLine(r) },
  { key: "cadence", label: "Cadence", hideOnMobile: true, value: (r: RegisterRow) => cadenceLabel(r.cadence) },
  { key: "basis", label: "Basis", hideOnMobile: true, value: (r: RegisterRow) => basisLabel(r.basis || "unknown") },
  { key: "last_verified", label: "Last verified", sortable: true, hideOnMobile: true },
  { key: "status", label: "Status" },
];

// Two lines per job, the same at every width: the job and its status on top; who,
// cadence, basis and last verified beneath, inline. A long "who" wraps inside
// its own row instead of squeezing a column.
const stack = {
  primary: "title",
  end: "status",
  meta: ["who", "cadence", "basis", "last_verified"],
  bare: ["who"],
};

// The phone row (W5.3): the job, then the status dot, who and last verified.
// Cadence and basis move into the job's page.
const phone = { primary: "title", status: "status", meta: ["who", "last_verified"] };
const STATUS_TONE: Record<string, "good" | "warn" | "neutral"> = { active: "good", disputed: "warn", retired: "neutral" };
const STATUS_WORD: Record<string, string> = { active: "Active", disputed: "Disputed", retired: "Retired" };


// The as-of control reads the register as it stood on a day. A date half typed
// into the field is not a date yet, so only a whole one reloads.
const onAsOf = (v: string) => {
  if (/^\d{4}-\d{2}-\d{2}$/.test(v) && v !== asOf.value) void reg.setAsOf(v);
};

async function applyFlorida() {
  const ok = await confirm({
    title: "Add the Florida condominium list?",
    body: `Adds up to ${FLORIDA_CONDOMINIUM.rows.length} standing jobs in five sections, with no one assigned yet. Jobs you already have are skipped, so applying it again adds nothing.`,
    confirmLabel: "Add Jobs",
  });
  if (ok) await reg.applyTemplate(FLORIDA_CONDOMINIUM.key);
}

// ── Grid | Map ──────────────────────────────────────────────────────────────
const view = useTabQuery({ key: "view", values: ["grid", "map"], fallback: "grid" });
// A phone shows the list, whatever the link asked for (the map is a desk tool).
const shown = computed(() => (phoneLayout.value ? "grid" : view.value));
const viewItems = [
  { value: "grid", label: "Grid", icon: "lucide:rows-3" },
  { value: "map", label: "Map", icon: "lucide:waypoints" },
];

const today = registerToday();
const day = computed(() => asOf.value || today);

// The slider snaps to the days anything changes, and today. A day typed into the
// field (or brought from the grid) joins them until another is typed, so the
// thumb has somewhere to sit without the list shifting under a drag.
const baseDays = computed(() => [...new Set([...changeDays(register.rows), today])].sort());
const pinned = ref(day.value);
watch(day, (d) => {
  if (!baseDays.value.includes(d)) pinned.value = d;
});
const snapDays = computed(() => [...new Set([...baseDays.value, pinned.value])].sort());

const map = computed(() => mapModel(register.rows, day.value));

// ── Focus: a holder, and the Unassigned switch ──────────────────────────────
const { holder, unassigned, focus, showAll } = useRegisterFocus({ unassignedDefault: true });
const focused = computed(() => focusMap(map.value, focus.value));
const holders = computed(() => focusOptions(map.value));
// The phone's filter chips (W5.2).
const filterLabels = {
  category: (v: string) => CATEGORIES.find((c) => c.key === v)?.label,
  holder: (v: string) => holders.value.find((h) => h.value === v)?.label,
  basis: () => "Basis unknown",
  review: () => "Review overdue",
};
const holderLabel = computed(() => (focused.value.holder ? focusLabel(focused.value.holder, focused.value.shown) : null));
// The last name the pick resolved to, for a day it holds nothing (it is not on the map then).
const lastHolderName = ref<string | null>(null);
watch(
  () => focused.value.holder,
  (h) => {
    if (h) lastHolderName.value = h.label;
  },
  { immediate: true },
);
const emptyFocus = computed(() => {
  const f = focused.value;
  if (f.empty === "holder") return { title: `Nothing for ${f.holder?.label ?? lastHolderName.value ?? "that holder"} on this day`, description: "They hold no jobs on the day shown. Move the day, or show everyone." };
  if (f.empty === "unassigned-hidden") return { title: "Only unassigned jobs on this day", description: "Every job on the day shown is unassigned, and the Unassigned switch is hiding them." };
  return null;
});

// The grid's filters mirror the URL (and a filter cleared in the grid clears it there).
watch(
  focus,
  (f) => {
    register.filters.holder = f.holder ?? "any";
    register.filters.unassigned = f.unassigned ? "show" : "hide";
  },
  { immediate: true },
);
watch(
  () => register.filters.holder,
  (v) => {
    const next = !v || v === "any" ? null : v;
    if (next !== holder.value) holder.value = next;
  },
);
watch(
  () => register.filters.unassigned,
  (v) => {
    const next = v !== "hide";
    if (next !== unassigned.value) unassigned.value = next;
  },
);

/** The slider: a snap day, no request. */
const slideTo = (d: string) => {
  asOf.value = d;
};

/** A typed day: inside the days the rows cover, no request; outside, one read. */
function typeDay(d: string) {
  pinned.value = d;
  const days = baseDays.value;
  if (d >= days[0]! && d <= days[days.length - 1]!) asOf.value = d;
  else void reg.setAsOf(d);
}

// The grid and the panel show the rows the route built for `meta.asOf`.
const stale = computed(() => !!meta.value && meta.value.asOf !== day.value);
watch(shown, (v) => {
  if (v === "grid" && stale.value) void reg.setAsOf(day.value);
});

async function openJob(id: string) {
  if (stale.value) await reg.setAsOf(day.value);
  const row = register.rows.find((r) => r.id === id);
  if (row) await register.open(row);
}

const pdfHref = computed(
  () => `/api/org/responsibilities/export.pdf?orgId=${encodeURIComponent(selectedOrgId.value ?? "")}&asOf=${encodeURIComponent(asOf.value)}`,
);

// ── The phone's header and its desk-only line ───────────────────────────────
const phonePrimary = computed(() =>
  viewer.value.canEdit ? { label: "New job", icon: "lucide:plus", testid: "responsibility-new", onSelect: () => (creating.value = true) } : undefined,
);
const phoneMore = computed(() => [
  ...(viewer.value.canEdit ? [{ label: "Add the Florida condominium list", icon: "lucide:list-plus", onSelect: () => void applyFlorida() }] : []),
  { label: "Export PDF", icon: "lucide:file-down", onSelect: () => void window.open(pdfHref.value, "_blank", "noopener") },
]);

async function copyMapLink() {
  const url = new URL(window.location.href);
  url.searchParams.set("view", "map");
  try {
    await navigator.clipboard.writeText(url.toString());
    toast.success("Link copied", { description: "Open it on a computer to use the map." });
  } catch {
    toast("Use the map on a computer", { description: url.toString() });
  }
}

const emptyDescription = computed(() =>
  viewer.value.canEdit
    ? "Start from the Florida condominium list, or add jobs one at a time. Then say who holds each."
    : "The board hasn't added any jobs yet.",
);
</script>

<template>
  <div class="min-h-screen t-bg t-text t-transition">
    <PageContainer class="space-y-6">
      <AppPageHeader
        title="Responsibilities"
        description="Who handles what in the community, how often, and who did before."
        :primary="phoneLayout ? phonePrimary : undefined"
        :more="phoneLayout ? phoneMore : undefined"
      >
        <template #meta>
          <span v-if="!asOfIsToday" class="type-meta text-warning">As of {{ registerDay(asOf) }}</span>
        </template>
        <template v-if="!phoneLayout" #actions>
          <AppButton v-if="viewer.canEdit" variant="outline" class="rounded-md max-sm:h-auto max-sm:whitespace-normal max-sm:py-2" @click="applyFlorida">
            <Icon name="lucide:list-plus" class="w-4 h-4 mr-1.5" />
            <span class="max-sm:hidden">Start from the Florida condominium list</span>
            <span class="sm:hidden">Florida list</span>
          </AppButton>
          <AppButton variant="outline" class="rounded-md" as-child>
            <a :href="pdfHref" target="_blank" rel="noopener">
              <Icon name="lucide:file-down" class="w-4 h-4 mr-1.5" />
              Export PDF
            </a>
          </AppButton>
          <ResponsibilitiesVisibilityMenu
            v-if="viewer.isAdmin"
            :visibility="visibility"
            :rows="register.rows"
            :set-visibility="reg.setVisibility"
          />
          <AppButton v-if="viewer.canEdit" class="rounded-md" @click="creating = true">
            <Icon name="lucide:plus" class="w-4 h-4 mr-1.5" />
            New job
          </AppButton>
        </template>
      </AppPageHeader>

      <AppTabLine v-if="!phoneLayout" v-model="view" :items="viewItems" label="Register views" />

      <ResponsibilitiesFocusBar
        v-if="register.total"
        v-model:unassigned="unassigned"
        :holder-label="holderLabel"
        :unassigned-count="map.unassigned.length"
        @clear="holder = null"
      />

      <AppEmptyState v-if="shown === 'grid' && emptyFocus" :title="emptyFocus.title" :description="emptyFocus.description" icon="lucide:filter-x" size="sm">
        <template #actions>
          <AppButton variant="outline" size="sm" class="rounded-md" @click="showAll">Show All</AppButton>
        </template>
      </AppEmptyState>

      <div
        v-if="!phoneLayout && viewer.canEdit && shown === 'grid' && draggable.length"
        class="flex flex-wrap items-center gap-2 max-sm:hidden"
        aria-label="People and offices you can drag onto a job"
      >
        <span class="type-meta t-text-muted">Drag onto a job to hand it over or add a holder:</span>
        <AppButton
          v-for="o in draggable"
          :key="o.value"
          variant="outline"
          size="sm"
          class="rounded-md cursor-grab"
          draggable="true"
          @dragstart="startHolderDrag($event, o)"
        >
          {{ o.label }}
        </AppButton>
      </div>

      <AppResourceIndex
        v-if="shown === 'grid' && !emptyFocus"
        :resource="register"
        :columns="columns"
        :noun="{ one: 'job', other: 'jobs' }"
        :can-create="viewer.canEdit"
        create-label="New job"
        search-placeholder="Search job, section or holder"
        empty-title="No jobs yet"
        :empty-description="emptyDescription"
        empty-icon="lucide:list-checks"
        :group="(r: RegisterRow) => r.category"
        :groups="REGISTER_GROUPS"
        :stack="stack"
        :phone="phone"
        :filter-labels="filterLabels"
        :row-class="(r: RegisterRow) => (r.status === 'retired' ? 'opacity-70' : undefined)"
        data-register-view="grid"
        @create="creating = true"
      >
        <!-- Phone: the three figures are one strip (plan §3.4, rule 2). Same taps as the shared count strip. -->
        <template #summary="{ activeStatus, setStatus, clear, isFiltered }">
          <AppStatBand
            v-if="register.statusItems.length > 1 && !(register.pending && !register.total)"
            fit
            class="flex flex-wrap gap-3"
          >
            <AppButton
              v-for="s in register.statusItems"
              :key="s.value"
              variant="ghost"
              class="ios-card h-auto min-h-11 min-w-0 sm:min-w-[6.5rem] flex-col items-start gap-0.5"
              :class="{ 'is-active': activeStatus === s.value }"
              :aria-pressed="activeStatus === s.value"
              @click="activeStatus === s.value ? clear() : setStatus(s.value)"
            >
              <span class="text-xl font-semibold leading-tight tabular-nums"><AppCountUp :value="s.count" /></span>
              <span class="text-xs t-text-muted">{{ s.label }}</span>
            </AppButton>
          </AppStatBand>
          <AppButton v-if="isFiltered" variant="outline" size="sm" class="rounded-md" @click="clear()">
            Clear filter
          </AppButton>
        </template>

        <template #filters>
          <Select v-model="register.filters.category">
            <AppSelectTrigger class="w-44 rounded-md" aria-label="Section">
              <SelectValue />
            </AppSelectTrigger>
            <AppSelectContent>
              <SelectItem value="all">All sections</SelectItem>
              <SelectItem v-for="c in CATEGORIES" :key="c.key" :value="c.key">{{ c.label }}</SelectItem>
            </AppSelectContent>
          </Select>
          <Select v-model="register.filters.holder">
            <AppSelectTrigger class="w-44 rounded-md" aria-label="Holder">
              <SelectValue />
            </AppSelectTrigger>
            <AppSelectContent>
              <SelectItem value="any">Any holder</SelectItem>
              <SelectItem v-for="h in holders" :key="h.value" :value="h.value">{{ h.label }}</SelectItem>
            </AppSelectContent>
          </Select>
          <Select v-model="register.filters.basis">
            <AppSelectTrigger class="w-40 rounded-md" aria-label="Basis">
              <SelectValue />
            </AppSelectTrigger>
            <AppSelectContent>
              <SelectItem value="any">Any basis</SelectItem>
              <SelectItem value="unknown">Basis unknown</SelectItem>
            </AppSelectContent>
          </Select>
          <Select v-model="register.filters.review">
            <AppSelectTrigger class="w-40 rounded-md" aria-label="Review">
              <SelectValue />
            </AppSelectTrigger>
            <AppSelectContent>
              <SelectItem value="any">Any review</SelectItem>
              <SelectItem value="overdue">Review overdue</SelectItem>
            </AppSelectContent>
          </Select>
          <div class="flex items-center gap-2">
            <Label for="register-as-of" class="type-meta t-text-muted">As of</Label>
            <DateInput id="register-as-of" :model-value="asOf" class="w-40" @update:model-value="onAsOf" />
            <AppButton v-if="!asOfIsToday" variant="ghost" size="sm" @click="reg.setAsOf(null)">Today</AppButton>
          </div>
        </template>

        <template #cell-title="{ row }">
          <span v-if="phoneRow" class="flex items-center gap-2 min-w-0">
            <span class="t-text min-w-0 flex-1" :class="{ 'line-through': row.status === 'retired' }">{{ row.title }}</span>
            <ResponsibilitiesRowMore v-if="viewer.canEdit" :row="row" @act="(v: HolderVerb) => actOnRow(row, v)" />
          </span>
          <AppDropTarget
            v-else :accepts="[HOLDER_MIME]" :type="HOLDER_MIME" :disabled="!viewer.canEdit" @drop="(p: string) => onHolderDrop(row, p)">
            <span class="t-text" :class="{ 'line-through': row.status === 'retired' }">{{ row.title }}</span>
          </AppDropTarget>
        </template>
        <template #cell-who="{ row }">
          <span v-if="row.status === 'retired'" class="t-text-muted">—</span>
          <span v-else-if="phoneRow" :class="row.holders.length ? 't-text-secondary' : 'text-warning'">{{ whoLine(row) || "Unassigned" }}</span>
          <ResponsibilitiesHolderChips v-else :holders="row.holders" :unassigned-since="row.unassignedSince" />
        </template>
        <template #cell-basis="{ row }">
          <span :class="(row.basis || 'unknown') === 'unknown' ? 'text-warning' : 't-text-muted'">
            {{ basisLabel(row.basis || "unknown") }}
          </span>
        </template>
        <template #cell-cadence="{ value }">
          <span class="t-text-muted">{{ value || "—" }}</span>
        </template>
        <template #cell-last_verified="{ row }">
          <span v-if="phoneRow" :class="row.reviewOverdue ? 'text-warning' : 't-text-muted'">
            {{ row.last_verified ? `Verified ${registerDay(row.last_verified)}` : "Never verified" }}
          </span>
          <span v-else :class="row.reviewOverdue ? 'text-warning' : 't-text-muted'">
            {{ row.last_verified ? registerDay(row.last_verified) : "Never" }}
          </span>
        </template>
        <template #cell-status="{ row }">
          <AppStatusDot
            v-if="phoneRow"
            :tone="STATUS_TONE[row.status as string] ?? 'neutral'"
            :label="STATUS_WORD[row.status as string] ?? String(row.status)"
          />
          <span
            v-else
            class="inline-flex px-2 py-0.5 rounded-md text-xs font-medium capitalize"
            :class="RESPONSIBILITY_STATUS_CLASS[row.status as string]"
          >
            {{ row.status }}
          </span>
        </template>
      </AppResourceIndex>

      <div v-else-if="shown === 'map'" class="space-y-4">
        <ResponsibilitiesMapSlider :days="snapDays" :model-value="day" :today="today" @update:model-value="slideTo" @type="typeDay" />
        <AppEmptyState v-if="register.error" title="Could not load" :description="register.error" icon="lucide:cloud-off" size="sm">
          <template #actions>
            <AppButton variant="outline" size="sm" @click="register.refresh()">Try Again</AppButton>
          </template>
        </AppEmptyState>
        <p v-else-if="register.pending && !register.total" class="type-meta t-text-muted">Loading…</p>
        <AppEmptyState v-else-if="!register.total" title="No jobs yet" :description="emptyDescription" icon="lucide:list-checks">
          <template v-if="viewer.canEdit" #actions>
            <AppButton class="rounded-md" @click="creating = true">
              <Icon name="lucide:plus" class="w-4 h-4 mr-1.5" />
              New job
            </AppButton>
          </template>
        </AppEmptyState>
        <AppEmptyState v-else-if="emptyFocus" :title="emptyFocus.title" :description="emptyFocus.description" icon="lucide:filter-x" size="sm">
          <template #actions>
            <AppButton variant="outline" size="sm" class="rounded-md" @click="showAll">Show All</AppButton>
          </template>
        </AppEmptyState>
        <ResponsibilitiesMap
          v-else
          v-model:holder="holder"
          :model="focused.model"
          :total="focused.total"
          can-open
          @open="openJob"
        />
      </div>

      <!-- The map is a desk tool (2.8): one line on a phone, with the link to open there. -->
      <div v-if="phoneLayout && register.total" class="flex items-center justify-between gap-3 px-1" data-testid="responsibilities-map-desk-only">
        <p class="type-meta">Use the map on a computer</p>
        <AppButton size="sm" variant="outline" class="rounded-md shrink-0" @click="copyMapLink">
          <Icon name="lucide:link" class="w-3.5 h-3.5 mr-1.5" />
          Copy link
        </AppButton>
      </div>

      <ResponsibilitiesJobForm
        v-if="viewer.canEdit && selectedOrgId"
        v-model:open="creating"
        :org-id="selectedOrgId"
        :job="null"
        :create-job="reg.createJob"
        :patch-job="reg.patchJob"
      />
      <ResponsibilitiesHolderForm
        v-if="viewer.canEdit && selectedOrgId"
        v-model:open="dropSheet"
        :org-id="selectedOrgId"
        :job="dropJob"
        :mode="dropMode"
        :holder="dropHolder"
        :initial-pick="dropPick"
        :hand-over="reg.handOver"
        :add-holder="reg.addHolder"
      />
    </PageContainer>
  </div>
</template>
