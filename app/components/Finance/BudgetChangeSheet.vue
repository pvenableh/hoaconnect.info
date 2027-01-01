<!--
  BudgetChangeSheet — saving a change to an adopted budget
  (docs/spec-finance-dashboard.md §10): did the budget change, and when, or is
  it a typing mistake? And why. A change keeps the figures before it, so Compare
  Years can show both. The save is the parent's; a refusal is shown here.
-->
<script setup lang="ts">
import { failureReason } from "#core/shared/failure-reason";

export interface BudgetChange {
  reason: string;
  /** Null: a typing mistake, which keeps no earlier figures. */
  changedOn: string | null;
}

const props = defineProps<{
  today: string;
  /** Today falls in this budget's year: the change is most likely today's. */
  current: boolean;
  /** The last change already kept: a new one is that day or later. */
  after?: string | null;
  save: (change: BudgetChange) => Promise<unknown>;
}>();
const open = defineModel<boolean>("open", { default: false });

const KINDS = [{ value: "change", label: "The budget changed" }, { value: "typo", label: "Fixing a mistake" }];
const kind = ref("change");
const changedOn = ref("");
const reason = ref("");
const error = ref("");
const saving = useSaving();

watch(
  open,
  (isOpen) => {
    if (!isOpen) return;
    kind.value = "change";
    changedOn.value = props.current ? props.today : "";
    reason.value = error.value = "";
  },
  { immediate: true },
);
const ready = computed(() => !!reason.value.trim() && (kind.value === "typo" || !!changedOn.value));

const submit = () =>
  saving.run(async () => {
    if (!ready.value) return;
    error.value = "";
    try {
      await props.save({ reason: reason.value.trim(), changedOn: kind.value === "typo" ? null : changedOn.value });
      open.value = false;
    } catch (e) {
      error.value = failureReason(e, "The budget wasn't saved. Try again.");
    }
  });
</script>

<template>
  <AppBottomSheet v-model:open="open" title="Save the change" size="sm">
    <form :ref="saving.root" class="space-y-4" novalidate data-testid="budget-change-sheet" @submit.prevent="submit">
      <AppSegmentedControl v-model="kind" :items="KINDS" size="sm" fill label="What kind of change" />
      <p class="text-sm t-text-muted">
        {{ kind === "typo" ? "The new figures replace the old ones." : "The earlier figures are kept, so Compare Years can show both." }}
        The Community Ledger records it either way.
      </p>
      <div v-if="kind === 'change'" class="space-y-1.5">
        <Label for="budget-changed-on">When did it change?</Label>
        <DateInput id="budget-changed-on" v-model="changedOn" :min="after ?? undefined" :max="today" />
      </div>
      <div class="space-y-1.5">
        <Label for="budget-change-reason">Reason</Label>
        <AppTextarea id="budget-change-reason" v-model="reason" rows="2" maxlength="300" :placeholder="kind === 'typo' ? 'Insurance was typed twice' : 'Insurance came in lower'" data-testid="budget-change-reason" />
      </div>
      <p v-if="error" role="alert" class="text-sm text-destructive">{{ error }}</p>
      <div class="flex justify-end gap-2">
        <AppButton type="button" variant="outline" @click="open = false">Cancel</AppButton>
        <AppButton type="submit" :saving="saving.is()" :disabled="!ready" data-testid="budget-change-save">Save</AppButton>
      </div>
    </form>
  </AppBottomSheet>
</template>
