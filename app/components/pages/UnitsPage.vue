<script setup lang="ts">
import { toast } from "vue-sonner";
import { navEntry } from "#core/shared/nav/registry";
import { Alert, AlertTitle, AlertDescription } from "@/components/ui/alert";
import { DropdownMenuItem } from "@/components/ui/dropdown-menu";
import {
  formatBalance,
  unitsSummary,
  noHomeOwed,
  unitTiles,
  type TileCharge,
  type TileLink,
} from "#core/shared/units/unit-tiles";
import { formatInterest, parseDecimal, votingWeightInput, weightsStatus } from "#core/shared/decisions/weighting";
import type { HeaderMoreItem, SplitItem } from "~/components/App/header-types";
import { unitGroups, unitMatches, unitResidents } from "~/components/units/unit-phone";
import { failureReason } from "#core/shared/failure-reason";

// Below 768 px the page is a lookup (docs/plan-ux-rollout.md W8.4): a sticky
// search and the units grouped by number, each row opening the unit's page. The
// desk keeps the tiles, the summary and the voting weight card as they were.
const phone = usePhoneLayout();

const { confirm } = useConfirm();

// Use useDirectusItems for list (read) operations only
const { list: listUnits } = useDirectusItems("hoa_units");
const { list: listLinks } = useDirectusItems("hoa_member_units");
// The eyebrow is the hub this page lives in, from the registry.
const hubLabel = navEntry(navEntry("units")?.section ?? "")?.label;

const { list: listCharges } = useDirectusItems("payment_requests");

// Secured API functions for write operations (admin-only)
const createUnit = async (data: { unit_number: string; status: string; mailbox: string; organization: string }) => {
  return await $fetch("/api/hoa/units/create", {
    method: "POST",
    body: {
      organizationId: data.organization,
      unit_number: data.unit_number,
      status: data.status,
      mailbox: data.mailbox,
    },
  });
};

const updateUnit = async (
  unitId: string,
  data: { unit_number?: string; status?: string; voting_weight?: string | number | null; mailbox?: string },
  expect?: { date_updated: string | null }
) => {
  return await $fetch<{ unit?: { date_updated?: string | null } }>("/api/hoa/units/update", {
    method: "POST",
    body: {
      unitId,
      ...data,
      ...(expect ? { expect } : {}),
    },
  });
};

const removeUnit = async (unitId: string) => {
  return await $fetch("/api/hoa/units/delete", {
    method: "POST",
    body: { unitId },
  });
};

// Await to ensure org is loaded during SSR
const { selectedOrgId, currentOrg, isLoading } = await useSelectedOrg();
const { buildOrgPath } = useOrgNavigation();

const orgId = computed(() => selectedOrgId.value);
const organization = computed(() => currentOrg.value?.organization || null);

// Fetch units
const occupancy = ref<TileLink[]>([]);
const openCharges = ref<TileCharge[]>([]);
const quickbooksLeads = ref(false);
const {
  data: units,
  refresh,
  error: unitsError,
} = await useAsyncData(
  `units-${orgId.value}`,
  async () => {
    if (!orgId.value) {
      return [];
    }

    try {
      const query = {
        fields: ["id", "unit_number", "status", "voting_weight", "mailbox", "date_updated"],
        filter: {
          organization: { _eq: orgId.value },
          status: { _in: ["active", "inactive"] as ("active" | "inactive")[] },
        },
        sort: ["sort", "unit_number"],
      };

      // Three reads for the whole page, never one per tile: the units, every
      // occupancy link with the member's name, and every open charge.
      const [result, links, charges] = await Promise.all([
        listUnits(query),
        listLinks({
          fields: [
            "unit_id",
            "is_primary_unit",
            "member_type",
            "end_date",
            "member_id.id",
            "member_id.first_name",
            "member_id.last_name",
            "member_id.member_type",
          ],
          filter: { unit_id: { organization: { _eq: orgId.value } } },
          limit: -1,
        } as any).catch(() => []),
        listCharges({
          // The community's QuickBooks flag rides on the charge rows (no extra read): it only
          // matters when there are charges, and it is the hub's rule (app charges out while it leads).
          fields: ["member", "unit", "status", "source", "amount", "amount_paid", "amount_remaining", "organization.quickbooks_leads"],
          filter: {
            organization: { _eq: orgId.value },
            status: { _in: ["active", "partially_paid", "overdue"] },
          },
          limit: -1,
        } as any).catch(() => []),
      ]);
      occupancy.value = (links || []) as unknown as TileLink[];
      openCharges.value = (charges || []) as unknown as TileCharge[];
      quickbooksLeads.value = ((charges || []) as any[]).some((c) => c?.organization?.quickbooks_leads === true);

      return result || [];
    } catch (error) {
      console.error("Error fetching units:", error);
      throw error;
    }
  },
  {
    watch: [orgId],
    server: false,
  }
);

