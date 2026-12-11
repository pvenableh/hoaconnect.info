<template>
  <div class="space-y-6">
    <!-- Stripe Connect payouts -->
    <SettingsConnectPayoutsCard
      :organization="organization"
      @refresh="emit('updated', organization)"
    />

    <!-- Monthly Dues -->
    <AppCard>
      <div class="p-6 space-y-1.5">
        <CardTitle>How owners pay</CardTitle>
        <CardDescription>
          What owners are told when they pay by cheque or another way
        </CardDescription>
      </div>
      <CardContent>
        <form @submit.prevent="saveChanges" class="space-y-4">
          <!-- Payment Instructions -->
          <div class="space-y-2">
            <Label for="paymentInstructions">Payment Instructions</Label>
            <textarea
              id="paymentInstructions"
              v-model="form.paymentInstructions"
              rows="3"
              class="w-full px-3 py-2 border rounded-md bg-background resize-none"
              placeholder="Add any special instructions for members when making payments..."
              :disabled="isSaving"
            />
            <p class="text-xs text-muted-foreground">
              Shown on the pay sheet, under "Pay another way"
            </p>
          </div>

          <!-- Who pays the online processing fee (docs/spec-payments-exact.md §2). Shown
               once the fee fields exist on the instance: the row carries the field then. -->
          <div v-if="feeFieldExists" class="space-y-3 pt-4 border-t" data-testid="payment-settings-fee-payer">
            <div class="space-y-0.5">
              <Label>Who pays the processing fee</Label>
              <p class="text-xs text-muted-foreground">
                Paying online by card or bank costs a processing fee. Owners can always pay by cheque with no fee.
              </p>
            </div>
            <div class="space-y-3" role="radiogroup" aria-label="Who pays the processing fee">
              <label class="flex items-start gap-3 text-sm cursor-pointer">
                <input v-model="form.feePayer" type="radio" name="fee-payer" value="owner" class="mt-1" :disabled="isSaving" />
                <span>
                  <span class="font-medium">The owner</span>
                  <span class="block text-muted-foreground">The fee is added to what they pay, and they see it before they confirm.</span>
                </span>
              </label>
              <label class="flex items-start gap-3 text-sm cursor-pointer">
                <input v-model="form.feePayer" type="radio" name="fee-payer" value="community" class="mt-1" :disabled="isSaving" />
                <span>
                  <span class="font-medium">The association</span>
                  <span class="block text-muted-foreground">Owners pay exactly what they owe; the fee comes out of the association's payout.</span>
                </span>
              </label>
            </div>
          </div>
        </form>
      </CardContent>
    </AppCard>

    <!-- Opening balance now lives on the Operating fund (docs/spec-funds.md Q10) -->
    <AppCard>
      <div class="p-6 space-y-1.5">
        <CardTitle>Opening Balance</CardTitle>
        <CardDescription>
          Each fund carries its own opening balance and "as of" date, starting with the Operating fund.
          Set them under Funds.
        </CardDescription>
      </div>
      <CardContent>
        <NuxtLink
          :to="buildOrgPath('/admin/settings/funds')"
          class="inline-flex items-center gap-1.5 text-sm font-medium t-text-secondary"
          data-testid="payment-settings-funds-link"
        >
          Open Funds
          <Icon name="lucide:arrow-right" class="w-4 h-4" />
        </NuxtLink>
      </CardContent>
    </AppCard>

    <!-- Late Fees -->
    <AppCard>
      <div class="p-6 space-y-1.5">
        <CardTitle>Late Fee Settings</CardTitle>
        <CardDescription>
          Configure late payment penalties
        </CardDescription>
      </div>
      <CardContent>
        <div class="space-y-4">
          <!-- Enable Late Fees -->
          <div class="flex items-center justify-between">
            <div class="space-y-0.5">
              <Label>Enable Late Fees</Label>
              <p class="text-sm text-muted-foreground">
                Automatically apply late fees to overdue payments
              </p>
            </div>
            <AppSwitch v-model="form.lateFeeEnabled" :disabled="isSaving" />
          </div>

          <!-- Late Fee Amount -->
          <div v-if="form.lateFeeEnabled" class="space-y-4 pt-4 border-t">
            <div class="space-y-2">
              <Label for="lateFeeAmount">{{ form.lateFeeKind === "percent" ? "Late Fee Percentage" : "Late Fee Amount" }}</Label>
              <div class="relative">
                <span class="absolute left-3 top-1/2 -translate-y-1/2 text-muted-foreground">
                  {{ form.lateFeeKind === "percent" ? "%" : "$" }}
                </span>
                <AppInput
                  id="lateFeeAmount"
                  v-model.number="form.lateFeeAmount"
                  type="number"
                  min="0"
                  step="0.01"
                  placeholder="0.00"
                  class="pl-7"
                  :disabled="isSaving"
                />
              </div>
            </div>

            <div class="space-y-2">
              <Label for="lateFeeKind">Fee type</Label>
              <select id="lateFeeKind" v-model="form.lateFeeKind" class="w-full px-3 py-2 border rounded-md bg-background" :disabled="isSaving">
                <option value="flat">A flat amount</option>
                <option value="percent">A percentage of what is owed</option>
              </select>
            </div>

            <!-- Grace Period -->
            <div class="space-y-2">
              <Label for="gracePeriod">Grace Period (Days)</Label>
              <AppInput
                id="gracePeriod"
                v-model.number="form.gracePeriodDays"
                type="number"
                min="0"
                max="90"
                placeholder="15"
                :disabled="isSaving"
              />
              <p class="text-xs text-muted-foreground">
                Number of days after due date before late fees are applied
              </p>
            </div>

            <div class="space-y-2">
              <Label for="lateFeeRepeat">How often</Label>
              <select id="lateFeeRepeat" v-model="form.lateFeeRepeat" class="w-full px-3 py-2 border rounded-md bg-background" :disabled="isSaving">
                <option value="once">Once per charge</option>
                <option value="monthly">Each month it stays unpaid</option>
              </select>
            </div>

            <div class="space-y-2">
              <Label for="lateFeeCap">Most in fees per charge (optional)</Label>
              <div class="relative">
                <span class="absolute left-3 top-1/2 -translate-y-1/2 text-muted-foreground">$</span>
                <AppInput
                  id="lateFeeCap"
                  v-model="form.lateFeeCap"
                  type="number"
                  min="0"
                  step="0.01"
                  placeholder="No limit"
                  class="pl-7"
                  :disabled="isSaving"
                />
              </div>
            </div>

            <p class="text-sm" data-testid="late-fee-sentence">{{ feeSentence }}</p>
          </div>
        </div>
      </CardContent>
    </AppCard>

    <!-- Save Button -->
    <div class="flex justify-end">
      <AppButton @click="saveChanges" :disabled="isSaving || !hasChanges">
        <Icon
          v-if="isSaving"
          name="lucide:loader-2"
          class="mr-2 h-4 w-4 animate-spin"
        />
        {{ isSaving ? "Saving..." : "Save Payment Settings" }}
      </AppButton>
    </div>
  </div>
