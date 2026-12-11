<script setup lang="ts">
import { toast } from "vue-sonner";
import type { OccupantRecord, UnitRecordsResponse, UnitRecordMember } from "#core/app/composables/useUnitRecords";
import { vehicleName, vehicleSpotLabel } from "#core/shared/spaces/vehicles";
import { calendarDayOf, formatCalendarDay } from "#core/shared/calendar-day";
import { representativeLabel } from "#core/shared/members/residency";
import type { RunnerSpace } from "#core/app/composables/useSpaces";

const { confirm } = useConfirm();

definePageMeta({
  middleware: ["admin-or-board", "subscription"],
  layout: "auth",
});

const route = useRoute();
const unitId = computed(() => route.params.id as string);

const { selectedOrgId } = await useSelectedOrg();
const { getUrl, getAuthUrl } = useDirectusFiles();
const {
  fetchRecords,
  split,
  createPet,
  updatePet,
  createVehicle,
  updateVehicle,
  createLease,
  updateLease,
  uploadLeaseDocument,
  endRecord,
} = useUnitRecords(unitId);

const { data, status, refresh, error } = await useAsyncData(
  () => `unit-records-${unitId.value}`,
  () => fetchRecords(),
  { watch: [unitId], server: false }
);
// server: false, so the server renders "idle": count it as loading, or the
// server's empty state and the client's first-render spinner disagree at hydration.
const pending = computed(() => status.value === "idle" || status.value === "pending");

const records = computed<UnitRecordsResponse | null>(() => data.value || null);
const canManage = computed(() => !!records.value?.canManage);

// Members for the form pickers (admins only — they have Directus read access).
const { list: listMembers } = useDirectusItems("hoa_members");
const { data: members } = await useAsyncData(
  () => `unit-members-${selectedOrgId.value}`,
  async () => {
    if (!selectedOrgId.value) return [] as UnitRecordMember[];
    const rows = await listMembers({
      fields: ["id", "first_name", "last_name", "member_type"],
      filter: { organization: { _eq: selectedOrgId.value }, status: { _eq: "active" } },
      sort: ["first_name", "last_name"],
      limit: -1,
    });
    return (rows || []) as UnitRecordMember[];
  },
  { watch: [selectedOrgId], server: false, default: () => [] as UnitRecordMember[] }
);

const occupants = computed(() => split(records.value?.occupants));
const pets = computed(() => split(records.value?.pets));
const vehicles = computed(() => split(records.value?.vehicles));
const leases = computed(() => split(records.value?.leases));

// ── Modal state ───────────────────────────────────────────────────────────────
type FormKind = "pet" | "vehicle" | "lease";
const showModal = ref(false);
const formKind = ref<FormKind>("pet");
const editing = ref<any | null>(null);

const openAdd = (kind: FormKind) => {
  formKind.value = kind;
  editing.value = null;
  showModal.value = true;
};
const openEdit = (kind: FormKind, item: any) => {
  formKind.value = kind;
  editing.value = item;
  showModal.value = true;
};

const modalTitle = computed(() => {
  const verb = editing.value ? "Edit" : "Add";
  return `${verb} ${formKind.value}`;
});

const onSubmit = async (payload: Record<string, any>) => {
  try {
    if (formKind.value === "pet") {
      editing.value ? await updatePet(editing.value.id, payload) : await createPet(payload as any);
    } else if (formKind.value === "vehicle") {
      editing.value ? await updateVehicle(editing.value.id, payload) : await createVehicle(payload as any);
    } else {
      editing.value ? await updateLease(editing.value.id, payload) : await createLease(payload as any);
    }
    toast.success(editing.value ? "Record updated" : "Record added");
    showModal.value = false;
    editing.value = null;
    await refresh();
  } catch (e: any) {
    toast.error(e?.data?.message || e?.message || "Failed to save record");
  }
};

const onEnd = async (kind: FormKind, item: any) => {
  const label = kind === "lease" ? "Mark this lease ended?" : `Move out / end this ${kind}?`;
  if (!(await confirm({ title: label, body: "It will be archived (kept in history), not deleted.", confirmLabel: "End", destructive: true }))) return;
  try {
    await endRecord(kind, item.id);
    toast.success("Record ended and archived");
    await refresh();
  } catch (e: any) {
    toast.error(e?.data?.message || e?.message || "Failed to end record");
  }
};