// Add/edit modal
const showModal = ref(false);
const editingId = ref<string | null>(null);
// A unit is active or inactive: two choices, so a segmented switch, not a dropdown.
const UNIT_STATUS_ITEMS = [
  { value: "active", label: "Active" },
  { value: "inactive", label: "Inactive" },
];
const form = reactive({
  unit_number: "",
  status: "active",
  voting_weight: "",
  mailbox: "",
});

const resetForm = () => {
  form.unit_number = "";
  form.status = "active";
  form.voting_weight = "";
  form.mailbox = "";
  editingId.value = null;
};

const handleAdd = () => {
  resetForm();
  showModal.value = true;
};
// "+ New → Add Unit" and Spotlight land here with ?new=unit.
useCreateIntent("unit", handleAdd);

// Add several at once (Session 4). The setup checklist's Units step lands here
// with ?bulk=1; the param is consumed so Back or a refresh opens the page only.
const showBulk = ref(false);
const unitRoute = useRoute();
const unitRouter = useRouter();
const openBulkFromQuery = async () => {
  if (unitRoute.query.bulk !== "1") return;
  // Bulk add is a computer's job (plan 2.8): on a phone the link only lands on the list.
  if (!phone.value) showBulk.value = true;
  const { bulk: _consumed, ...rest } = unitRoute.query;
  await unitRouter.replace({ query: rest });
};
onMounted(openBulkFromQuery);
watch(() => unitRoute.query.bulk, openBulkFromQuery);

// Import from a file (package 5.1). The setup checklist's Units step lands here
// with ?import=1.
const showImport = ref(false);
const showImports = ref(false);
const history = ref<{ refresh: () => Promise<void>; count: number } | null>(null);
const openImportFromQuery = async () => {
  if (unitRoute.query.import !== "1") return;
  showImport.value = true;
  const { import: _consumed, ...rest } = unitRoute.query;
  await unitRouter.replace({ query: rest });
};
onMounted(openImportFromQuery);
watch(() => unitRoute.query.import, openImportFromQuery);
const handleImported = async () => {
  await Promise.all([refresh(), history.value?.refresh()]);
};
const existingNumbers = computed(() => (units.value || []).map((u: any) => String(u.unit_number ?? "")));
const handleBulkCreated = async () => {
  await refresh();
};

