<!--
  Organization › Payment settings in the settings shape (docs/plan-ux-rollout.md
  W12.1, 2.9 Settings): grouped inset rows, each opening a sheet for its group.
  Layout only: every sheet's Save writes the same payload this form always wrote
  (docs/plan-payments-easy.md owns what is saved). Late fees keep their explicit
  Save: the switch sits in the sheet with the terms it turns on, not inline.
-->
<template>
  <div class="settings-cols" data-testid="payment-settings">
    <!-- Stripe Connect payouts -->
    <SettingsConnectPayoutsCard
      :organization="organization"
      @refresh="emit('updated', organization)"
    />

    <section v-if="!movedToWays" class="space-y-2" aria-labelledby="payment-settings-owners">
      <h2 id="payment-settings-owners" class="type-meta px-4">How owners pay</h2>
      <AppGroupedList as="ul">
        <li>
          <AppGroupedRow
            button
            icon="lucide:file-text"
            title="Payment instructions"
            :meta="instructionsSummary"
            data-testid="payment-row-instructions"
            @click="open('instructions')"
          />
        </li>
        <li v-if="feeFieldExists">
          <AppGroupedRow
            button
            icon="lucide:percent"
            title="Processing fee"
            :meta="feePayerSummary"
            data-testid="payment-row-fee"
            @click="open('fee')"
          />
        </li>
      </AppGroupedList>
      <p class="type-meta px-4">What owners are told when they pay by check or another way.</p>
    </section>

    <section v-if="movedToWays" class="space-y-2" aria-label="How owners pay">
      <AppGroupedList as="ul">
        <li>
          <AppGroupedRow
            :to="buildOrgPath('/admin/settings/ways-to-pay')"
            icon="lucide:hand-coins"
            title="Ways to pay"
            meta="Methods, where money is sent, and who pays the online fee"
            data-testid="payment-settings-ways-link"
          />
        </li>
      </AppGroupedList>
    </section>

    <SettingsPayLinksSection :org-id="organization.id" />

    <SettingsFinanceSwitchesSection :org-id="organization.id" />

    <!-- Opening balance now lives on the Operating fund (docs/spec-funds.md Q10) -->
    <section class="space-y-2" aria-labelledby="payment-settings-opening">
      <h2 id="payment-settings-opening" class="type-meta px-4">Opening balance</h2>
      <AppGroupedList as="ul">
        <li>
          <AppGroupedRow
            :to="buildOrgPath('/admin/settings/funds')"
            icon="lucide:landmark"
            title="Funds"
            meta="Each fund carries its own opening balance and “as of” date"
            data-testid="payment-settings-funds-link"
          />
        </li>
      </AppGroupedList>
    </section>

    <section class="space-y-2" aria-labelledby="payment-settings-late">
      <h2 id="payment-settings-late" class="type-meta px-4">Late fees and interest</h2>
      <AppGroupedList as="ul">
        <li>
          <AppGroupedRow
            button
            icon="lucide:alarm-clock"
            title="Late fees and interest"
            :meta="rules ? lateFeeSummary : 'Loading…'"
            data-testid="payment-row-late"
            @click="rules && open('late')"
          />
        </li>
      </AppGroupedList>
      <LawPresetSuggestion
        :org-id="organization.id"
        :current="onFile.collection_rules_preset"
        :ready="!!rules"
        @review="openFlorida"
      />
      <p class="px-4">
        <AppButton type="button" variant="link" size="sm" class="h-auto p-0" data-testid="payment-florida" @click="openFlorida()">
          Use Florida's Rules…
        </AppButton>
      </p>
    </section>

    <SettingsManagerChargeAsks :organization="organization" @updated="(org: HoaOrganization) => emit('updated', org)" />

    <PaymentCollectionRulesPresetSheet v-model:open="floridaOpen" :organization="onFile" :suggested="suggested" @applied="applied" />

    <!-- One sheet, its body by group. Each Save writes the form's one payload. -->
    <AppBottomSheet
      :open="sheet !== null"
      :title="sheet ? SHEET_TITLE[sheet] : ''"
      size="md"
      @update:open="(v: boolean) => { if (!v) sheet = null; }"
    >
      <form id="payment-settings-form" :ref="saving.root" class="space-y-4" @submit.prevent="saveChanges">
        <template v-if="sheet === 'instructions'">
          <div class="space-y-1.5">
            <Label for="paymentInstructions">Payment instructions</Label>
            <AppTextarea
              id="paymentInstructions"
              v-model="form.paymentInstructions"
              rows="4"
              placeholder="Add any special instructions for members when making payments..."
            />
            <p class="type-meta">Shown on the pay sheet, under "Pay another way".</p>
          </div>
        </template>

        <!-- Who pays the online processing fee (docs/spec-payments-exact.md §2). Shown
             once the fee fields exist on the instance: the row carries the field then. -->
        <template v-else-if="sheet === 'fee'">
          <div class="space-y-3" data-testid="payment-settings-fee-payer">
            <p class="type-meta">
              Paying online by card or bank costs a processing fee. Owners can always pay by check with no fee.
            </p>
            <div class="space-y-3" role="radiogroup" aria-label="Who pays the processing fee">
              <label class="flex items-start gap-3 text-sm cursor-pointer">
                <input v-model="form.feePayer" type="radio" name="fee-payer" value="owner" class="mt-1" />
                <span>
                  <span class="font-medium">The owner</span>
                  <span class="block type-meta">The fee is added to what they pay, and they see it before they confirm.</span>
                  <span v-if="ownerPrice" class="block type-meta" data-testid="fee-price-owner">{{ ownerPrice }}</span>
                </span>
              </label>
              <label class="flex items-start gap-3 text-sm cursor-pointer">
                <input v-model="form.feePayer" type="radio" name="fee-payer" value="community" class="mt-1" />
                <span>
                  <span class="font-medium">The association</span>
                  <span class="block type-meta">Owners pay exactly what they owe; the fee comes out of the association's payout.</span>
                  <span v-if="communityPrice" class="block type-meta" data-testid="fee-price-community">{{ communityPrice }}</span>
                </span>
              </label>
            </div>
          </div>
        </template>

        <template v-else-if="sheet === 'late'">
          <div class="flex items-center justify-between gap-3">
            <div class="space-y-0.5">
              <Label for="lateFeeEnabled">Enable late fees</Label>
              <p class="type-meta">Automatically apply late fees to overdue payments</p>
            </div>
            <AppSwitch id="lateFeeEnabled" v-model="form.lateFeeEnabled" data-testid="late-fee-switch" />
          </div>

          <div v-if="form.lateFeeEnabled" class="space-y-4 pt-4 border-t">
            <div class="space-y-1.5">
              <Label for="lateFeeKind">How the fee is worked out</Label>
              <select id="lateFeeKind" v-model="form.lateFeeKind" class="payment-settings__select">
                <option value="flat">Flat amount</option>
                <option value="percent">Percent of what is still owed</option>
                <option value="greater_of">The greater of</option>
              </select>
            </div>

            <div class="space-y-1.5">
              <Label for="lateFeeAmount">{{ form.lateFeeKind === "percent" ? "Late fee percentage" : "Late fee amount" }}</Label>
              <div class="relative">
                <span class="absolute left-3 top-1/2 -translate-y-1/2 t-text-muted">
                  {{ form.lateFeeKind === "percent" ? "%" : "$" }}
                </span>
                <AppInput
                  id="lateFeeAmount"
                  v-model.number="form.lateFeeAmount"
                  type="number"
                  inputmode="decimal"
                  min="0"
                  step="0.01"
                  placeholder="0.00"
                  class="pl-7"
                />
              </div>
            </div>

            <div v-if="form.lateFeeKind === 'greater_of'" class="space-y-1.5">
              <Label for="lateFeePercent">Percent of the installment</Label>
              <div class="relative">
                <span class="absolute left-3 top-1/2 -translate-y-1/2 t-text-muted">%</span>
                <AppInput
                  id="lateFeePercent"
                  v-model="form.lateFeePercent"
                  type="number"
                  inputmode="decimal"
                  min="0"
                  max="100"
                  step="0.01"
                  placeholder="5"
                  class="pl-7"
                />
              </div>
            </div>

            <div class="space-y-1.5">
              <Label for="gracePeriod">Grace period (days)</Label>
              <AppInput
                id="gracePeriod"
                v-model.number="form.gracePeriodDays"
                type="number"
                inputmode="numeric"
                min="0"
                max="90"
                placeholder="15"
              />
              <p class="type-meta">Number of days after due date before late fees are applied</p>
            </div>

            <div class="space-y-1.5">
              <Label for="lateFeeRepeat">How often</Label>
              <select id="lateFeeRepeat" v-model="form.lateFeeRepeat" class="payment-settings__select">
                <option value="once">Once per charge</option>
                <option value="monthly">Each month it stays unpaid</option>
              </select>
            </div>

            <div class="space-y-1.5">
              <Label for="lateFeeCap">Most in fees per charge (optional)</Label>
              <div class="relative">
                <span class="absolute left-3 top-1/2 -translate-y-1/2 t-text-muted">$</span>
                <AppInput
                  id="lateFeeCap"
                  v-model="form.lateFeeCap"
                  type="number"
                  inputmode="decimal"
                  min="0"
                  step="0.01"
                  placeholder="No limit"
                  class="pl-7"
                />
              </div>
            </div>

            <p class="text-sm" data-testid="late-fee-sentence">{{ feeSentence }}</p>
          </div>

          <div class="space-y-3 pt-4 border-t">
            <div class="flex items-center justify-between gap-3">
              <Label for="interestEnabled">Interest on late assessments</Label>
              <AppSwitch id="interestEnabled" v-model="form.interestEnabled" data-testid="interest-switch" />
            </div>
            <div v-if="form.interestEnabled" class="space-y-1.5">
              <Label for="interestRate">Rate a year (percent, simple)</Label>
              <div class="relative">
                <span class="absolute left-3 top-1/2 -translate-y-1/2 t-text-muted">%</span>
                <AppInput
                  id="interestRate"
                  v-model="form.interestRate"
                  type="number"
                  inputmode="decimal"
                  min="0"
                  :max="MAX_INTEREST_RATE"
                  step="0.01"
                  placeholder="18"
                  class="pl-7"
                />
              </div>
              <p v-if="rateProblem" class="text-sm text-destructive" data-testid="interest-problem">{{ rateProblem }}</p>
            </div>
            <p class="type-meta">
              Simple interest from the due date until paid, on dues and assessments only. Never on interest, late fees or collection costs.
            </p>
          </div>

          <div class="space-y-1.5 pt-4 border-t">
            <Label for="allocationOrder">Apply payments to</Label>
            <select id="allocationOrder" v-model="form.applyOrder" class="payment-settings__select">
              <option v-for="o in ORDER_OPTIONS" :key="o.value" :value="o.value">{{ o.label }}</option>
            </select>
            <p class="type-meta">Florida requires the last order for condominiums and homeowners' associations.</p>
          </div>

          <div class="space-y-1.5 pt-4 border-t">
            <Label for="returnedPaymentFee">Returned payment fee (optional)</Label>
            <div class="relative">
              <span class="absolute left-3 top-1/2 -translate-y-1/2 t-text-muted">$</span>
              <AppInput
                id="returnedPaymentFee"
                v-model="form.returnedFee"
                type="number"
                inputmode="decimal"
                min="0"
                step="0.01"
                placeholder="No fee"
                class="pl-7"
              />
            </div>
            <p class="type-meta">Billed once when a bank payment comes back unpaid. You can waive it.</p>
          </div>
        </template>
      </form>
      <template #footer>
        <AppButton type="button" variant="ghost" @click="sheet = null">Cancel</AppButton>
        <AppButton type="submit" form="payment-settings-form" :saving="saving.is()" :disabled="!hasChanges || (sheet === 'late' && !!rateProblem)" data-testid="payment-settings-save">Save</AppButton>
      </template>
    </AppBottomSheet>
  </div>
