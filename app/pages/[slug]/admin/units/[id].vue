<script setup lang="ts">
import { toast } from "vue-sonner";
import type { OccupantRecord, UnitRecordsResponse, UnitRecordMember } from "#core/app/composables/useUnitRecords";
import { vehicleName, vehicleSpotLabel } from "#core/shared/spaces/vehicles";
import { calendarDayOf, formatCalendarDay } from "#core/shared/calendar-day";
import { representativeLabel } from "#core/shared/members/residency";
import type { RunnerSpace } from "#core/app/composables/useSpaces";
import type { HeaderMoreItem } from "~/components/App/header-types";
import { getStateMeta } from "#core/app/config/requestWorkflows";
import { orderQueue, pastSla, queueAge } from "#core/shared/requests/queue";
import { latest } from "~/components/units/unit-phone";
import { DropdownMenu, DropdownMenuItem, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { failureReason } from "#core/shared/failure-reason";

// The unit's page, the same order on a phone and at the desk
// (docs/plan-ux-rollout.md W8.4, 2.9 "Records"): who lives here and how to
// reach them, what the unit owes (money:read only), its open requests, then
// vehicles and pets, leases, spaces and the names it pays under. Every edit
// is a sheet for its group; a phone opens this page from the Units list.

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
const pending = computed(() => !data.value && (status.value === "idle" || status.value === "pending"));

const records = computed<UnitRecordsResponse | null>(() => data.value || null);
const canManage = computed(() => !!records.value?.canManage);

// Members for the form pickers (admins only — they have Directus read access).
// The same read carries phone and email, so the residents' Call · Text · Email
// cost no read of their own.
const { list: listMembers } = useDirectusItems("hoa_members");
const { data: members } = await useAsyncData(
  () => `unit-members-${selectedOrgId.value}`,
  async () => {
    if (!selectedOrgId.value) return [] as UnitRecordMember[];
    const rows = await listMembers({
      fields: ["id", "first_name", "last_name", "member_type", "email", "phone"],
      filter: { organization: { _eq: selectedOrgId.value }, status: { _eq: "active" } },
      sort: ["first_name", "last_name"],
      limit: -1,
    });
    return (rows || []) as UnitRecordMember[];
  },
  { watch: [selectedOrgId], server: false, default: () => [] as UnitRecordMember[] }
);
// The pickers' rows carry `phone` too; UnitRecordMember has no field for it.
const contactById = computed(
  () => new Map(((members.value || []) as Array<UnitRecordMember & { phone?: string | null }>).map((m) => [m.id, m])),
);

const occupants = computed(() => split(records.value?.occupants));
const pets = computed(() => split(records.value?.pets));
const vehicles = computed(() => split(records.value?.vehicles));
const leases = computed(() => split(records.value?.leases));

// ── Residents ─────────────────────────────────────────────────────────────────
const contactOf = (o: OccupantRecord) => {
  const id = o.member_id?.id;
  const m = id ? contactById.value.get(id) : undefined;
  return { phone: m?.phone ?? null, email: m?.email ?? o.member_id?.email ?? null };
};
const showAllPast = ref(false);
const pastResidents = computed(() => latest(occupants.value.history));

// ── Money on this home and open requests ──────────────────────────────────────
// The money section reads its own route (money:read; spec-payments-desk §17.4).
// The unit's open requests are one read, hoa_requests by unit, after the records.
const { can, load: loadCapabilities } = useCapabilities();
const canMoney = computed(() => can("money:read"));
const canEnterMoney = computed(() => can("money:enter"));
const { list: listRequests } = useDirectusItems("hoa_requests");
const { data: extras } = await useAsyncData(
  () => `unit-extras-${unitId.value}`,
  async () => {
    if (!records.value || !selectedOrgId.value) return null;
    await loadCapabilities().catch(() => {});
    const requests = await listRequests({
      fields: ["id", "title", "type", "status", "metadata", "date_created", "due_date"],
      filter: {
        organization: { _eq: selectedOrgId.value },
        unit: { _eq: unitId.value },
        status: { _nin: ["resolved", "closed"] },
      },
      sort: ["date_created"],
      limit: 100,
    } as any).catch(() => []);
    return { requests: orderQueue((requests || []) as any[]) };
  },
  { watch: [() => !!records.value], server: false, default: () => null }
);

// ── A sale (admins) ───────────────────────────────────────────────────────────
const isOwner = (o: OccupantRecord) => (o.member_type ?? "owner") === "owner";
const endingOwner = ref<{ assignmentId: string; memberId: string; name: string } | null>(null);
const endOpen = ref(false);
const startEnd = (o: OccupantRecord) => {
  if (!o.member_id?.id) return;
  endingOwner.value = { assignmentId: o.id, memberId: o.member_id.id, name: memberName(o.member_id) };
  endOpen.value = true;
};

// ── Owned Since (admins, the Treasurer and the Secretary) ──────────────────────────────────
const canSetStart = computed(() => canManage.value || can("money:bill") || can("records:keep"));
const sinceOwner = ref<{ assignmentId: string; name: string; startDate: string | null; endDate: string | null } | null>(null);
const sinceOpen = ref(false);
const startSince = (o: OccupantRecord) => {
  sinceOwner.value = { assignmentId: o.id, name: memberName(o.member_id), startDate: o.start_date ?? null, endDate: o.end_date ?? null };
  sinceOpen.value = true;
};
// Share with Owners links a home here with ?owner=<link>: show that row and its sheet, once.
let shownOwner = "";
watch(
  records,
  async (r) => {
    const id = String(route.query.owner ?? "");
    const row = id ? r?.occupants.find((o) => String(o.id) === id) : undefined;
    if (!row || !isOwner(row) || shownOwner === id) return;
    shownOwner = id;
    if (occupants.value.history.some((o) => o.id === row.id)) showAllPast.value = true;
    await loadCapabilities().catch(() => {});
    await nextTick();
    document.querySelector(`[data-owner-row="${CSS.escape(id)}"]`)?.scrollIntoView({ block: "center" });
    if (canSetStart.value) startSince(row);
  },
  { immediate: true },
);

const moneyVersion = ref(0);
const afterEnd = async () => {
  moneyVersion.value += 1;
  await refresh();
};
const showAllRequests = ref(false);
const openRequests = computed(() => extras.value?.requests ?? []);
const shownRequests = computed(() => (showAllRequests.value ? openRequests.value : openRequests.value.slice(0, 3)));
const requestWord = (r: any) =>
  r.metadata?.workflow_state ? getStateMeta(r.type, r.metadata.workflow_state).label : String(r.status ?? "open").replace(/_/g, " ");
const requestMeta = (r: any) => [requestWord(r), queueAge(r)].filter(Boolean).join(" · ");
const requestTo = (r: any) => (records.value?.access === "admin" ? buildOrgPath(`/admin/requests/${r.id}`) : undefined);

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

const recordSaving = useSaving();
const onSubmit = async (payload: Record<string, any>) => {
  await recordSaving.run(async () => {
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
      toast.error(failureReason(e, "Failed to save record"));
    }
  });
};