// ── Formatting helpers ────────────────────────────────────────────────────────
// Start and end dates are calendar days: read as midnight UTC, a viewer west of
// UTC saw the day before ("May 31" for a car registered Jun 1).
const fmtDate = (v?: string | null) => {
  const day = calendarDayOf(v);
  return day ? formatCalendarDay(day) : "";
};
const range = (s?: string | null, e?: string | null) => {
  if (!s && !e) return "";
  return `${fmtDate(s) || "—"} → ${e ? fmtDate(e) : "present"}`;
};
const money = (v?: number | null) =>
  v == null ? "" : new Intl.NumberFormat(undefined, { style: "currency", currency: "USD" }).format(v);
const memberName = (m?: Pick<UnitRecordMember, "first_name" | "last_name"> | null) =>
  m ? `${m.first_name || ""} ${m.last_name || ""}`.trim() || "—" : "—";

/** "Owner's property manager · can vote · authorized by Jane Ames, Jun 1, 2026". */
const representativeWords = (o: OccupantRecord) =>
  [
    representativeLabel(o.acts_as),
    o.can_vote ? "can vote" : "can't vote",
    o.can_manage_billing ? "can pay this unit's charges" : null,
    o.authorized_by
      ? `authorized by ${o.authorized_by}${o.authorized_on ? `, ${fmtDate(o.authorized_on)}` : ""}`
      : "no authorization recorded",
  ].filter(Boolean).join(" · ");

const { buildOrgPath } = useOrgNavigation();

// ── Spaces (docs/spec-spaces.md, "Pages" › Admin unit page) ────────────────
// The unit's current spaces, for whoever runs spaces (the route says so with
// `canRun`). Assign picks a free space; Release ends the assignment and clears
// the link on any vehicle that used it, so the records are read again after.
const { isEnabled } = useModules();
const spacesApi = useSpaces();
const { data: unitSpaces, refresh: refreshSpaces } = await useAsyncData(
  () => `unit-spaces-${unitId.value}`,
  async () => {
    if (!isEnabled("spaces")) return null;
    try {
      const res = await spacesApi.list({ unit: unitId.value });
      if (!res.canRun) return null;
      return res.spaces.filter((s): s is RunnerSpace => s.kind === "full" && s.unit?.id === unitId.value);
    } catch {
      return null;
    }
  },
  { watch: [unitId], server: false, default: () => null }
);
const assignSpaceOpen = ref(false);
async function afterSpaceChange() {
  await Promise.all([refreshSpaces(), refresh()]);
}
async function releaseSpace(s: RunnerSpace) {
  const ok = await confirm({
    title: `Release ${s.label}?`,
    body: "It is no longer this unit's from today, and any vehicle linked to it loses the link. The unit's residents are told in the app.",
    confirmLabel: "Release",
  });
  if (!ok) return;
  try {
    await spacesApi.release(s.id);
    toast.success(`${s.label} released`);
    await afterSpaceChange();
  } catch (e) {
    toast.error(spaceErrorOf(e, "Couldn't release the space.").message);
  }
}
const sinceDate = (d: string | null) => fmtDate(d);
</script>

