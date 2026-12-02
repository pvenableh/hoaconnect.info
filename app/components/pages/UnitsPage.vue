<script setup lang="ts">
import { toast } from "vue-sonner";
import { navEntry } from "#core/shared/nav/registry";
import { Alert, AlertTitle, AlertDescription } from "@/components/ui/alert";
import { DropdownMenuItem } from "@/components/ui/dropdown-menu";
import {
  formatBalance,
  unitsSummary,
  unitTiles,
  type TileCharge,
  type TileLink,
} from "#core/shared/units/unit-tiles";

const { confirm } = useConfirm();

// Use useDirectusItems for list (read) operations only
const { list: listUnits } = useDirectusItems("hoa_units");
const { list: listLinks } = useDirectusItems("hoa_member_units");
// The eyebrow is the hub this page lives in, from the registry.
const hubLabel = navEntry(navEntry("units")?.section ?? "")?.label;

const { list: listCharges } = useDirectusItems("payment_requests");

// Secured API functions for write operations (admin-only)
const createUnit = async (data: { unit_number: string; status: string; organization: string }) => {
  return await $fetch("/api/hoa/units/create", {
    method: "POST",
    body: {
      organizationId: data.organization,
      unit_number: data.unit_number,
      status: data.status,
    },
  });
};

const updateUnit = async (unitId: string, data: { unit_number?: string; status?: string }) => {
  return await $fetch("/api/hoa/units/update", {
    method: "POST",
    body: {
      unitId,
      ...data,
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
        fields: ["id", "unit_number", "status"],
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
          fields: ["member", "unit", "amount_remaining"],
          filter: {
            organization: { _eq: orgId.value },
            status: { _in: ["active", "partially_paid", "overdue"] },
          },
          limit: -1,
        } as any).catch(() => []),
      ]);
      occupancy.value = (links || []) as unknown as TileLink[];
      openCharges.value = (charges || []) as unknown as TileCharge[];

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
const form = reactive({
  unit_number: "",
  status: "active",
});

const resetForm = () => {
  form.unit_number = "";
  form.status = "active";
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
  showBulk.value = true;
  const { bulk: _consumed, ...rest } = unitRoute.query;
  await unitRouter.replace({ query: rest });
};
onMounted(openBulkFromQuery);
watch(() => unitRoute.query.bulk, openBulkFromQuery);
const existingNumbers = computed(() => (units.value || []).map((u: any) => String(u.unit_number ?? "")));
const handleBulkCreated = async () => {
  await refresh();
};

const tiles = computed(() =>
  unitTiles((units.value || []) as any[], occupancy.value, new Date().toISOString().slice(0, 10), openCharges.value),
);
const summary = computed(() => {
  const t = unitsSummary(tiles.value);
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
const unitById = (id: string) => (units.value || []).find((u: any) => u.id === id);

const handleEdit = (unit: any) => {
  form.unit_number = unit.unit_number;
  form.status = unit.status;
  editingId.value = unit.id;
  showModal.value = true;
};

const handleSubmit = async () => {
  if (!form.unit_number) {
    toast.error("Unit number is required");
    return;
  }

  if (!orgId.value) {
    toast.error("No organization selected");
    return;
  }

  try {
    if (editingId.value) {
      await updateUnit(editingId.value, {
        unit_number: form.unit_number,
        status: form.status,
      });
      toast.success("Unit updated");
    } else {
      await createUnit({
        unit_number: form.unit_number,
        status: form.status,
        organization: orgId.value,
      });
      toast.success("Unit added");
    }

    await refresh();
    showModal.value = false;
    resetForm();
  } catch (error: any) {
    toast.error(error?.data?.message || "Failed to save unit");
  }
};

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

  try {
    await removeUnit(id);
    await refresh();
    toast.success("Unit deleted");
  } catch (error: any) {
    toast.error(error?.data?.message || "Failed to delete unit");
  }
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
                {{ unitsError.message || "Failed to load units" }}
              </AlertDescription>
            </Alert>
          </div>

          <AppPageHeader
            :eyebrow="hubLabel"
            title="Units"
            :description="`${units?.length ?? 0} unit${units?.length === 1 ? '' : 's'} in this community`"
          >
            <template #actions>
              <AppButton variant="outline" data-testid="units-add-several" @click="showBulk = true">
                <Icon name="lucide:rows-3" />
                Add several
              </AppButton>
              <AppButton @click="handleAdd">
                <Icon name="lucide:plus" />
                Add Unit
              </AppButton>
            </template>
          </AppPageHeader>

          <AppSummaryStrip v-if="tiles.length" :items="summary" />

          <!-- Units: Record tiles. The whole tile opens the unit; Edit and Delete
               are in its menu (plan §3.5). -->
          <div v-if="tiles.length" class="grid grid-cols-2 md:grid-cols-4 gap-4">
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

          <div v-else class="ios-card">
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
                <AppButton @click="showBulk = true">
                  <Icon name="lucide:rows-3" />
                  Add several
                </AppButton>
                <AppButton variant="outline" @click="handleAdd">
                  <Icon name="lucide:plus" />
                  Add Unit
                </AppButton>
              </template>
            </AppEmptyState>
          </div>

          <UnitsBulkAddSheet
            v-if="orgId"
            v-model:open="showBulk"
            :organization-id="orgId"
            :existing="existingNumbers"
            @created="handleBulkCreated"
          />

          <!-- Add/Edit Modal -->
          <AppBottomSheet
            v-model:open="showModal"
            :title="`${editingId ? 'Edit' : 'Add'} Unit`"
            size="sm"
          >
            <form id="unit-form" class="grid gap-4 py-4" @submit.prevent="handleSubmit">
              <div class="grid gap-2">
                <Label for="unit-number">Unit Number *</Label>
                <AppInput id="unit-number" v-model="form.unit_number" placeholder="101" />
              </div>

              <div class="grid gap-2">
                <Label for="unit-status">Status</Label>
                <select
                  id="unit-status"
                  v-model="form.status"
                  class="w-full p-2 border rounded"
                >
                  <option value="active">Active</option>
                  <option value="inactive">Inactive</option>
                </select>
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
              <AppButton type="submit" form="unit-form">Save</AppButton>
            </template>
          </AppBottomSheet>
        </template>
      </PageContainer>
  </div>
</template>
