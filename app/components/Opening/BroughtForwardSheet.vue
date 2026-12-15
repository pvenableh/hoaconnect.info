<!--
  OpeningBroughtForwardSheet — Bring Forward a Balance (package 4.11,
  docs/spec-payments-desk.md §21.5, D-76). One household and home: assessments
  owed and late fees, interest and costs owed apart (either may be 0), or a
  credit when they paid ahead; the fund (Operating unless the accountant says
  a special assessment's), the year, the reason (shown to the owner) and the
  accountant's document. Ask the Board: on approval it posts as "Balance
  brought forward", due the day it posts, and never earns a late fee.
-->
<script setup lang="ts">
import { toast } from "vue-sonner";
import { centsUsd, errorText, toCents, uploadOpeningFile, type OpeningAnswer } from "./opening";

const props = defineProps<{ orgId: string; record: OpeningAnswer; presetMemberId?: string | null }>();
const open = defineModel<boolean>("open", { default: false });
const emit = defineEmits<{ asked: [] }>();

const memberId = ref("");
const unitId = ref("");
const assessments = ref("");
const fees = ref("");
const paidAhead = ref(false);
const fundId = ref("");
const year = ref("");
const reason = ref("");
const documentId = ref<string | null>(null);
const saving = useSaving();
const error = ref("");
const clientKey = ref("");

const household = computed(() => props.record.households.find((h) => h.id === memberId.value) ?? null);
const funds = computed(() => props.record.funds.filter((f) => f.status === "active"));
watch(open, (v) => {
  if (!v) return;
  clientKey.value = crypto.randomUUID();
  memberId.value = props.presetMemberId ?? "";
  unitId.value = "";
  assessments.value = "";
  fees.value = "";
  paidAhead.value = false;
  fundId.value = funds.value.find((f) => f.kind === "operating")?.id ?? "";
  year.value = "";
  reason.value = "";
  documentId.value = null;
  error.value = "";
});
watch(household, (h) => (unitId.value = h?.units.length === 1 ? h.units[0]!.id : ""));

const assessCents = computed(() => toCents(assessments.value) ?? 0);
const feesCents = computed(() => (paidAhead.value ? 0 : (toCents(fees.value) ?? 0)));
const signed = computed(() => (paidAhead.value ? -Math.abs(assessCents.value) : assessCents.value));
const problem = computed(() => {
  if (!household.value) return "Pick the household.";
  if (household.value.units.length && !unitId.value) return "Pick the home.";
  if (!signed.value && !feesCents.value) return "Enter what they owe.";
  if (feesCents.value < 0 || assessCents.value < 0) return "Enter amounts as positive numbers.";
  if (!reason.value.trim()) return "Say why: the owner sees the reason.";
  if (!documentId.value) return "Attach the accountant's document.";
  return "";
});

async function onFile(e: Event) {
  const input = e.target as HTMLInputElement;
  const f = input.files?.[0];
  input.value = "";
  if (!f) return;
  await saving.run("file", async () => {
    error.value = "";
    try {
      documentId.value = await uploadOpeningFile(props.orgId, f);
    } catch (err) {
      error.value = errorText(err);
    }
  });
}

async function ask() {
  if (problem.value) return;
  await saving.run(async () => {
    error.value = "";
    try {
      await $fetch("/api/org/money/opening/adjustments", {
        method: "POST",
        body: {
          orgId: props.orgId,
          clientKey: clientKey.value,
          kind: "owner",
          memberId: memberId.value,
          unitId: unitId.value || null,
          fundId: fundId.value || null,
          amount: signed.value / 100,
          feesAmount: feesCents.value / 100,
          year: year.value ? Number(year.value) : null,
          reason: reason.value.trim(),
          documentId: documentId.value,
        },
      });
      toast.success("Sent to the board");
      open.value = false;
      emit("asked");
    } catch (e) {
      error.value = errorText(e);
      if (((e as { statusCode?: number })?.statusCode ?? 500) < 500) clientKey.value = crypto.randomUUID();
    }
  });
}
</script>

<template>
  <AppBottomSheet v-model:open="open" title="Bring Forward a Balance" size="md">
    <form :ref="saving.root" class="space-y-4" novalidate data-testid="brought-forward-sheet" @submit.prevent="ask">
      <div class="space-y-1.5">
        <Label for="bf-member">Household</Label>
        <select id="bf-member" v-model="memberId" class="w-full px-3 py-2 border rounded-md bg-background" data-testid="bf-member">
          <option value="" disabled>Pick a household</option>
          <option v-for="h in record.households" :key="h.id" :value="h.id">{{ h.name }}</option>
        </select>
      </div>
      <div v-if="household?.units.length" class="space-y-1.5">
        <Label for="bf-unit">Home</Label>
        <select id="bf-unit" v-model="unitId" class="w-full px-3 py-2 border rounded-md bg-background">
          <option value="" disabled>Pick the home</option>
          <option v-for="u in household.units" :key="u.id" :value="u.id">{{ u.label }}</option>
        </select>
      </div>
      <div class="flex items-center justify-between gap-3">
        <Label for="bf-ahead">They paid ahead (a credit)</Label>
        <AppSwitch id="bf-ahead" v-model="paidAhead" />
      </div>
      <div class="grid grid-cols-2 gap-3">
        <div class="space-y-1.5">
          <Label for="bf-assess">{{ paidAhead ? "Credit" : "Assessments owed" }}</Label>
          <div class="flex items-center gap-1.5"><span class="t-text-muted">$</span><AppInput id="bf-assess" v-model="assessments" inputmode="decimal" placeholder="0.00" data-testid="bf-assessments" /></div>
        </div>
        <div v-if="!paidAhead" class="space-y-1.5">
          <Label for="bf-fees">Late fees, interest and costs owed</Label>
          <div class="flex items-center gap-1.5"><span class="t-text-muted">$</span><AppInput id="bf-fees" v-model="fees" inputmode="decimal" placeholder="0.00" data-testid="bf-fees" /></div>
        </div>
      </div>
      <div class="grid grid-cols-2 gap-3">
        <div class="space-y-1.5">
          <Label for="bf-fund">Fund</Label>
          <select id="bf-fund" v-model="fundId" class="w-full px-3 py-2 border rounded-md bg-background">
            <option v-for="f in funds" :key="f.id" :value="f.id">{{ f.name }}</option>
          </select>
        </div>
        <div class="space-y-1.5">
          <Label for="bf-year">Year</Label>
          <AppInput id="bf-year" v-model="year" inputmode="numeric" maxlength="4" placeholder="2025" />
        </div>
      </div>
      <div class="space-y-1.5">
        <Label for="bf-reason">Reason (the owner sees it)</Label>
        <AppTextarea id="bf-reason" v-model="reason" rows="2" placeholder="Unpaid 2025 assessments, confirmed by the association's accountant" data-testid="bf-reason" />
      </div>
      <div class="space-y-1.5">
        <Label for="bf-doc">The accountant's document</Label>
        <p v-if="documentId" class="text-sm t-text flex items-center gap-1.5"><Icon name="lucide:file-check" class="w-4 h-4" />Attached</p>
        <p v-if="saving.is('file')" class="text-sm t-text-muted" role="status">Uploading…</p>
        <input id="bf-doc" type="file" accept="application/pdf,image/jpeg,image/png,image/webp" class="text-sm" data-testid="bf-doc" @change="onFile" />
      </div>
      <p class="text-sm t-text-muted">
        <template v-if="paidAhead">Posts a {{ centsUsd(Math.abs(assessCents)) }} credit, applied to what they owe next.</template>
        <template v-else>Posts {{ centsUsd(assessCents + feesCents) }} as "Balance brought forward", due the day it posts. It never earns a late fee.</template>
      </p>
      <p v-if="problem" class="text-sm t-text-muted">{{ problem }}</p>
      <p v-if="error" role="alert" class="text-sm text-destructive">{{ error }}</p>
      <div class="flex justify-end gap-2">
        <AppButton type="button" variant="outline" @click="open = false">Cancel</AppButton>
        <AppButton type="submit" :saving="saving.is()" saving-label="Sending…" :disabled="!!problem" data-testid="bf-ask">
          Ask the Board
        </AppButton>
      </div>
    </form>
  </AppBottomSheet>
</template>