</template>

<script setup lang="ts">
import type { HoaOrganization } from "#core/types/directus";
import { toast } from "vue-sonner";
import { lateFeeSentence, lateFeeSettingsOf } from "#core/shared/billing/late-fee-defaults";

const props = defineProps<{
  organization: HoaOrganization;
}>();

const emit = defineEmits<{
  updated: [organization: HoaOrganization];
}>();

const { update: updateOrganization } = useDirectusItems<HoaOrganization>("hoa_organizations");

const { buildOrgPath } = useOrgNavigation();

const isSaving = ref(false);

// The fee field is added by scripts/add-payment-fee-fields.ts: until then the row has no such key and the card stays hidden.
const feeFieldExists = computed(() => props.organization.convenience_fee_payer !== undefined);
const feePayerOf = (org: HoaOrganization): "owner" | "community" => (org.convenience_fee_payer === "community" ? "community" : "owner");

// Form data. A saved 0 stays 0: the default fills only what was never saved.
const formOf = (org: HoaOrganization) => {
  const late = lateFeeSettingsOf(org);
  return {
    paymentInstructions: org.payment_instructions || "",
    lateFeeEnabled: late.enabled,
    lateFeeAmount: late.amount,
    lateFeeKind: late.kind,
    lateFeeRepeat: late.repeat,
    lateFeeCap: late.cap == null ? "" : String(late.cap),
    gracePeriodDays: late.graceDays,
    feePayer: feePayerOf(org),
  };
};
const form = ref(formOf(props.organization));

const capOf = (v: string | number | null | undefined): number | null => {
  const n = Number(v);
  return v === "" || v == null || !(n > 0) ? null : n;
};

const feeSentence = computed(() =>
  lateFeeSentence({
    amount: Number(form.value.lateFeeAmount) || 0,
    kind: form.value.lateFeeKind,
    repeat: form.value.lateFeeRepeat,
    cap: capOf(form.value.lateFeeCap),
    graceDays: Number(form.value.gracePeriodDays) || 0,
  }),
);

// Check if form has changes
const hasChanges = computed(() => {
  const saved = formOf(props.organization);
  return (Object.keys(saved) as (keyof typeof saved)[]).some((k) => {
    if (k === "feePayer" && !feeFieldExists.value) return false;
    return form.value[k] !== saved[k];
  });
});

// Hold off the silent background update while this form is dirty — a
// backgrounded client reloads itself, and that must never eat unsaved input.
useUnsavedWork().guardUnsaved(hasChanges);

// Watch for prop changes
watch(
  () => props.organization,
  (newOrg) => {
    form.value = formOf(newOrg);
  },
  { deep: true }
);

// Save changes
const saveChanges = async () => {
  if (!hasChanges.value) return;

  isSaving.value = true;

  try {
    const updated = await updateOrganization(props.organization.id, {
      payment_instructions: form.value.paymentInstructions,
      late_fee_enabled: form.value.lateFeeEnabled,
      late_fee_amount: form.value.lateFeeAmount,
      late_fee_kind: form.value.lateFeeKind,
      late_fee_repeat: form.value.lateFeeRepeat,
      late_fee_cap: capOf(form.value.lateFeeCap),
      payment_grace_period_days: form.value.gracePeriodDays,
      ...(feeFieldExists.value ? { convenience_fee_payer: form.value.feePayer } : {}),
    });

    emit("updated", { ...props.organization, ...updated });
  } catch (error: any) {
    console.error("Failed to save payment settings:", error);
    toast.error(error.message || "Failed to save payment settings");
  } finally {
    isSaving.value = false;
  }
};
</script>