</template>

<script setup lang="ts">
import type { HoaOrganization } from "#core/types/directus";
import { toast } from "vue-sonner";
import { lateFeeSentence, lateFeeSettingsOf } from "#core/shared/billing/late-fee-defaults";
import { MAX_INTEREST_RATE, type CollectionPreset } from "#core/shared/billing/collection-rules";
import { asApplyOrder, type ApplyOrder } from "#core/shared/funds/allocate";
import { failureReason } from "#core/shared/failure-reason";
import { wholeDollarsUp, type FeeEstimate } from "#core/shared/billing/fee-estimate";

const props = defineProps<{
  organization: HoaOrganization;
}>();

const emit = defineEmits<{
  updated: [organization: HoaOrganization];
}>();

const { update: updateOrganization } = useDirectusItems<HoaOrganization>("hoa_organizations");

const { buildOrgPath } = useOrgNavigation();

const saving = useSaving();

type PaymentGroup = "instructions" | "fee" | "late";
const SHEET_TITLE: Record<PaymentGroup, string> = {
  instructions: "Payment instructions",
  fee: "Who pays the processing fee",
  late: "Late fees and interest",
};
const sheet = ref<PaymentGroup | null>(null);
const floridaOpen = ref(false);
/** The preset the law suggested, preselected in the sheet; null when opened by hand. */
const suggested = ref<CollectionPreset | null>(null);
function openFlorida(preset?: CollectionPreset) {
  suggested.value = preset ?? null;
  floridaOpen.value = true;
}