/** Ending a record, releasing a space: one write per row. */
const rowSaving = useSaving({ rows: true });

const onEnd = async (kind: FormKind, item: any) => {
  const label = kind === "lease" ? "Mark this lease ended?" : `Move out / end this ${kind}?`;
  if (!(await confirm({ title: label, body: "It will be archived (kept in history), not deleted.", confirmLabel: "End", destructive: true }))) return;
  await rowSaving.run(`${kind}:${item.id}`, async () => {
    try {
      await endRecord(kind, item.id);
      toast.success("Record ended and archived");
      await refresh();
    } catch (e: any) {
      toast.error(failureReason(e, "Failed to end record"));
    }
  });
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
  await rowSaving.run(`space:${s.id}`, async () => {
    try {
      await spacesApi.release(s.id);
      toast.success(`${s.label} released`);
      await afterSpaceChange();
    } catch (e) {
      toast.error(spaceErrorOf(e, "Couldn't release the space.").message);
    }
  });
}
const sinceDate = (d: string | null) => fmtDate(d);

// ── Record rows' words ────────────────────────────────────────────────────────
const petMeta = (p: any) =>
  [p.type, p.breed, p.weight, memberName(p.member_id), range(p.start_date, p.end_date)].filter(Boolean).join(" · ");
const vehicleMeta = (v: any) =>
  [v.license_plate, vehicleSpotLabel(v), memberName(v.member_id), range(v.start_date, v.end_date)].filter(Boolean).join(" · ");
