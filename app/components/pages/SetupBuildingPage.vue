<!--
  Setup › Building: the community's units, entered once.

  Three ways in, best first: the homes-and-owners import (units, owners with
  the date each one bought, mailing addresses and opening balances, from the
  spreadsheet a previous manager hands over), a floor pattern, or a pasted list.
  Then the units as entered: number, status, mailbox. No balances, voting
  weights or occupancy: those are running the community, on Homes › Units.
-->
<script setup lang="ts">
const { selectedOrgId } = await useSelectedOrg();
const { buildOrgPath } = useOrgNavigation();
const phone = usePhoneLayout();
const { list: listUnits } = useDirectusItems("hoa_units");

const frame = ref<{ refresh: () => Promise<void> } | null>(null);
const history = ref<{ refresh: () => Promise<void>; count: number } | null>(null);

const { data: units, refresh } = await useAsyncData(
  () => `setup-building-units-${selectedOrgId.value}`,
  async () => {
    if (!selectedOrgId.value) return [];
    return ((await listUnits({
      fields: ["id", "unit_number", "status", "mailbox", "voting_weight"],
      filter: { organization: { _eq: selectedOrgId.value } },
      sort: ["unit_number"],
      limit: -1,
    })) as any[]) ?? [];
  },
  { watch: [selectedOrgId], server: false },
);

const showImport = ref(false);
const showBulk = ref(false);
const existingNumbers = computed(() => (units.value || []).map((u: any) => String(u.unit_number ?? "")));

async function changed() {
  await Promise.all([refresh(), frame.value?.refresh(), history.value?.refresh()]);
}

const unitMeta = (u: any) =>
  [u.status === "inactive" ? "Inactive" : null, u.mailbox ? `Mailbox ${u.mailbox}` : null].filter(Boolean).join(" · ") || undefined;
</script>

<template>
  <SetupStepFrame
    ref="frame"
    step="units"
    title="Building"
    description="Enter every unit once. The import brings owners, the date each one bought, and opening balances along with the units."
  >
    <div class="settings-cols settings-cols--fill">
      <section class="space-y-2" aria-labelledby="building-ways">
        <h2 id="building-ways" class="type-meta px-4">Add your units</h2>
        <AppGroupedList as="ul">
          <li>
            <AppGroupedRow
              button
              icon="lucide:upload"
              title="Import homes and owners"
              meta="From a spreadsheet: units, owners and when they bought, mailing addresses, opening balances."
              data-testid="building-import"
              @click="showImport = true"
            />
          </li>
          <li v-if="!phone">
            <AppGroupedRow
              button
              icon="lucide:layout-grid"
              title="Add several from a pattern"
              meta="Floors and units per floor, or a pasted list of unit numbers."
              data-testid="building-bulk"
              @click="showBulk = true"
            />
          </li>
        </AppGroupedList>
        <p class="type-meta px-4">Have a list from your previous manager? Start with the import: owners and their start dates keep your history right.</p>
      </section>

      <section class="space-y-2" aria-labelledby="building-units">
        <h2 id="building-units" class="type-meta px-4">Units entered</h2>
        <AppGroupedList v-if="!units?.length" empty empty-icon="lucide:building" empty-title="No units yet" />
        <AppGroupedList v-else as="ul" aria-labelledby="building-units" data-testid="building-units">
          <li v-for="u in units" :key="u.id">
            <AppGroupedRow :title="`Unit ${u.unit_number}`" :meta="unitMeta(u)" :to="buildOrgPath(`/admin/units/${u.id}`)" />
          </li>
        </AppGroupedList>
      </section>

      <section v-if="selectedOrgId" v-show="history?.count" class="space-y-2" aria-labelledby="building-imports">
        <h2 id="building-imports" class="type-meta px-4">Past imports</h2>
        <div class="ios-card p-4">
          <SetupHomeImportHistory ref="history" :organization-id="selectedOrgId" @changed="changed" />
        </div>
      </section>
    </div>

    <SetupHomeImportSheet v-if="selectedOrgId" v-model:open="showImport" :organization-id="selectedOrgId" @imported="changed" />
    <UnitsBulkAddSheet
      v-if="selectedOrgId && !phone"
      v-model:open="showBulk"
      :organization-id="selectedOrgId"
      :existing="existingNumbers"
      :existing-units="(units || []) as any[]"
      @created="changed"
    />
  </SetupStepFrame>
</template>
