<!--
  BudgetAdoptSheet — mark a draft budget as the one the board adopted
  (docs/plan-finance-dashboard.md §5a): the day it voted and, where Financial
  reports are on, the PDF it voted on, which is posted there as the year's
  Budget. Multipart POST /api/org/money/budgets/[id]/adopt.
-->
<script setup lang="ts">
import { toast } from "vue-sonner";
import { failureReason } from "#core/shared/failure-reason";

const props = defineProps<{ orgId: string; budgetId: string; dateUpdated?: string | null; today: string; reportsOn: boolean; /** Its year is over: the day is asked, not guessed. */ past?: boolean }>();
const open = defineModel<boolean>("open", { default: false });
const emit = defineEmits<{ adopted: [] }>();
const { others: editors } = useEditingPresence("budgets", () => props.budgetId, open, () => props.orgId);
// The save-time check: adopting figures someone changed since the sheet opened asks
// first (docs/spec-presence.md §3). "Review theirs" closes the sheet and rereads.
const guard = useSaveGuard({
  reload: () => {
    open.value = false;
    emit("adopted");
  },
});
watch(() => props.dateUpdated, (d) => (guard.stamp.value = d ?? null), { immediate: true });

const MAX_BYTES = 4 * 1024 * 1024;
const adoptedOn = ref(props.past ? "" : props.today);
const file = ref<File | null>(null);
const picker = ref<HTMLInputElement | null>(null);
const saving = useSaving();
const error = ref("");

watch(open, (isOpen) => {
  if (!isOpen) return;
  adoptedOn.value = props.past ? "" : props.today;
  file.value = null;
  error.value = "";
});

function onPicked(e: Event) {
  const input = e.target as HTMLInputElement;
  const f = input.files?.[0] ?? null;
  input.value = "";
  error.value = "";
  if (!f) return;
  if (f.size > MAX_BYTES) {
    error.value = "That PDF is over 4 MB. Save a smaller copy and try again.";
    return;
  }
  file.value = f;
}

async function adopt() {
  if (!adoptedOn.value) return;
  error.value = "";
  const bodyFor = (expect?: { date_updated: string | null }) => {
    const body = new FormData();
    body.append("orgId", props.orgId);
    body.append("adopted_on", adoptedOn.value);
    if (expect) body.append("expect_date_updated", expect.date_updated ?? "");
    if (file.value) body.append("file", file.value, file.value.name);
    return body;
  };
  await saving.run(async () => {
    try {
      const done = await guard.save(async (expect) => {
        await $fetch(`/api/org/money/budgets/${props.budgetId}/adopt`, { method: "POST", body: bodyFor(expect) });
        return {};
      });
      if (!done) return;
      toast.success("Budget adopted");
      open.value = false;
      emit("adopted");
    } catch (e) {
      error.value = failureReason(e, "The budget wasn't adopted. Try again.");
    }
  });
}
</script>

<template>
  <AppBottomSheet v-model:open="open" title="Adopt budget" size="sm">
    <form :ref="saving.root" class="space-y-4" novalidate data-testid="budget-adopt-sheet" @submit.prevent="adopt">
      <p class="text-sm t-text-muted">After this, a change needs a reason, and the Community Ledger records it with the old figures.</p>
      <div class="space-y-1.5">
        <Label for="budget-adopted-on">The board adopted it on</Label>
        <DateInput id="budget-adopted-on" v-model="adoptedOn" :max="today" />
      </div>
      <div v-if="reportsOn" class="space-y-1.5">
        <Label>Budget PDF (optional)</Label>
        <input ref="picker" type="file" accept="application/pdf" class="hidden" data-testid="budget-file" @change="onPicked" />
        <div class="flex items-center gap-3">
          <AppButton type="button" variant="outline" @click="picker?.click()">
            <Icon name="lucide:paperclip" class="w-4 h-4 mr-1.5" />
            {{ file ? "Choose another" : "Choose PDF" }}
          </AppButton>
          <span v-if="file" class="text-sm t-text-muted truncate">{{ file.name }}</span>
        </div>
        <p class="type-meta t-text-muted">Posted under Financial reports with the year's budget.</p>
      </div>
      <p v-if="error" role="alert" class="text-sm text-destructive">{{ error }}</p>
      <div class="flex items-center justify-end gap-2">
        <AppEditingPresence :others="editors" class="mr-auto" />
        <AppButton type="button" variant="outline" @click="open = false">Cancel</AppButton>
        <AppButton type="submit" :saving="saving.is()" :disabled="!adoptedOn" data-testid="budget-adopt-confirm">Adopt</AppButton>
      </div>
    </form>
  </AppBottomSheet>
</template>