const leaseTitle = (l: any) =>
  !l.tenant && l.invited_tenant ? `${memberName(l.invited_tenant)} (invited)` : memberName(l.tenant);
const leaseMeta = (l: any) =>
  [
    l.status,
    l.owner ? `owner ${memberName(l.owner)}` : null,
    range(l.start_date, l.end_date),
    l.rent_amount ? `${money(l.rent_amount)}/mo` : null,
  ].filter(Boolean).join(" · ");
const residentMeta = (o: OccupantRecord) =>
  [
    o.member_type === "representative" ? representativeWords(o) : (o.member_type || o.member_id?.member_type || "resident"),
    o.is_primary_unit ? "primary unit" : null,
    o.ownership_percentage ? `pays ${o.ownership_percentage}% of this unit's charges` : null,
    range(o.start_date, o.end_date),
    isOwner(o) && !o.start_date ? "no start date" : null,
  ].filter(Boolean).join(" · ");

/** Ending a record is in its edit sheet: the row opens the sheet, the sheet ends it. */
const endEditing = async () => {
  if (!editing.value) return;
  const item = editing.value;
  showModal.value = false;
  await onEnd(formKind.value, item);
};

// ── The unit itself: Edit and Delete in ⋯ (admins) ───────────────────────────
const unitSheet = ref(false);
// A unit is active or inactive: two choices, so a segmented switch, not a dropdown.
const UNIT_STATUS_ITEMS = [
  { value: "active", label: "Active" },
  { value: "inactive", label: "Inactive" },
];
const unitForm = reactive({ unit_number: "", mailbox: "", status: "active", account_number: "", line1: "", line2: "", city: "", state: "", zip: "" });
const addressKeys = ["line1", "line2", "city", "state", "zip"] as const;
const unitSaving = useSaving();
const openUnitEdit = () => {
  const u = records.value?.unit;
  if (!u) return;
  unitForm.unit_number = String(u.unit_number ?? "");
  unitForm.mailbox = u.mailbox ?? "";
  unitForm.status = u.status ?? "active";
  unitForm.account_number = u.account_number ?? "";
  for (const k of addressKeys) unitForm[k] = u.address?.[k] ?? "";
  unitSheet.value = true;
};
const saveUnit = async () => {
  if (!unitForm.unit_number.trim()) return;
  await unitSaving.run(async () => {
    try {
      await $fetch("/api/hoa/units/update", {
        method: "POST",
        body: {
          unitId: unitId.value,
          unit_number: unitForm.unit_number.trim(),
          mailbox: unitForm.mailbox,
          status: unitForm.status,
          account_number: unitForm.account_number,
          address: Object.fromEntries(addressKeys.map((k) => [k, unitForm[k]])),
        },
      });
      toast.success("Unit updated");
      unitSheet.value = false;
      await refresh();
    } catch (e: any) {
      toast.error(failureReason(e, "Failed to save unit"));
    }
  });
};
const deleteUnit = async () => {
  if (!(await confirm({ title: "Delete this unit?", body: "This will affect any people assigned to it.", confirmLabel: "Delete", destructive: true }))) return;
  await unitSaving.run("delete", async () => {
    try {
      await $fetch("/api/hoa/units/delete", { method: "POST", body: { unitId: unitId.value } });
      toast.success("Unit deleted");
      await navigateTo(buildOrgPath("/admin/units"));
    } catch (e: any) {
      toast.error(failureReason(e, "Failed to delete unit"));
    }
  });
};
const headerMore = computed<HeaderMoreItem[]>(() =>
  canManage.value
    ? [
        { label: "Edit unit", icon: "lucide:pencil", onSelect: openUnitEdit, testid: "unit-edit" },
        { label: "Delete unit", icon: "lucide:trash-2", onSelect: () => void deleteUnit(), danger: true, testid: "unit-delete" },
      ]
    : [],
);
const headerDescription = computed(() => {
  const u = records.value?.unit;
  if (!u) return undefined;
  return [
    u.address ? addressKeys.map((k) => u.address?.[k]).filter(Boolean).join(", ") : null,
    u.account_number ? `Account ${u.account_number}` : null,
    u.mailbox ? `Mailbox ${u.mailbox}` : null,
    u.status && u.status !== "active" ? "Inactive" : null,
    records.value?.access !== "admin" ? "View only" : null,
  ].filter(Boolean).join(" · ") || undefined;
});
</script>