const tiles = computed(() =>
  unitTiles((units.value || []) as any[], occupancy.value, new Date().toISOString().slice(0, 10), openCharges.value, { leads: quickbooksLeads.value }),
);
const noHome = computed(() => noHomeOwed((units.value || []) as any[], occupancy.value, new Date().toISOString().slice(0, 10), openCharges.value, { leads: quickbooksLeads.value }));
const summary = computed(() => {
  const t = unitsSummary(tiles.value, noHome.value);
  return [
    { label: "Units", value: t.units },
    { label: "Occupied", value: t.occupied },
    { label: "Vacant", value: t.vacant },
    ...(t.owing
      ? [
          { label: "Owing", value: t.owing, tone: "bad" as const },
          { label: "Owed", value: formatBalance(t.owed), tone: "bad" as const },
        ]
      : []),
  ];
});
// ---- The phone list: the same three reads, joined (no read of its own) ----
const query = ref("");
const phoneRows = computed(() => {
  const residents = unitResidents(occupancy.value, new Date().toISOString().slice(0, 10));
  const mailbox = new Map(((units.value || []) as any[]).map((u) => [u.id, u.mailbox ?? null]));
  return tiles.value.map((t) => ({ ...t, mailbox: mailbox.get(t.id) as string | null, residents: residents.get(t.id) ?? [] }));
});
const phoneGroups = computed(() => unitGroups(phoneRows.value.filter((r) => unitMatches(query.value, r)), (r) => r.number));
const phoneFacts = computed(() => {
  const t = unitsSummary(tiles.value);
  return [
    { value: t.units, noun: t.units === 1 ? "unit" : "units" },
    ...(t.vacant ? [{ value: t.vacant, noun: "vacant" }] : []),
    ...(t.owing ? [{ value: t.owing, noun: "owing", tone: "bad" as const }] : []),
  ];
});
/** Bulk add stays at the desk: on a phone, ⋯ copies the link to open on a computer. */
const { copyDeskLink } = useDeskLink();
const copyBulkLink = () =>
  copyDeskLink("Add many units from a computer", "Open it on a computer to add many units.", `${buildOrgPath("/admin/units")}?bulk=1`);
const phonePrimary = computed<SplitItem | undefined>(() =>
  phone.value ? { label: "Add unit", icon: "lucide:plus", onSelect: () => handleAdd(), testid: "units-add-phone" } : undefined,
);
const phoneMore = computed<HeaderMoreItem[] | undefined>(() =>
  phone.value
    ? [
        ...(tiles.value.length ? [{ label: "Set voting weights", icon: "lucide:scale", onSelect: () => openWeights() }] : []),
        { label: "Import Homes and Owners", icon: "lucide:upload", onSelect: () => (showImport.value = true), testid: "units-import-phone" },
        { label: "Past imports", icon: "lucide:history", onSelect: () => (showImports.value = true), testid: "units-imports-phone" },
        { label: "Bulk add from a computer", icon: "lucide:link", onSelect: () => void copyBulkLink(), testid: "units-bulk-link" },
      ]
    : undefined,
);

// ---- Voting weight (docs/spec-decisions.md, "Voting weight") ----
// A unit's share of the community's vote, as the declaration states it. One
// unit, one vote unless EVERY active unit has one. Not an owner's
// "ownership %", which splits one unit's charges among its co-owners.
const weightText = (v: unknown) => {
  const n = parseDecimal(v);
  return n === null ? "" : String(n);
};
const weights = computed(() => weightsStatus((units.value || []) as any[]));
const showWeights = ref(false);
const weightDraft = reactive<Record<string, string>>({});
const savingWeights = useSaving();
const weightRows = computed(() =>
  [...((units.value || []) as any[])].sort((a, b) =>
    String(a.unit_number ?? "").localeCompare(String(b.unit_number ?? ""), undefined, { numeric: true, sensitivity: "base" }),
  ),
);
const openWeights = () => {
  for (const u of (units.value || []) as any[]) weightDraft[u.id] = weightText(u.voting_weight);
  showWeights.value = true;
};
/** The sheet's figures as typed, so the total and the rule move with each keystroke. */
const draftStatus = computed(() =>
  weightsStatus(weightRows.value.map((u) => ({ ...u, voting_weight: weightDraft[u.id]?.trim() ? weightDraft[u.id] : null }))),
);
const draftError = computed(() => {
  for (const u of weightRows.value) {
    const w = votingWeightInput(weightDraft[u.id] ?? "");
    if (w && "error" in w) return `Unit ${u.unit_number}: ${w.error}`;
  }
  return null;
});
const clearWeights = () => {
  for (const u of weightRows.value) weightDraft[u.id] = "";
};
const saveWeights = async () => {
  if (draftError.value) return;
  const changed = weightRows.value.filter((u) => (weightDraft[u.id] ?? "").trim() !== weightText(u.voting_weight));
  if (!changed.length) {
    showWeights.value = false;
    return;
  }
  await savingWeights.run(async () => {
    let saved = 0;
    try {
      // One at a time: Directus serves writes in turn anyway.
      for (const u of changed) {
        const w = votingWeightInput(weightDraft[u.id] ?? "");
        await updateUnit(u.id, { voting_weight: w && "value" in w ? w.value : null });
        saved += 1;
      }
      toast.success(`Voting weight saved on ${saved} unit${saved === 1 ? "" : "s"}`);
      showWeights.value = false;
    } catch (error: any) {
      toast.error(failureReason(error, `Saved ${saved} of ${changed.length}; the rest failed`));
    } finally {
      await refresh();
    }
  });
};

