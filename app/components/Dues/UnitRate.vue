<!--
  DuesUnitRate — "Monthly dues $400.00" on a unit's record
  (docs/spec-payments-desk.md §4.4): a read-only grouped row, with Edit (a
  one-field sheet) for an admin or the Treasurer. Dues by each home's own amount
  bill from it. Nothing shows while the read fails or payments are off.
-->
<script setup lang="ts">
import { toast } from "vue-sonner";
import { centsOf, dollarsOf } from "#core/shared/billing/dues-form";
import { usd } from "#core/shared/money/opening";
import { failureReason } from "#core/shared/failure-reason";

const props = defineProps<{ orgId: string | null; unitId: string }>();

const data = ref<{ dues_rate: number | null; canEdit: boolean } | null>(null);
const open = ref(false);
// A home's rate has no `date_updated` of its own: presence only, no save check (plan §3.3).
const { others: editors } = useEditingPresence("hoa_units", () => props.unitId, open, () => props.orgId);
const value = ref<string | number>("");
const saving = useSaving();

async function load() {
  if (!props.orgId) return;
  const next = await $fetch<{ dues_rate: number | null; canEdit: boolean }>("/api/org/money/unit-rates", {
    query: { orgId: props.orgId, unitId: props.unitId },
  }).catch(() => null);
  // A reread that fails after a save keeps what is shown.
  if (next) data.value = next;
}
onMounted(load);
watch(() => [props.orgId, props.unitId], () => {
  data.value = null;
  void load();
});

function edit() {
  value.value = data.value?.dues_rate == null ? "" : dollarsOf(Math.round(data.value.dues_rate * 100));
  open.value = true;
}

// Empty clears the amount; anything else must be money.
const valid = computed(() => !String(value.value ?? "").trim() || centsOf(value.value) != null);

async function save() {
  if (!valid.value) return;
  const cents = centsOf(value.value);
  const rate = cents == null ? null : cents / 100;
  await saving.run(async () => {
    try {
      await $fetch("/api/org/money/unit-rates", {
        method: "PATCH",
        body: { orgId: props.orgId, rates: [{ unitId: props.unitId, dues_rate: rate }] },
      });
      if (data.value) data.value = { ...data.value, dues_rate: rate };
      open.value = false;
      await load();
    } catch (e: any) {
      toast.error(failureReason(e, "Failed to save the dues"));
    }
  });
}
</script>

<template>
  <section v-if="data" class="space-y-2" aria-label="Dues" data-testid="unit-dues">
    <div class="flex items-center justify-between px-4">
      <h2 class="type-meta">Dues</h2>
      <AppButton v-if="data.canEdit" variant="link" size="sm" data-testid="unit-dues-edit" @click="edit">Edit</AppButton>
    </div>
    <AppGroupedList as="dl">
      <AppGroupedField label="Monthly dues" :value="data.dues_rate == null ? 'Not set' : usd(Math.round(data.dues_rate * 100))" strong />
    </AppGroupedList>
    <AppBottomSheet v-model:open="open" title="Monthly dues" size="sm">
      <form :ref="saving.root" class="space-y-4" novalidate @submit.prevent="save">
        <label class="block space-y-1.5 text-sm">
          <span>Each month, for this home</span>
          <AppInput v-model="value" type="number" inputmode="decimal" min="0" step="0.01" placeholder="0.00" />
        </label>
        <p class="text-sm t-text-muted">Dues set by each home's own amount bill this. New amounts start with the next bills not yet posted.</p>
        <div class="flex justify-end gap-2">
          <AppEditingPresence :others="editors" class="mr-auto" />
          <AppButton type="button" variant="outline" @click="open = false">Cancel</AppButton>
          <AppButton type="submit" :saving="saving.is()" :disabled="!valid">Save</AppButton>
        </div>
      </form>
    </AppBottomSheet>
  </section>
</template>