<template>
  <div class="ui-kit min-h-screen t-bg">
    <PageContainer class="space-y-6">
      <AppPageHeader
        :title="records ? `Unit ${records.unit.unit_number}` : 'Unit'"
        :description="headerDescription"
        :back-to="buildOrgPath('/admin/units')"
        back-label="All units"
        :more="headerMore"
      />

      <div v-if="pending" class="py-20 flex justify-center"><div class="spinner-ios" /></div>

      <div v-else-if="error" class="ios-card p-6 text-center">
        <Icon name="lucide:alert-circle" class="w-6 h-6 mx-auto mb-2 text-red-500" />
        <p class="t-text-secondary">{{ failureReason(error, "You don’t have access to this unit.") }}</p>
      </div>

      <template v-else-if="records">
        <!-- Residents, each with Call · Text · Email -->
        <section class="space-y-2" aria-label="Residents" data-testid="unit-residents">
          <h2 class="type-meta px-4">Residents</h2>
          <AppGroupedList as="ul" :empty="!occupants.current.length" empty-icon="lucide:users" empty-title="No one lives here now">
            <li v-for="o in occupants.current" :key="o.id" :data-owner-row="o.id" data-testid="unit-resident">
              <AppGroupedRow :title="memberName(o.member_id)" :meta="residentMeta(o)">
                <template v-if="(canManage || canSetStart) && isOwner(o) && o.member_id?.id" #trailing>
                  <DropdownMenu>
                    <DropdownMenuTrigger as-child>
                      <AppButton variant="ghost" size="icon-sm" :aria-label="`More actions for ${memberName(o.member_id)}`" data-testid="owner-more">
                        <Icon name="lucide:ellipsis" />
                      </AppButton>
                    </DropdownMenuTrigger>
                    <AppDropdownMenuContent align="end">
                      <DropdownMenuItem v-if="canSetStart" class="cursor-pointer" data-testid="owned-since" @select="startSince(o)">
                        <Icon name="lucide:calendar" class="w-4 h-4 mr-2" /> Owned Since
                      </DropdownMenuItem>
                      <DropdownMenuItem v-if="canManage" class="cursor-pointer" data-testid="end-ownership" @select="startEnd(o)">
                        <Icon name="lucide:log-out" class="w-4 h-4 mr-2" /> End Ownership
                      </DropdownMenuItem>
                    </AppDropdownMenuContent>
                  </DropdownMenu>
                </template>
              </AppGroupedRow>
              <AppContactActions class="unit-resident__contact" :name="memberName(o.member_id)" v-bind="contactOf(o)" />
            </li>
          </AppGroupedList>
          <template v-if="occupants.history.length">
            <h3 class="type-meta px-4 pt-2">Past residents</h3>
            <AppGroupedList as="ul">
              <li v-for="o in showAllPast ? pastResidents.all : pastResidents.rows" :key="o.id" :data-owner-row="o.id">
                <AppGroupedRow :title="memberName(o.member_id)" :meta="residentMeta(o)">
                  <template v-if="canSetStart && isOwner(o) && o.member_id?.id" #trailing>
                    <AppButton variant="ghost" size="sm" :aria-label="`Owned since, ${memberName(o.member_id)}`" data-testid="owned-since-past" @click="startSince(o)">Owned Since</AppButton>
                  </template>
                </AppGroupedRow>
              </li>
            </AppGroupedList>
            <AppButton v-if="pastResidents.more" variant="link" size="sm" class="px-4" @click="showAllPast = !showAllPast">
              {{ showAllPast ? "Show fewer" : `Show all ${occupants.history.length}` }}
            </AppButton>
          </template>
        </section>

        <!-- Money on this home: money:read only -->
        <UnitsHomeMoney v-if="canMoney && selectedOrgId" :org-id="selectedOrgId" :unit-id="unitId" :can-enter="canEnterMoney" :version="moneyVersion" />

        <!-- The home's monthly dues (dues by unit rate): money:read only -->
        <DuesUnitRate v-if="canMoney" :org-id="selectedOrgId" :unit-id="unitId" />

        <!-- Open requests, oldest past their SLA first -->
        <section class="space-y-2" aria-label="Open requests" data-testid="unit-requests">
          <h2 class="type-meta px-4">Open requests</h2>
          <AppGroupedList as="ul" :empty="!openRequests.length" empty-icon="lucide:inbox" empty-title="No open requests">
            <li v-for="r in shownRequests" :key="r.id">
              <AppGroupedRow
                :title="r.title || 'Untitled request'"
                :meta="requestMeta(r)"
                :to="requestTo(r)"
                :status="pastSla(r) ? 'bad' : undefined"
                :status-label="pastSla(r) ? 'Past due' : undefined"
              />
            </li>
          </AppGroupedList>
          <AppButton v-if="openRequests.length > 3" variant="link" size="sm" class="px-4" @click="showAllRequests = !showAllRequests">
            {{ showAllRequests ? "Show fewer" : `Show all ${openRequests.length}` }}
          </AppButton>
        </section>

        <!-- Vehicles -->
        <UnitsUnitRecordList
          title="Vehicles" add-label="Vehicle"
          :current="vehicles.current" :history="vehicles.history" :can-manage="canManage"
          :title-of="vehicleName" :meta-of="vehicleMeta"
          @add="openAdd('vehicle')" @edit="(i) => openEdit('vehicle', i)"
        >
          <template #trailing="{ item }">
            <img v-if="item.image" :data-tone="item.image_tone ?? undefined" :src="getUrl(item.image, { width: 72, height: 72, fit: 'cover' }) || ''" alt="" class="unit-record__thumb" />
          </template>
        </UnitsUnitRecordList>

        <!-- Pets -->
        <UnitsUnitRecordList
          title="Pets" add-label="Pet"
          :current="pets.current" :history="pets.history" :can-manage="canManage"
          :title-of="(p) => p.name || 'Pet'" :meta-of="petMeta"
          @add="openAdd('pet')" @edit="(i) => openEdit('pet', i)"
        >
          <template #trailing="{ item }">
            <img v-if="item.image" :data-tone="item.image_tone ?? undefined" :src="getUrl(item.image, { width: 72, height: 72, fit: 'cover' }) || ''" alt="" class="unit-record__thumb" />
          </template>
        </UnitsUnitRecordList>

        <!-- Leases -->
        <UnitsUnitRecordList
          title="Leases" add-label="Lease"
          :current="leases.current" :history="leases.history" :can-manage="canManage"
          :title-of="leaseTitle" :meta-of="leaseMeta"
          @add="openAdd('lease')" @edit="(i) => openEdit('lease', i)"
        >
          <template #trailing="{ item }">
            <a v-if="item.document" :href="getAuthUrl(item.document) || ''" target="_blank" class="text-xs t-text-accent hover:underline shrink-0 inline-flex items-center gap-1" @click.stop>
              <Icon name="lucide:paperclip" class="w-3.5 h-3.5" /> Doc
            </a>
          </template>
        </UnitsUnitRecordList>

        <!-- Spaces: for whoever runs spaces -->
        <section v-if="unitSpaces" class="space-y-2" aria-label="Spaces" data-testid="unit-spaces">
          <h2 class="type-meta px-4">Spaces</h2>
          <AppGroupedList as="ul">
            <li v-for="s in unitSpaces" :key="s.id">
              <AppGroupedRow
                :title="`${s.label} · ${s.type.label}`"
                :meta="[s.starts_on ? `Since ${sinceDate(s.starts_on)}` : null, s.map?.title, `${s.vehicle_count ?? 0} ${s.vehicle_count === 1 ? 'vehicle' : 'vehicles'}`].filter(Boolean).join(' · ')"
              >
                <template #trailing>
                  <AppButton size="sm" variant="ghost" :saving="rowSaving.is(`space:${s.id}`)" saving-label="Releasing…" @click="releaseSpace(s)">Release</AppButton>
                </template>
              </AppGroupedRow>
            </li>
            <li v-if="!unitSpaces.length">
              <AppGroupedRow title="No space is assigned to this unit" />
            </li>
            <li v-if="records.unit.status === 'active'">
              <AppGroupedRow title="Assign a space" icon="lucide:plus" accent button @click="assignSpaceOpen = true" />
            </li>
          </AppGroupedList>
        </section>

        <!-- Names on payments: admins and the board; absent for anyone else -->
        <BankPaymentNames v-if="selectedOrgId" :org-id="selectedOrgId" :unit-id="unitId" />
      </template>

      <!-- Add/Edit sheet: one per record; ending the record is here too -->
      <AppBottomSheet v-model:open="showModal" :title="modalTitle">
        <div :ref="recordSaving.root">
          <UnitsPetForm v-if="formKind === 'pet'" :members="members" :record="editing" :saving="recordSaving.is()" @submit="onSubmit" @cancel="showModal = false" />
          <UnitsVehicleForm v-else-if="formKind === 'vehicle'" :members="members" :record="editing" :unit-id="unitId" :saving="recordSaving.is()" @submit="onSubmit" @cancel="showModal = false" />
          <UnitsLeaseForm v-else :members="members" :record="editing" :upload="uploadLeaseDocument" :saving="recordSaving.is()" @submit="onSubmit" @cancel="showModal = false" />
          <div v-if="editing" class="pt-3 mt-3 border-t t-border">
            <AppButton type="button" variant="ghost" class="text-destructive" data-testid="unit-record-end" @click="endEditing">
              <Icon name="lucide:log-out" class="size-4 mr-1.5" />
              {{ formKind === "lease" ? "Mark this lease ended" : `End this ${formKind}` }}
            </AppButton>
          </div>
        </div>
      </AppBottomSheet>

      <!-- The unit's own fields -->
      <AppBottomSheet v-model:open="unitSheet" title="Edit unit" size="sm">
        <form id="unit-record-form" :ref="unitSaving.root" class="grid gap-4 py-2" @submit.prevent="saveUnit">
          <div class="grid gap-2">
            <Label for="unit-record-number">Unit number</Label>
            <AppInput id="unit-record-number" v-model="unitForm.unit_number" />
          </div>
          <div class="grid gap-2">
            <Label for="unit-record-mailbox">Mailbox</Label>
            <AppInput id="unit-record-mailbox" v-model="unitForm.mailbox" placeholder="e.g. 12" />
          </div>
          <fieldset class="grid gap-2">
            <legend class="type-meta mb-2">Street address (leave blank to use the community's)</legend>
            <AppInput v-model="unitForm.line1" aria-label="Street address" placeholder="Street address" />
            <AppInput v-model="unitForm.line2" aria-label="Address line 2" placeholder="Line 2" />
            <div class="grid grid-cols-[1fr_5rem_6rem] gap-2">
              <AppInput v-model="unitForm.city" aria-label="City" placeholder="City" />
              <AppInput v-model="unitForm.state" aria-label="State" placeholder="State" />
              <AppInput v-model="unitForm.zip" aria-label="ZIP" placeholder="ZIP" inputmode="numeric" />
            </div>
          </fieldset>
          <div class="grid gap-2">
            <Label for="unit-record-account">Account number</Label>
            <AppInput id="unit-record-account" v-model="unitForm.account_number" maxlength="60" />
          </div>
          <div class="grid gap-2">
            <Label as="p">Status</Label>
            <AppSegmentedControl
              v-model="unitForm.status"
              :items="UNIT_STATUS_ITEMS"
              fill
              size="sm"
              label="Status"
              data-testid="unit-record-status"
            />
          </div>
        </form>
        <template #footer>
          <AppButton type="button" variant="outline" @click="unitSheet = false">Cancel</AppButton>
          <AppButton type="submit" form="unit-record-form" :saving="unitSaving.is()" :disabled="!unitForm.unit_number.trim()">Save</AppButton>
        </template>
      </AppBottomSheet>

      <UnitsEndOwnershipSheet
        v-if="records && selectedOrgId"
        v-model:open="endOpen"
        :org-id="selectedOrgId"
        :unit-id="unitId"
        :unit-label="`Unit ${records.unit.unit_number}`"
        :owner="endingOwner"
        @done="afterEnd"
      />

      <UnitsOwnedSinceSheet
        v-if="records && selectedOrgId"
        v-model:open="sinceOpen"
        :org-id="selectedOrgId"
        :unit-label="`Unit ${records.unit.unit_number}`"
        :owner="sinceOwner"
        @done="afterEnd"
      />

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

<style scoped>
.unit-resident__contact {
  padding: 0 calc(var(--card-inset, 0.75rem) + 0.375rem) 0.75rem;
}
.unit-record__thumb {
  width: 2rem;
  height: 2rem;
  border-radius: 0.5rem;
  object-fit: cover;
  flex-shrink: 0;
}
</style>
