<!--
  PaymentChargeForm — the one form for a one-off charge (plan §2.3: one form
  component per resource, in AppBottomSheet). Turning Recurring on hands over to
  the dues wizard with "One home" chosen (`recurring`; docs/spec-payments-desk.md
  §4.1). Admin-only: the page mounts it only for `canWrite`, and Directus
  refuses the write to anyone else.

  A charge goes through POST /api/org/money/charges, which checks the fund on
  the server (docs/spec-funds.md Q7). A late fee always lands in Operating, so
  it shows no fund. The charge is billed on a home (spec-payments-desk §17.2):
  the member's responsible one is preselected, and a member who has owned one
  must name it.

  Edit is not offered for charges yet; when it is, it opens this form filled in.

  While QuickBooks leads (`quickbooksLeads`; docs/spec-quickbooks.md Decided 6)
  the form makes nothing: the server refuses (409 `quickbooks_leads`) and one
  plain line says why.
-->
<script setup lang="ts">
import type { PaymentRequest, HoaMember } from "#core/types/directus";
import { everOwned, linkedOn, responsibleUnit, type UnitLink } from "#core/shared/money/unit-money";
import { toast } from "vue-sonner";

const props = defineProps<{
  orgId: string | null;
  members: HoaMember[];
  /** QuickBooks leads this community's invoices: nothing is made here. */
  quickbooksLeads?: boolean;
}>();

const emit = defineEmits<{ saved: []; recurring: [memberId: string]; cancel: [] }>();

const saving = ref(false);
const blank = () => ({
  memberId: "",
  request_type: "monthly_dues" as PaymentRequest["request_type"],
  title: "",
  amount: null as number | null,
  due_date: "",
  description: "",
  fund: "",
  unit: "",
});
const form = ref(blank());
const reset = () => {
  form.value = blank();
};

// ── The member's homes ───────────────────────────────────────────────────────
const { list: listLinks } = useDirectusItems("hoa_member_units");
const links = ref<Array<UnitLink & { unit_id?: { id: string; unit_number?: string | null } | null }>>([]);
const homesLoading = ref(false);
const today = () => new Date().toLocaleDateString("en-CA");
watch(
  () => form.value.memberId,
  async (memberId) => {
    links.value = [];
    form.value.unit = "";
    if (!memberId) return;
    homesLoading.value = true;
    try {
      const rows = (await listLinks({
        fields: ["member_id", "start_date", "end_date", "is_primary_unit", "member_type", "status", "unit_id.id", "unit_id.unit_number"],
        filter: { member_id: { _eq: memberId } },
        limit: -1,
      } as any)) as unknown as typeof links.value;
      if (form.value.memberId !== memberId) return;
      links.value = rows ?? [];
      form.value.unit = responsibleUnit(links.value, memberId, today()) ?? "";
    } catch {
      // No read of unit links: the server still asks for the home where one is needed.
    } finally {
      if (form.value.memberId === memberId) homesLoading.value = false;
    }
  },
);
const homes = computed(() => {
  const by = new Map<string, { id: string; label: string; current: boolean }>();
  for (const l of links.value) {
    const u = l.unit_id;
    if (!u?.id) continue;
    const current = linkedOn(l, today()) || !!by.get(u.id)?.current;
    by.set(u.id, { id: u.id, label: u.unit_number ? `Unit ${u.unit_number}` : "A home", current });
  }
  return [...by.values()].sort((a, b) => a.label.localeCompare(b.label, undefined, { numeric: true }));
});
const needsHome = computed(() => everOwned(links.value, form.value.memberId));

const canSave = computed(
  () =>
    !props.quickbooksLeads &&
    !!form.value.memberId &&
    !homesLoading.value &&
    (!needsHome.value || !!form.value.unit) &&
    !!form.value.title.trim() &&
    (form.value.amount || 0) > 0,
);

const startRecurring = (on: boolean) => {
  if (!on || props.quickbooksLeads) return;
  const { memberId } = form.value;
  reset();
  emit("recurring", memberId);
};

const save = async () => {
  if (!canSave.value || !props.orgId) return;
  saving.value = true;
  try {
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
          unit: form.value.unit || null,
        },
      },
    });
    toast.success("Charge created");
    emit("saved");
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
      <AppSwitch :model-value="false" aria-label="Recurring" @update:model-value="startRecurring" />
    </label>

    <div class="grid grid-cols-1 md:grid-cols-2 gap-4">
      <div class="space-y-1.5">
        <Label>Member</Label>
        <select v-model="form.memberId" class="w-full px-3 py-2 border rounded-md bg-background">
          <option value="" disabled>Select a member…</option>
          <option v-for="m in members" :key="m.id" :value="m.id">{{ memberName(m) }}</option>
        </select>
      </div>

      <div v-if="homes.length" class="space-y-1.5">
        <Label for="charge-home">Home</Label>
        <select id="charge-home" v-model="form.unit" class="w-full px-3 py-2 border rounded-md bg-background" data-testid="charge-home">
          <option value="" :disabled="needsHome">{{ needsHome ? "Select a home…" : "No home" }}</option>
          <option v-for="h in homes" :key="h.id" :value="h.id">{{ h.label }}{{ h.current ? "" : " (former)" }}</option>
        </select>
      </div>

      <div class="space-y-1.5">
        <Label>Type</Label>
        <select v-model="form.request_type" class="w-full px-3 py-2 border rounded-md bg-background">
          <option value="monthly_dues">Monthly Dues</option>
          <option value="assessment">Assessment</option>
          <option value="late_fee">Late Fee</option>
          <option value="other">Other</option>
        </select>
      </div>

      <div v-if="form.request_type !== 'late_fee'" class="space-y-1.5 md:col-span-2">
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
        <Label>Due date</Label>
        <DateInput v-model="form.due_date" />
      </div>

      <div class="space-y-1.5 md:col-span-2">
        <Label>Description (optional)</Label>
        <AppInput v-model="form.description" placeholder="Add a note for the member…" />
      </div>
    </div>

    <div class="flex justify-end gap-2">
      <AppButton type="button" variant="outline" class="rounded-md" @click="cancel">Cancel</AppButton>
      <AppButton type="submit" class="rounded-md" :disabled="!canSave || saving">
        <Icon v-if="saving" name="lucide:loader-2" class="w-4 h-4 mr-1.5 animate-spin" />
        Create charge
      </AppButton>
    </div>
  </form>
</template>