/** Florida's order last: the note under the select points at it. */
const ORDER_OPTIONS: Array<{ value: ApplyOrder; label: string }> = [
  { value: "due_date_then_type", label: "Oldest first" },
  { value: "due_date_only", label: "Oldest first, fees together" },
  { value: "fees_last", label: "Fees last" },
  { value: "interest_first", label: "Interest, then late fees, then collection costs, then assessments" },
];

// The collection rules come from their own route (server token): the HOA Admin
// policy cannot read late_fee_percent or interest_*, and a form filled from
// what it can read saved interest off (4.6). Until it answers, the sheet stays shut.
const { data: rules } = useFetch<Partial<HoaOrganization>>("/api/org/money/collection-rules", {
  query: computed(() => ({ orgId: props.organization.id })),
  server: false,
  default: () => null as any,
});
const onFile = computed<HoaOrganization>(() => ({ ...props.organization, ...(rules.value ?? {}) }));
const keep = (r: Partial<HoaOrganization>) => {
  rules.value = { ...(rules.value ?? {}), ...r };
};

// The fee field is added by scripts/add-payment-fee-fields.ts: until then the row has no such key and the card stays hidden.
const feeFieldExists = computed(() => props.organization.convenience_fee_payer !== undefined);

// Once Ways to pay is on, the fee payer and the instructions live there (docs/spec-payment-options.md §6.1).
// Off (503) or not answered, this form keeps them.
const { data: waysToPay } = useFetch<{ setup?: string }>("/api/org/money/ways-to-pay", {
  query: computed(() => ({ orgId: props.organization.id })),
  server: false,
  default: () => null as any,
});
const movedToWays = computed(() => !!waysToPay.value?.setup);
const feePayerOf = (org: HoaOrganization): "owner" | "community" => (org.convenience_fee_payer === "community" ? "community" : "owner");

