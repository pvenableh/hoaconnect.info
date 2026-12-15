<!--
  BankRecordExpenseSheet — Record as Expense on a money-out feed row
  (docs/plan-finance-dashboard.md §4a.3, F7). The row's day, amount and
  confirmed vendor are filled in; the one thing asked for is the category
  (a vendor's usual category is filled in, so a known vendor is two taps).
  It saves a paid expense linked to the row, "Paid at the bank", with no
  approval. When a matching paid expense already exists, it is offered first:
  link it instead of making a second.
-->
<script setup lang="ts">
import { toast } from "vue-sonner";
import { failureReason } from "#core/shared/failure-reason";
import { EXPENSE_CATEGORIES } from "#core/shared/finance/categories";
import { errorOf, fdate, money, type BankRow } from "./bank";
import type { PickedVendor } from "~/components/Vendors/Picker.vue";

const props = defineProps<{ open: boolean; orgId: string; row: BankRow | null }>();
const emit = defineEmits<{ "update:open": [value: boolean]; done: [] }>();
const isOpen = computed({ get: () => props.open, set: (v) => emit("update:open", v) });

interface Candidate { id: string; status: string; title: string | null; vendor: string | null; amount: number | null; date: string | null }
const candidates = ref<Candidate[]>([]);
const recordNew = ref(false);
const category = ref("");
const vendorId = ref<string | null>(null);
const vendorName = ref("");
const loading = ref(false);
const saving = useSaving();
const linking = useSaving({ rows: true });

watch(
  () => [props.open, props.row?.id] as const,
  async ([open]) => {
    if (!open || !props.row) return;
    candidates.value = [];
    recordNew.value = false;
    category.value = "";
    vendorId.value = null;
    vendorName.value = "";
    loading.value = true;
    try {
      const r = await $fetch<{ recorded: boolean; candidates: Candidate[]; vendor: (PickedVendor & { default_category: string | null }) | null }>(
        `/api/org/bank/transactions/${encodeURIComponent(props.row.id)}/expense-candidates`,
        { query: { orgId: props.orgId } },
      );
      candidates.value = r.candidates ?? [];
      if (r.vendor) {
        vendorId.value = r.vendor.id;
        vendorName.value = r.vendor.label;
        category.value = r.vendor.default_category ?? "";
      }
    } catch (e) {
      toast.error(errorOf(e));
    } finally {
      loading.value = false;
    }
  },
  { immediate: true },
);

function onVendor(v: PickedVendor | null) {
  vendorName.value = v?.label ?? "";
  if (v?.default_category && !category.value) category.value = v.default_category;
}

const showCandidates = computed(() => candidates.value.length > 0 && !recordNew.value);
const canSave = computed(() => !!category.value && !loading.value);
const amount = computed(() => Math.abs(props.row?.amount ?? 0));

async function link(c: Candidate) {
  const row = props.row;
  if (!row) return;
  let justPaid = false;
  await linking.run(c.id, async () => {
    try {
      // An approved expense the bank has now paid: record it paid on the row's day (the existing route), then link it.
      if (c.status === "approved") {
        await $fetch(`/api/org/expenses/${encodeURIComponent(c.id)}/pay`, {
          method: "POST",
          body: { orgId: props.orgId, paidDate: String(row.date ?? "").slice(0, 10), reference: `Bank: ${row.merchant ?? row.name ?? "feed row"}`.slice(0, 120) },
        });
        // Paid now: if the link fails, pressing again links it and does not ask to pay it twice.
        c.status = "paid";
        justPaid = true;
      }
      await $fetch(`/api/org/bank/transactions/${encodeURIComponent(row.id)}`, { method: "PATCH", body: { orgId: props.orgId, expense: c.id } });
      toast.success(justPaid ? `Marked paid and linked to ${c.title ?? "the expense"}` : `Linked to ${c.title ?? "the expense"}`);
      emit("done");
      isOpen.value = false;
    } catch (e) {
      toast.error(failureReason(e, "Couldn't link that expense. Try again."));
    }
  });
}

async function save() {
  const row = props.row;
  if (!row || !canSave.value) return;
  await saving.run(async () => {
    try {
      const r = await $fetch<{ created?: boolean }>(`/api/org/bank/transactions/${encodeURIComponent(row.id)}/record-expense`, {
        method: "POST",
        body: { orgId: props.orgId, category: category.value, vendor: vendorId.value, ...(candidates.value.length ? { confirmNew: true } : {}) },
      });
      toast.success(r.created ? "Recorded as an expense, paid at the bank" : "Linked to the expense already recorded from this row");
      emit("done");
      isOpen.value = false;
    } catch (e) {
      // Someone recorded a matching one since the sheet opened: offer it here, or every press would be refused.
      const refused = (e as { data?: { data?: { reason?: string; expenses?: Candidate[] } } })?.data?.data;
      if (refused?.reason === "matching_expense" && refused.expenses?.length) {
        candidates.value = refused.expenses;
        recordNew.value = false;
        return;
      }
      toast.error(failureReason(e, "Couldn't record that expense. Try again."));
    }
  });
}
</script>

<template>
  <AppBottomSheet v-model:open="isOpen" title="Record as Expense" description="Money that left the bank, added to the books as a paid expense. No approval is needed." size="sm">
    <form id="bank-expense-form" :ref="saving.root" class="grid gap-4 py-4" @submit.prevent="save">
      <div v-if="row" class="space-y-0.5">
        <p class="text-sm t-text break-words">{{ row.merchant ?? row.name ?? "Transaction" }}</p>
        <p class="text-xs t-text-muted tabular-nums">{{ fdate(row.date) }} · {{ money(amount) }} out</p>
      </div>

      <div v-if="showCandidates" class="space-y-2" data-testid="expense-candidates">
        <p class="text-sm t-text">This looks like an expense you already recorded. Link it instead of making a second one.</p>
        <div v-for="c in candidates" :key="c.id" class="flex items-center justify-between gap-3">
          <span class="min-w-0 text-sm t-text break-words">{{ c.title }}<span v-if="c.vendor" class="t-text-muted"> · {{ c.vendor }}</span><span v-if="c.date" class="block type-meta t-text-muted">{{ fdate(c.date) }} · {{ money(c.amount ?? 0) }}<template v-if="c.status !== 'paid'"> · {{ c.status === "approved" ? "Approved, not yet paid" : "Awaiting approval" }}</template></span></span>
          <span v-if="c.status === 'submitted'" class="type-meta t-text-muted shrink-0" data-testid="candidate-waiting">Waiting for approval</span>
          <AppButton v-else type="button" variant="outline" size="sm" :saving="linking.is(c.id)" :disabled="linking.is()" @click="link(c)">{{ c.status === "approved" ? "Mark paid and link" : "Link" }}</AppButton>
        </div>
        <AppButton type="button" variant="ghost" size="sm" data-testid="record-new-anyway" @click="recordNew = true">It's a different expense</AppButton>
      </div>

      <template v-else>
        <div class="grid gap-1.5">
          <Label for="bank-expense-category">Category</Label>
          <select id="bank-expense-category" v-model="category" class="w-full px-3 py-2 border rounded-md bg-background" required>
            <option value="" disabled>Choose a category</option>
            <option v-for="c in EXPENSE_CATEGORIES" :key="c.key" :value="c.key">{{ c.label }}</option>
          </select>
        </div>
        <div class="grid gap-1.5">
          <Label for="bank-expense-vendor">Vendor <span class="t-text-muted font-normal">(optional)</span></Label>
          <VendorsPicker v-model="vendorId" :org-id="orgId" :label="vendorName" :category="category || null" input-id="bank-expense-vendor" @picked="onVendor" />
        </div>
      </template>
    </form>
    <template #footer>
      <AppButton type="button" variant="ghost" @click="isOpen = false">Cancel</AppButton>
      <AppButton v-if="!showCandidates" type="submit" form="bank-expense-form" :saving="saving.is()" saving-label="Recording…" :disabled="!canSave">Record Expense</AppButton>
    </template>
  </AppBottomSheet>
</template>