const unitById = (id: string) => (units.value || []).find((u: any) => u.id === id);

const handleEdit = (unit: any) => {
  form.unit_number = unit.unit_number;
  form.status = unit.status;
  form.voting_weight = weightText(unit.voting_weight);
  form.mailbox = unit.mailbox ?? "";
  editingId.value = unit.id;
  guard.stamp.value = unit.date_updated ?? null; // the save-time check, `guard` below
  showModal.value = true;
};

const saving = useSaving();

// Someone else editing this home, and the save-time check (plan §3.1, §3.2).
// Counts only while its edit sheet is open; the weights sheet and the list save
// in bulk and are left off.
const { others: editors } = useEditingPresence("hoa_units", () => (showModal.value ? editingId.value : null), () => showModal.value && !!editingId.value, orgId);
const guard = useSaveGuard({
  reload: async () => {
    await refresh();
    const now: any = unitById(editingId.value ?? "");
    if (now) handleEdit(now);
  },
  mine: () => `${form.unit_number}\n${form.status}\n${form.voting_weight}\n${form.mailbox}`,
});

const handleSubmit = async () => {
  if (!form.unit_number) {
    toast.error("Unit number is required");
    return;
  }

  if (!orgId.value) {
    toast.error("No organization selected");
    return;
  }

  const weight = votingWeightInput(form.voting_weight);
  if (weight && "error" in weight) {
    toast.error(weight.error);
    return;
  }

  await saving.run(async () => {
    try {
      if (editingId.value) {
        const done = await guard.save(async (expect) => {
          const res = await updateUnit(
            editingId.value!,
            {
              unit_number: form.unit_number,
              status: form.status,
              voting_weight: weight && "value" in weight ? weight.value : null,
              mailbox: form.mailbox,
            },
            expect
          );
          return res?.unit ?? {};
        });
        // "Review theirs" reread the home into the form; nothing was saved.
        if (!done) return;
        toast.success("Unit updated");
      } else {
        await createUnit({
          unit_number: form.unit_number,
          status: form.status,
          mailbox: form.mailbox,
          organization: orgId.value,
        });
        toast.success("Unit added");
      }

      await refresh();
      showModal.value = false;
      resetForm();
    } catch (error: any) {
      toast.error(failureReason(error, "Failed to save unit"));
    }
  });
};

const rows = useSaving({ rows: true });
const handleDelete = async (id: string) => {
  if (
    !(await confirm({
      title: "Delete this unit?",
      body: "This will affect any people assigned to it.",
      confirmLabel: "Delete",
      destructive: true,
    }))
  )
    return;

  await rows.run(id, async () => {
    try {
      await removeUnit(id);
      await refresh();
      toast.success("Unit deleted");
    } catch (error: any) {
      toast.error(failureReason(error, "Failed to delete unit"));
    }
  });
};
</script>