<template>
  <div class="ui-kit min-h-screen t-bg">
    <PageContainer class="space-y-6">
      <!-- Back -->
      <BackLink :to="buildOrgPath('/admin/units')" label="All units" />

      <div v-if="pending" class="py-20 flex justify-center"><div class="spinner-ios" /></div>

      <div v-else-if="error" class="ios-card p-6 text-center">
        <Icon name="lucide:alert-circle" class="w-6 h-6 mx-auto mb-2 text-red-500" />
        <p class="t-text-secondary">{{ (error as any)?.data?.message || "You don’t have access to this unit." }}</p>
      </div>

      <template v-else-if="records">
        <!-- Header -->
        <header class="flex items-center justify-between gap-3">
          <div>
            <div class="flex items-center gap-2">
              <h1 class="text-3xl font-bold t-text">Unit {{ records.unit.unit_number }}</h1>
              <AppStatusDot :tone="records.unit.status === 'active' ? 'good' : 'neutral'" :label="records.unit.status" class="capitalize" />
            </div>
            <p v-if="records.unit.mailbox" class="text-sm t-text-secondary mt-1">Mailbox {{ records.unit.mailbox }}</p>
            <p class="text-sm t-text-muted mt-1">Resident records — current occupants and full history.</p>
          </div>
          <span v-if="records.access !== 'admin'" class="type-meta t-text-muted inline-flex items-center gap-1">
            <Icon name="lucide:eye" class="w-3.5 h-3.5" /> View only
          </span>
        </header>

        <!-- Occupants -->
        <UnitsUnitRecordList title="Occupants" icon="users" :current="occupants.current" :history="occupants.history" :can-manage="false" hide-end>
          <template #item="{ item }">
            <div class="flex items-center justify-between gap-2">
              <div class="min-w-0">
                <p class="text-sm font-medium t-text truncate">
                  {{ memberName(item.member_id) }}
                  <span v-if="item.is_primary_unit" class="ml-1 text-[10px] uppercase tracking-wide text-violet-600">primary</span>
                </p>
                <p class="text-xs t-text-muted">
                  <span v-if="item.member_type === 'representative'">{{ representativeWords(item) }}</span>
                  <span v-else class="capitalize">{{ item.member_type || item.member_id?.member_type || "resident" }}</span>
                  <span v-if="item.ownership_percentage"> · pays {{ item.ownership_percentage }}% of this unit's charges</span>
                  <template v-if="range(item.start_date, item.end_date)"> · {{ range(item.start_date, item.end_date) }}</template>
                </p>
              </div>
            </div>
          </template>
        </UnitsUnitRecordList>

        <!-- Names on payments: admins and the board; absent for anyone else -->
        <BankPaymentNames v-if="selectedOrgId" :org-id="selectedOrgId" :unit-id="unitId" />

        <!-- Pets -->
        <UnitsUnitRecordList
          title="Pets" icon="paw-print" add-label="Pet"
          :current="pets.current" :history="pets.history" :can-manage="canManage"
          @add="openAdd('pet')" @edit="(i) => openEdit('pet', i)" @end="(i) => onEnd('pet', i)"
        >
          <template #item="{ item }">
            <div class="flex items-center gap-3">
              <div class="w-9 h-9 rounded-lg overflow-hidden t-bg flex items-center justify-center shrink-0">
                <img v-if="item.image" :src="getUrl(item.image, { width: 72, height: 72, fit: 'cover' }) || ''" alt="" class="w-full h-full object-cover" />
                <Icon v-else name="lucide:paw-print" class="w-4 h-4 t-text-muted" />
              </div>
              <div class="min-w-0">
                <p class="text-sm font-medium t-text truncate">{{ item.name }} <span class="t-text-muted font-normal capitalize">· {{ item.type }}</span></p>
                <p class="text-xs t-text-muted truncate">
                  <span v-if="item.breed">{{ item.breed }} · </span>
                  <span v-if="item.weight">{{ item.weight }} · </span>
                  {{ memberName(item.member_id) }}<template v-if="range(item.start_date, item.end_date)"> · {{ range(item.start_date, item.end_date) }}</template>
                </p>
              </div>
            </div>
          </template>
        </UnitsUnitRecordList>

        <!-- Spaces: for whoever runs spaces -->
        <section v-if="unitSpaces" class="ios-card p-5 space-y-3" aria-labelledby="unit-spaces" data-testid="unit-spaces">
          <div class="flex items-center justify-between gap-2">
            <div class="flex items-center gap-2">
              <Icon name="lucide:square-parking" class="size-5 t-text-secondary" aria-hidden="true" />
              <h2 id="unit-spaces" class="type-card t-text">Spaces</h2>
              <span class="text-xs t-text-muted">{{ unitSpaces.length }} current</span>
            </div>
            <AppButton size="sm" variant="outline" class="rounded-md" :disabled="records.unit.status !== 'active'" @click="assignSpaceOpen = true">
              <Icon name="lucide:plus" class="size-4" /> Assign
            </AppButton>
          </div>
          <ul v-if="unitSpaces.length" class="divide-y t-border-divider">
            <li v-for="s in unitSpaces" :key="s.id" class="flex items-center gap-3 py-2">
              <Icon :name="`lucide:${s.type.icon}`" class="size-4 t-text-muted shrink-0" aria-hidden="true" />
              <div class="min-w-0 flex-1">
                <p class="text-sm font-medium t-text truncate">{{ s.label }} <span class="t-text-muted font-normal">· {{ s.type.label }}</span></p>
                <p class="text-xs t-text-muted truncate">
                  <template v-if="s.starts_on">Since {{ sinceDate(s.starts_on) }} · </template><template v-if="s.map">{{ s.map.title }} · </template>
                  {{ s.vehicle_count ?? 0 }} {{ s.vehicle_count === 1 ? "vehicle" : "vehicles" }}
                </p>
              </div>
              <AppButton size="sm" variant="ghost" @click="releaseSpace(s)">Release</AppButton>
            </li>
          </ul>
          <p v-else class="text-sm t-text-muted">No space is assigned to this unit.</p>
        </section>

        <!-- Vehicles -->
        <UnitsUnitRecordList
          title="Vehicles" icon="car" add-label="Vehicle"
          :current="vehicles.current" :history="vehicles.history" :can-manage="canManage"
          @add="openAdd('vehicle')" @edit="(i) => openEdit('vehicle', i)" @end="(i) => onEnd('vehicle', i)"
        >
          <template #item="{ item }">
            <div class="flex items-center gap-3">
              <div class="w-9 h-9 rounded-lg overflow-hidden t-bg flex items-center justify-center shrink-0">
                <img v-if="item.image" :src="getUrl(item.image, { width: 72, height: 72, fit: 'cover' }) || ''" alt="" class="w-full h-full object-cover" />
                <Icon v-else name="lucide:car" class="w-4 h-4 t-text-muted" />
              </div>
              <div class="min-w-0">
                <p class="text-sm font-medium t-text truncate">{{ vehicleName(item) }}</p>
                <p class="text-xs t-text-muted truncate">
                  <span v-if="item.license_plate">{{ item.license_plate }} · </span>
                  <span v-if="vehicleSpotLabel(item)">{{ vehicleSpotLabel(item) }} · </span>
                  {{ memberName(item.member_id) }}<template v-if="range(item.start_date, item.end_date)"> · {{ range(item.start_date, item.end_date) }}</template>
                </p>
              </div>
            </div>
          </template>
        </UnitsUnitRecordList>

        <!-- Leases -->
        <UnitsUnitRecordList
          title="Leases" icon="file-text" add-label="Lease"
          :current="leases.current" :history="leases.history" :can-manage="canManage"
          @add="openAdd('lease')" @edit="(i) => openEdit('lease', i)" @end="(i) => onEnd('lease', i)"
        >
          <template #item="{ item }">
            <div class="flex items-center justify-between gap-2">
              <div class="min-w-0">
                <p class="text-sm font-medium t-text truncate">
                  <template v-if="!item.tenant && item.invited_tenant">
                    {{ memberName(item.invited_tenant) }} <span class="t-text-muted font-normal">(invited)</span>
                  </template>
                  <template v-else>{{ memberName(item.tenant) }}</template>
                  <span v-if="item.owner" class="t-text-muted font-normal">· owner {{ memberName(item.owner) }}</span>
                </p>
                <p class="text-xs t-text-muted truncate">
                  <span class="capitalize">{{ item.status }}</span><template v-if="range(item.start_date, item.end_date)"> · {{ range(item.start_date, item.end_date) }}</template>
                  <span v-if="item.rent_amount"> · {{ money(item.rent_amount) }}/mo</span>
                </p>
              </div>
              <a v-if="item.document" :href="getAuthUrl(item.document) || ''" target="_blank" class="text-xs text-blue-600 hover:underline shrink-0 inline-flex items-center gap-1">
                <Icon name="lucide:paperclip" class="w-3.5 h-3.5" /> Doc
              </a>
            </div>
          </template>
        </UnitsUnitRecordList>
      </template>

      <!-- Add/Edit sheet -->
      <AppBottomSheet v-model:open="showModal" :title="modalTitle">
        <UnitsPetForm v-if="formKind === 'pet'" :members="members" :record="editing" @submit="onSubmit" @cancel="showModal = false" />
        <UnitsVehicleForm v-else-if="formKind === 'vehicle'" :members="members" :record="editing" :unit-id="unitId" @submit="onSubmit" @cancel="showModal = false" />
        <UnitsLeaseForm v-else :members="members" :record="editing" :upload="uploadLeaseDocument" @submit="onSubmit" @cancel="showModal = false" />
      </AppBottomSheet>
      <SpacesSpaceAssignSheet
        v-if="records"
        v-model:open="assignSpaceOpen"
        :unit-id="unitId"
        :unit-number="records.unit.unit_number"
        @done="afterSpaceChange"
      />
    </PageContainer>
  </div>
</template>
