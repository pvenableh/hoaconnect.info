<!--
  LevelPicker — Setup › Features, Money (docs/spec-finance-levels.md §6, Decided 1, 6).

  Three levels from FINANCE_LEVELS in a segmented control; the one picked but
  not yet applied shows what it includes, what the move hides and the
  warnings, so the admin reads them BEFORE applying. Applying goes through
  PATCH /api/org/finance-level (never the SDK); the server refuses Records
  while open charges or active billing schedules remain, and its message is
  shown as it comes. Moving down keeps every record; it only hides surfaces.
  Funds with a balance are read from the books (GET /api/org/funds) so the
  down-move warning can name them.
-->
<script setup lang="ts">
import { toast } from "vue-sonner";
import {
  FINANCE_FEATURE_LABELS,
  FINANCE_LEVELS,
  financeLevelOf,
  levelChange,
  type FinanceFeature,
  type FinanceLevel,
} from "#core/shared/finance/levels";

const props = defineProps<{
  orgId: string;
  modules: unknown;
  /** Unsaved toggles on the form around it: applying a level would discard them. */
  disabled?: boolean;
}>();
const emit = defineEmits<{ changed: [modules: Record<string, unknown>] }>();

const current = computed<FinanceLevel>(() => financeLevelOf(props.modules));
const picked = ref<FinanceLevel>(current.value);
watch(current, (l) => (picked.value = l));

// Receivables and QuickBooks sit in the table for later phases; neither is built, so neither is offered. The bank feed is (docs/spec-bank-accounts.md §6).
const BUILT = (f: FinanceFeature) => !["receivables", "quickbooks"].includes(f);

const items = FINANCE_LEVELS.map((l) => ({ value: l.key, label: l.label }));
const pickedDef = computed(() => FINANCE_LEVELS.find((l) => l.key === picked.value)!);
const pickedFeatures = computed(() => pickedDef.value.features.filter(BUILT));
const dirty = computed(() => picked.value !== current.value);

// What a move down from Track leaves holding money: read only when it is asked about.
const heldFunds = ref<Array<{ name: string; cents: number }>>([]);
watch(
  () => [picked.value, current.value] as const,
  async ([to, from]) => {
    heldFunds.value = [];
    if (to === from || from !== "track") return;
    try {
      const r = await $fetch<{ funds: Array<{ name: string; kind: string; balance: number }> }>("/api/org/funds", { query: { orgId: props.orgId } });
      heldFunds.value = (r.funds ?? [])
        .filter((f) => f.kind !== "operating")
        .map((f) => ({ name: f.name, cents: Math.round((f.balance ?? 0) * 100) }))
        .filter((f) => f.cents !== 0);
    } catch {
      /* the server's own check still runs; the warning just names fewer funds */
    }
  }
);

const change = computed(() =>
  levelChange(current.value, picked.value, { openCharges: 0, activeSchedules: 0, fundsWithBalance: heldFunds.value })
);
const gained = computed(() => {
  const had = new Set(FINANCE_LEVELS.find((l) => l.key === current.value)!.features);
  return pickedFeatures.value.filter((f) => !had.has(f));
});

const saving = ref(false);
const error = ref("");
watch(picked, () => (error.value = ""));

async function apply() {
  if (!dirty.value || saving.value) return;
  saving.value = true;
  error.value = "";
  try {
    const r = await $fetch<{ level: FinanceLevel; changed: boolean }>("/api/org/finance-level", {
      method: "PATCH",
      body: { orgId: props.orgId, level: picked.value },
    });
    const stored = props.modules && typeof props.modules === "object" ? (props.modules as Record<string, unknown>) : {};
    emit("changed", { ...stored, finance_level: r.level });
    toast.success(`Finances set to ${pickedDef.value.label}`);
  } catch (e: any) {
    error.value = e?.data?.message || e?.statusMessage || e?.message || "That didn't save.";
  } finally {
    saving.value = false;
  }
}
</script>

<template>
  <div class="space-y-3" data-testid="finance-level-picker">
    <div class="space-y-1">
      <Label>Finance level</Label>
      <p class="text-sm text-muted-foreground">How much of your money the app handles. Moving between levels never deletes a record.</p>
    </div>
    <AppSegmentedControl v-model="picked" :items="items" label="Finance level" fill />

    <div class="rounded-xl border p-3 space-y-2" data-testid="finance-level-detail">
      <p class="text-sm t-text">{{ pickedDef.blurb }}</p>
      <ul class="flex flex-wrap gap-1.5">
        <li v-for="f in pickedFeatures" :key="f">
          <AppBadge variant="secondary">{{ FINANCE_FEATURE_LABELS[f] }}</AppBadge>
        </li>
      </ul>
      <p v-if="dirty && gained.length" class="text-sm t-text-muted">Adds {{ gained.map((f) => FINANCE_FEATURE_LABELS[f]).join(", ") }}.</p>
      <ul v-if="dirty && change.warnings.length" class="space-y-1" data-testid="finance-level-warnings">
        <li v-for="w in change.warnings" :key="w" class="flex items-start gap-2 text-sm text-warning">
          <Icon name="lucide:triangle-alert" class="w-4 h-4 mt-0.5 shrink-0" aria-hidden="true" />
          <span>{{ w }}</span>
        </li>
      </ul>
    </div>

    <p v-if="error" role="alert" class="text-sm text-destructive" data-testid="finance-level-error">{{ error }}</p>
    <p v-if="disabled && dirty" class="text-xs t-text-muted">Save the module changes below first.</p>

    <div v-if="dirty" class="flex justify-end gap-2">
      <AppButton variant="outline" class="rounded-full" :disabled="saving" @click="picked = current">Cancel</AppButton>
      <AppButton class="rounded-full" :disabled="saving || disabled" data-testid="finance-level-apply" @click="apply">
        <Icon v-if="saving" name="lucide:loader-2" class="w-4 h-4 mr-1.5 animate-spin" />
        Use {{ pickedDef.label }}
      </AppButton>
    </div>
  </div>
</template>
