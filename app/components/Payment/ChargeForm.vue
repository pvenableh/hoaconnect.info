<!--
  PaymentChargeForm — the one form for a charge (plan §2.3: one form component
  per resource, in AppBottomSheet). A one-off charge or, with Recurring on, a
  schedule that bills on its own. Admin-only: the page mounts it only for
  `canWrite`, and Directus refuses the write to anyone else.

  A one-off charge goes through POST /api/org/money/charges and a schedule
  through POST /api/org/money/schedules; both check the fund on the server
  (docs/spec-funds.md Q7). A late fee always lands in Operating, so it shows no
  fund.

  Edit is not offered for charges yet; when it is, it opens this form filled in.

  While QuickBooks leads (`quickbooksLeads`; docs/spec-quickbooks.md Decided 6)
  the form makes nothing: the server refuses both (409 `quickbooks_leads`) and
  one plain line says why.
-->
<script setup lang="ts">
import type { PaymentRequest, PaymentSchedule, HoaMember } from "#core/types/directus";
import { toast } from "vue-sonner";

const props = defineProps<{
  orgId: string | null;
  members: HoaMember[];
  /** QuickBooks leads this community's invoices: nothing is made here. */
  quickbooksLeads?: boolean;
}>();

const emit = defineEmits<{ saved: [kind: "charge" | "schedule"]; cancel: [] }>();

const recurring = ref(false);
const saving = ref(false);
const blank = () => ({
  memberId: "",
  request_type: "monthly_dues" as PaymentRequest["request_type"],
  title: "",
  amount: null as number | null,
  due_date: "",
  description: "",
  frequency: "monthly" as PaymentSchedule["frequency"],
  start_date: "",
  fund: "",
});
const form = ref(blank());
// One key per schedule being written: a double submit or a retry makes it once.
const clientKey = ref(crypto.randomUUID());
const CADENCE = { monthly: "monthly", quarterly: "quarterly", annually: "annual" } as const;

const reset = () => {
  form.value = blank();
  recurring.value = false;
};

const canSave = computed(
  () =>
    !props.quickbooksLeads &&
    !!form.value.memberId &&
    !!form.value.title.trim() &&
    (form.value.amount || 0) > 0 &&
    (!recurring.value || !!form.value.start_date),
);

// A schedule is never offered while QuickBooks leads, even if the switch was on.
watch(
  () => props.quickbooksLeads,
  (leads) => {
    if (leads) recurring.value = false;
  },
  { immediate: true },
);

const save = async () => {
  if (!canSave.value || !props.orgId) return;
  saving.value = true;
  try {
    if (recurring.value) {
      await $fetch("/api/org/money/schedules", {
        method: "POST",
        body: {
          orgId: props.orgId,
          clientKey: clientKey.value,
          group: {
            title: form.value.title.trim(),
            who: { member: form.value.memberId },
            split_method: "equal",
            co_owner_split: "primary",
            cadence: CADENCE[form.value.frequency],
            start_date: form.value.start_date,
            funds: [{ fundId: form.value.fund || null, amount: form.value.amount }],
          },
        },
      });
      clientKey.value = crypto.randomUUID();
      toast.success("Recurring charge created");
      emit("saved", "schedule");
    } else {
      await $fetch("/api/org/money/charges", {
        method: "POST",
        body: {
          orgId: props.orgId,
          charge: {
            member: form.value.memberId,
            request_type: form.value.request_type,
            title: form.value.title.trim(),
            amount: form.value.amount,
            due_date: form.value.due_date || null,
            description: form.value.description || null,
            fund: form.value.request_type === "late_fee" ? null : form.value.fund || null,
          },
        },
      });
      toast.success("Charge created");
      emit("saved", "charge");
    }
    reset();
  } catch (e: any) {
    console.error("Failed to create charge:", e);
    toast.error(e?.data?.message || e?.message || "Failed to create charge");
  } finally {
    saving.value = false;
  }
};

const cancel = () => {
  reset();
  emit("cancel");
};

const memberName = (m: HoaMember) =>
  [m.first_name, m.last_name].filter(Boolean).join(" ") || m.email || "—";
</script>

<template>
  <!-- A form so the sheet's ⌘↩ and Enter in a field submit it. novalidate: canSave is the check. -->
  <form class="space-y-4" novalidate @submit.prevent="save">
    <p v-if="quickbooksLeads" role="status" class="rounded-xl border p-3 text-sm t-text-muted" data-testid="charge-form-quickbooks-leads">
      QuickBooks leads this community's invoices. Make charges and recurring charges in QuickBooks; they show here after the next sync.
    </p>
    <label v-else class="flex items-center justify-end gap-2 text-sm t-text-muted">
      Recurring
      <AppSwitch v-model="recurring" />
    </label>

    <div class="grid grid-cols-1 md:grid-cols-2 gap-4">
      <div class="space-y-1.5">
        <Label>Member</Label>
        <select v-model="form.memberId" class="w-full px-3 py-2 border rounded-md bg-background">
          <option value="" disabled>Select a member…</option>
          <option v-for="m in members" :key="m.id" :value="m.id">{{ memberName(m) }}</option>
        </select>
      </div>

      <div class="space-y-1.5">
        <Label>{{ recurring ? "Description" : "Type" }}</Label>
        <select v-if="!recurring" v-model="form.request_type" class="w-full px-3 py-2 border rounded-md bg-background">
          <option value="monthly_dues">Monthly Dues</option>
          <option value="assessment">Assessment</option>
          <option value="late_fee">Late Fee</option>
          <option value="other">Other</option>
        </select>
        <select v-else v-model="form.frequency" class="w-full px-3 py-2 border rounded-md bg-background">
          <option value="monthly">Monthly</option>
          <option value="quarterly">Quarterly</option>
          <option value="annually">Annually</option>
        </select>
      </div>

      <div v-if="recurring || form.request_type !== 'late_fee'" class="space-y-1.5 md:col-span-2">
        <Label>Fund</Label>
        <FundsFundSelect v-model="form.fund" :org-id="orgId" />
      </div>

      <div class="space-y-1.5 md:col-span-2">
        <Label>Title</Label>
        <AppInput v-model="form.title" placeholder="e.g. October Dues" />
      </div>

      <div class="space-y-1.5">
        <Label>Amount</Label>
        <div class="relative">
          <span class="absolute left-3 top-1/2 -translate-y-1/2 t-text-muted">$</span>
          <AppInput v-model.number="form.amount" type="number" min="0" step="0.01" placeholder="0.00" class="pl-7" />
        </div>
      </div>

      <div class="space-y-1.5">
        <Label>{{ recurring ? "Start date" : "Due date" }}</Label>
        <DateInput v-if="recurring" v-model="form.start_date" />
        <DateInput v-else v-model="form.due_date" />
      </div>

      <div v-if="!recurring" class="space-y-1.5 md:col-span-2">
        <Label>Description (optional)</Label>
        <AppInput v-model="form.description" placeholder="Add a note for the member…" />
      </div>
    </div>

    <div class="flex justify-end gap-2">
      <AppButton type="button" variant="outline" class="rounded-md" @click="cancel">Cancel</AppButton>
      <AppButton type="submit" class="rounded-md" :disabled="!canSave || saving">
        <Icon v-if="saving" name="lucide:loader-2" class="w-4 h-4 mr-1.5 animate-spin" />
        {{ recurring ? "Create recurring charge" : "Create charge" }}
      </AppButton>
    </div>
  </form>
</template>