// What each choice costs the association in a year (docs/spec-payout-clarity.md §7.3): the
// budget's estimator, read when the sheet opens. Loading or failed, the choices show no price.
const { data: estimate, execute: readEstimate } = useFetch<FeeEstimate>("/api/org/money/fee-estimate", {
  query: computed(() => ({ orgId: props.organization.id })),
  server: false,
  immediate: false,
  watch: false,
});
// With no dues and no year of payments there is nothing to price, and "$0" would mislead.
const priced = computed(() => (estimate.value && (estimate.value.duesYear > 0 || estimate.value.basis === "history") ? estimate.value : null));
const aYear = (cents: number) => `$${wholeDollarsUp(cents).toLocaleString("en-US")} a year`;
const ownerPrice = computed(() => (priced.value ? `The association still covers about ${aYear(priced.value.ownerPays)}: debit cards and small card payments.` : ""));
const communityPrice = computed(() => {
  const e = priced.value;
  if (!e) return "";
  const share = e.duesYear > 0 ? `, ${((e.communityPays / e.duesYear) * 100).toFixed(1)}% of dues` : "";
  const how = e.basis === "assumed" ? "if most owners pay by bank" : "at how your owners pay now";
  return `About ${aYear(e.communityPays)}${share}, ${how}.`;
});

// Form data. A saved 0 stays 0: the default fills only what was never saved.
const formOf = (org: HoaOrganization) => {
  const late = lateFeeSettingsOf(org);
  return {
    paymentInstructions: org.payment_instructions || "",
    lateFeeEnabled: late.enabled,
    lateFeeAmount: late.amount,
    lateFeeKind: late.kind,
    lateFeePercent: org.late_fee_percent == null ? "" : String(Number(org.late_fee_percent)),
    interestEnabled: !!org.interest_enabled,
    interestRate: org.interest_rate == null ? "" : String(Number(org.interest_rate)),
    applyOrder: asApplyOrder(org.allocation_order),
    lateFeeRepeat: late.repeat,
    lateFeeCap: late.cap == null ? "" : String(late.cap),
    gracePeriodDays: late.graceDays,
    returnedFee: org.returned_payment_fee == null ? "" : String(Number(org.returned_payment_fee)),
    feePayer: feePayerOf(org),
  };
};
const form = ref(formOf(onFile.value));

const capOf = (v: string | number | null | undefined): number | null => {
  const n = Number(v);
  return v === "" || v == null || !(n > 0) ? null : n;
};

const percentOf = (v: string | number | null | undefined): number | null => (v === "" || v == null ? null : Number(v));

const sentenceOf = (f: ReturnType<typeof formOf>) =>
  lateFeeSentence({
    amount: Number(f.lateFeeAmount) || 0,
    kind: f.lateFeeKind,
    percent: percentOf(f.lateFeePercent),
    repeat: f.lateFeeRepeat,
    cap: capOf(f.lateFeeCap),
    graceDays: Number(f.gracePeriodDays) || 0,
  });