<template>
  <div class="min-h-screen t-bg">
    <PageContainer class="space-y-6">
        <!-- Loading State -->
        <div v-if="isLoading" class="flex flex-col items-center py-12 gap-3">
          <span class="spinner-ios" />
          <p class="type-meta">Loading your organization…</p>
        </div>

        <!-- No Organization State -->
        <div v-else-if="!organization" class="text-center py-12">
          <Alert variant="destructive" class="max-w-md mx-auto">
            <Icon name="lucide:alert-circle" class="w-4 h-4" />
            <AlertTitle>No Organization Found</AlertTitle>
            <AlertDescription>
              You are not associated with any HOA organization.
            </AlertDescription>
          </Alert>
        </div>

        <!-- Main Content -->
        <template v-else>
          <!-- Error State -->
          <div v-if="unitsError" class="mb-4">
            <Alert variant="destructive">
              <Icon name="lucide:alert-circle" class="w-4 h-4" />
              <AlertTitle>Error Loading Units</AlertTitle>
              <AlertDescription>
                {{ failureReason(unitsError, "Failed to load units") }}
              </AlertDescription>
            </Alert>
          </div>

          <AppPageHeader
            :eyebrow="hubLabel"
            title="Units"
            :description="phone ? undefined : `${units?.length ?? 0} unit${units?.length === 1 ? '' : 's'} in this community`"
            :facts="phone && tiles.length ? phoneFacts : undefined"
            :primary="phonePrimary"
            :more="phoneMore"
          >
            <!-- Always given, the v-if inside: the outlet reads its slots once (read-once bug). -->
            <template #actions>
              <template v-if="!phone">
                <AppButton variant="outline" data-testid="units-import" @click="showImport = true">
                  <Icon name="lucide:upload" />
                  Import Homes and Owners
                </AppButton>
                <AppButton variant="outline" data-testid="units-add-several" @click="showBulk = true">
                  <Icon name="lucide:rows-3" />
                  Add several
                </AppButton>
                <AppButton @click="handleAdd">
                  <Icon name="lucide:plus" />
                  Add Unit
                </AppButton>
              </template>
            </template>
          </AppPageHeader>

          <!-- Phone: look a unit up. No swipe on a unit (plan 2.3); the row opens its page. -->
          <AppAzList
            v-if="phone && tiles.length"
            v-model:query="query"
            :groups="phoneGroups"
            :row-key="(r) => r.id"
            search-label="Search units and residents"
            empty-title="No unit matches"
          >
            <template #row="{ row }">
              <AppGroupedRow
                :title="row.number"
                :meta="row.residents.length ? row.residents.join(', ') : 'Vacant'"
                :to="buildOrgPath(`/admin/units/${row.id}`)"
                :status="row.status"
                :status-label="row.statusLabel"
                :trailing="row.balance > 0 ? formatBalance(row.balance) : undefined"
                data-testid="units-phone-row"
              />
            </template>
          </AppAzList>

          <AppSummaryStrip v-if="!phone && tiles.length" :items="summary" />

          <!-- Voting weight: the rule in words, and where to set it. -->
          <section v-if="!phone && tiles.length" class="ios-card p-4 sm:p-5" aria-labelledby="units-voting-heading" data-testid="units-voting-weight">
            <div class="flex flex-wrap items-start justify-between gap-3">
              <div class="min-w-0 flex-1">
                <h2 id="units-voting-heading" class="type-card t-text">Voting weight</h2>
                <p class="mt-1 text-sm" :class="weights.tone === 'warn' ? 'text-warning' : 't-text-secondary'">{{ weights.sentence }}</p>
                <p class="mt-1 text-sm t-text-muted">
                  A ballot gives each unit one vote, unless every active unit has a voting weight (its percentage interest, as your declaration states it).
                  Then each unit's vote counts by its weight. Weights are fixed on a ballot when it opens.
                </p>
              </div>
              <AppButton variant="outline" data-testid="units-set-weights" @click="openWeights">
                <Icon name="lucide:scale" />
                Set voting weights
              </AppButton>
            </div>
          </section>

          <!-- Units: Record tiles. The whole tile opens the unit; Edit and Delete
               are in its menu (plan §3.5). -->
          <div v-if="!phone && tiles.length" class="grid grid-cols-2 md:grid-cols-4 gap-4">
            <AppRecordTile
              v-for="tile in tiles"
              :key="tile.id"
              class="stagger-item"
              :to="buildOrgPath(`/admin/units/${tile.id}`)"
              :title="tile.number"
              :subtitle="tile.occupant ?? 'Vacant'"
              :meta="tile.role ?? undefined"
              :status="tile.status"
              :status-label="tile.statusLabel"
              :menu-label="`More actions for unit ${tile.number}`"
              :figure="
                tile.balance > 0
                  ? { label: 'Balance', value: formatBalance(tile.balance), tone: 'bad' }
                  : undefined
              "
            >
              <template #menu>
                <DropdownMenuItem class="cursor-pointer" @select="handleEdit(unitById(tile.id))">
                  Edit
                </DropdownMenuItem>
                <DropdownMenuItem
                  class="cursor-pointer text-destructive"
                  @select="handleDelete(tile.id)"
                >
                  Delete
                </DropdownMenuItem>
              </template>
            </AppRecordTile>
          </div>

          <div v-else-if="!tiles.length" class="ios-card">
            <AppEmptyState
              icon="lucide:door-closed"
              title="Add your community's units"
              description="Add the units in your building so members can be assigned to them."
              :steps="[
                'Add them all from a floor pattern, or one by one',
                'Set each unit\'s status',
                'Link members to their units',
              ]"
              footnote="You can rename or remove units later."
              size="sm"
            >
              <template #actions>
                <AppButton variant="outline" data-testid="units-import-empty" @click="showImport = true">
                  <Icon name="lucide:upload" />
                  Import Homes and Owners
                </AppButton>
                <AppButton v-if="!phone" @click="showBulk = true">
                  <Icon name="lucide:rows-3" />
                  Add several
                </AppButton>
                <AppButton :variant="phone ? 'default' : 'outline'" @click="handleAdd">
                  <Icon name="lucide:plus" />
                  Add Unit
                </AppButton>
                <AppButton v-if="phone" variant="outline" data-testid="units-bulk-link-empty" @click="copyBulkLink">
                  <Icon name="lucide:link" />
                  Add many from a computer
                </AppButton>
              </template>
            </AppEmptyState>
          </div>

          <!-- Past imports: at the foot of the page at the desk, under ⋯ on a phone. -->
          <section v-if="orgId && !phone" v-show="history?.count" class="ios-card p-4 sm:p-5" aria-labelledby="units-imports-heading">
            <h2 id="units-imports-heading" class="type-card t-text">Past imports</h2>
            <SetupHomeImportHistory ref="history" :organization-id="orgId" @changed="refresh()" />
          </section>
          <AppBottomSheet v-if="orgId && phone" v-model:open="showImports" title="Past imports">
            <SetupHomeImportHistory ref="history" :organization-id="orgId" @changed="refresh()" />
          </AppBottomSheet>
          <SetupHomeImportSheet v-if="orgId" v-model:open="showImport" :organization-id="orgId" @imported="handleImported" />

          <!-- An exception (plan 2.8): the desk only; a phone gets the link in ⋯. -->
          <UnitsBulkAddSheet
            v-if="orgId && !phone"
            v-model:open="showBulk"
            :organization-id="orgId"
            :existing="existingNumbers"
            :existing-units="(units || []) as any[]"
            @created="handleBulkCreated"
          />

          <AppBottomSheet
            v-model:open="showWeights"
            title="Voting weights"
            description="Each unit's percentage interest from your declaration. Fill in every active unit to weight ballots, or leave them all empty for one unit, one vote."
            size="md"
          >
            <form id="unit-weights-form" :ref="savingWeights.root" class="space-y-3 py-2" @submit.prevent="saveWeights">
              <p class="text-sm" :class="draftStatus.tone === 'warn' ? 'text-warning' : 't-text-secondary'" role="status" aria-live="polite">
                {{ draftStatus.sentence }}
              </p>
              <div class="flex items-center justify-between gap-3 text-sm">
                <span class="t-text-secondary">Total <span class="font-semibold t-text tabular-nums" data-testid="units-weights-total">{{ formatInterest(draftStatus.total) }}</span></span>
                <AppButton type="button" variant="ghost" size="sm" @click="clearWeights">Clear all</AppButton>
              </div>
              <ul class="divide-y t-border">
                <li v-for="u in weightRows" :key="u.id" class="flex items-center gap-3 py-2">
                  <label :for="`weight-${u.id}`" class="min-w-0 flex-1 text-sm t-text">
                    Unit {{ u.unit_number }}
                    <span v-if="u.status !== 'active'" class="t-text-muted"> · inactive, not on ballots</span>
                  </label>
                  <AppInput :id="`weight-${u.id}`" v-model="weightDraft[u.id]" inputmode="decimal" class="w-28 text-right tabular-nums" placeholder="—" />
                  <span class="text-sm t-text-muted" aria-hidden="true">%</span>
                </li>
              </ul>
              <p v-if="draftError" class="text-sm text-destructive" role="alert">{{ draftError }}</p>
            </form>
            <template #footer>
              <AppButton type="button" variant="outline" @click="showWeights = false">Cancel</AppButton>
              <AppButton type="submit" form="unit-weights-form" :saving="savingWeights.is()" :disabled="!!draftError">
                Save weights
              </AppButton>
            </template>
          </AppBottomSheet>

          <!-- Add/Edit Modal -->
          <AppBottomSheet
            v-model:open="showModal"
            :title="`${editingId ? 'Edit' : 'Add'} Unit`"
            size="sm"
          >
            <form id="unit-form" :ref="saving.root" class="grid gap-4 py-4" @submit.prevent="handleSubmit">
              <div class="grid gap-2">
                <Label for="unit-number">Unit Number *</Label>
                <AppInput id="unit-number" v-model="form.unit_number" placeholder="101" />
              </div>

              <div class="grid gap-2">
                <Label for="unit-mailbox">Mailbox</Label>
                <AppInput id="unit-mailbox" v-model="form.mailbox" placeholder="e.g. 12" />
              </div>

              <div v-if="editingId" class="grid gap-2">
                <Label for="unit-voting-weight">Voting weight (% of the community)</Label>
                <AppInput id="unit-voting-weight" v-model="form.voting_weight" inputmode="decimal" placeholder="e.g. 3.5714" />
                <p class="text-xs t-text-muted">
                  The unit's percentage interest from your declaration. Leave it empty for one unit, one vote. Not an owner's share of the unit's charges.
                </p>
              </div>

              <div class="grid gap-2">
                <Label as="p">Status</Label>
                <AppSegmentedControl
                  v-model="form.status"
                  :items="UNIT_STATUS_ITEMS"
                  fill
                  size="sm"
                  label="Status"
                  data-testid="unit-status"
                />
              </div>
            </form>
            <template #footer>
              <AppButton
                type="button"
                @click="
                  showModal = false;
                  resetForm();
                "
                variant="outline"
              >
                Cancel
              </AppButton>
              <AppEditingPresence :others="editors" class="mr-auto" />
              <AppButton type="submit" form="unit-form" :saving="saving.is()">Save</AppButton>
            </template>
          </AppBottomSheet>
        </template>
      </PageContainer>
  </div>
</template>