const feeSentence = computed(() => sentenceOf(form.value));

const rateProblem = computed(() => {
  if (!form.value.interestEnabled) return "";
  const n = Number(form.value.interestRate);
  if (form.value.interestRate === "" || !(n > 0)) return "Enter a rate a year to charge interest.";
  return n > MAX_INTEREST_RATE ? `Interest can be at most ${MAX_INTEREST_RATE}% a year.` : "";
});

// The rows read what is on file; the sheet edits the form.
const saved = computed(() => formOf(onFile.value));
const instructionsSummary = computed(() => saved.value.paymentInstructions.trim() || "None yet");
const feePayerSummary = computed(() => (saved.value.feePayer === "community" ? "The association pays" : "The owner pays"));
const lateFeeSummary = computed(() => {
  const late = saved.value.lateFeeEnabled ? sentenceOf(saved.value) : "Late fees off.";
  return saved.value.interestEnabled ? `${late} Interest ${Number(saved.value.interestRate) || 0}% a year.` : saved.value.lateFeeEnabled ? late : "Off";
});

// A sheet opens on what is on file, so a cancelled edit never rides along with the next save.
function open(group: PaymentGroup) {
  form.value = formOf(onFile.value);
  sheet.value = group;
  if (group === "fee") void readEstimate();
}

// Check if form has changes
const hasChanges = computed(() => {
  const saved = formOf(onFile.value);
  return (Object.keys(saved) as (keyof typeof saved)[]).some((k) => {
    if (k === "feePayer" && !feeFieldExists.value) return false;
    return form.value[k] !== saved[k];
  });
});

// Hold off the silent background update while this form is dirty — a
// backgrounded client reloads itself, and that must never eat unsaved input.
useUnsavedWork().guardUnsaved(hasChanges);

// What is on file changed (the rules arrived, the page reread). A field the person
// changed in the open sheet keeps what they typed; the rest follow.
watch(onFile, (now, before) => {
  const next = formOf(now);
  const was = formOf(before);
  const typed = sheet.value ? Object.entries(form.value).filter(([k, v]) => v !== was[k as keyof typeof was]) : [];
  form.value = { ...next, ...Object.fromEntries(typed) };
});

// The preset sheet saved through the same route: fold in what it answered.
const applied = (r: Partial<HoaOrganization>) => {
  keep(r);
  emit("updated", { ...props.organization, ...r });
};

// Save changes
const saveChanges = async () => {
  if (!hasChanges.value || (sheet.value === "late" && rateProblem.value)) return;

  await saving.run(async () => {
    try {
      let next: HoaOrganization = props.organization;
      // The collection rules are written only through their route (audited, and refused while QuickBooks leads).
      if (sheet.value === "late") {
        const saved = await $fetch<Partial<HoaOrganization>>("/api/org/money/collection-rules", {
          method: "PATCH",
          body: {
            orgId: props.organization.id,
            late_fee_enabled: form.value.lateFeeEnabled,
            late_fee_amount: Number(form.value.lateFeeAmount) || 0,
            late_fee_kind: form.value.lateFeeKind,
            ...(form.value.lateFeeKind === "greater_of" ? { late_fee_percent: percentOf(form.value.lateFeePercent) } : {}),
            interest_enabled: form.value.interestEnabled,
            ...(form.value.interestEnabled ? { interest_rate: Number(form.value.interestRate) } : {}),
            allocation_order: form.value.applyOrder,
            late_fee_repeat: form.value.lateFeeRepeat,
            late_fee_cap: capOf(form.value.lateFeeCap),
            payment_grace_period_days: Number(form.value.gracePeriodDays) || 0,
            returned_payment_fee: capOf(form.value.returnedFee),
          },
        });
        keep(saved);
        next = { ...next, ...saved };
      } else {
        const updated = await updateOrganization(props.organization.id, {
          payment_instructions: form.value.paymentInstructions,
          ...(feeFieldExists.value ? { convenience_fee_payer: form.value.feePayer } : {}),
        });
        next = { ...next, ...updated };
      }

      emit("updated", next);
      sheet.value = null;
    } catch (error: any) {
      console.error("Failed to save payment settings:", error);
      toast.error(failureReason(error, "Failed to save payment settings"));
    }
  });
};
</script>

<style scoped>
.payment-settings__select {
  display: flex;
  height: 2.5rem;
  width: 100%;
  border-radius: var(--radius-md, 0.5rem);
  border: 1px solid var(--theme-border-primary);
  background: transparent;
  padding: 0 0.75rem;
  font: inherit;
  color: inherit;
}
</style>
