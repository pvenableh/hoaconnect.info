<!--
  PaymentCollectionRulesPresetSheet — Use Florida's Rules (docs/spec-payments-desk.md
  §19.6, §19.7, D-47). Condominium or homeowners' association, what will be set
  in words, and the two answers only the declaration gives: whether it allows a
  late fee, and whether it sets its own interest rate. Apply sends the preset to
  the collection-rules route; every value stays editable afterwards. A sheet
  wrapping AppBottomSheet.
-->
<script setup lang="ts">
import type { HoaOrganization } from "#core/types/directus";
import { toast } from "vue-sonner";
import { PRESETS, MAX_INTEREST_RATE, type CollectionPreset } from "#core/shared/billing/collection-rules";

const props = defineProps<{ organization: HoaOrganization; suggested?: CollectionPreset | null }>();
const open = defineModel<boolean>("open", { default: false });
const emit = defineEmits<{ applied: [rules: Partial<HoaOrganization>] }>();

const preset = ref<CollectionPreset>("fl_condo");
const lateFeeAllowed = ref(false);
const ownRate = ref(false);
const rate = ref("");
const saving = ref(false);

watch(
  () => open.value,
  (isOpen) => {
    if (!isOpen) return;
    const org = props.organization;
    preset.value = props.suggested ?? (org.collection_rules_preset === "fl_hoa" ? "fl_hoa" : "fl_condo");
    lateFeeAllowed.value = !!org.late_fee_enabled;
    const saved = Number(org.interest_rate);
    ownRate.value = !!org.interest_enabled && saved > 0 && saved !== PRESETS[preset.value].interest_rate;
    rate.value = ownRate.value ? String(saved) : "";
  },
  { immediate: true },
);

const values = computed(() => PRESETS[preset.value]);
const rules = computed(() => [
  `A late fee, when your documents allow one: the greater of $${values.value.late_fee_amount} or ${values.value.late_fee_percent}% of each late installment, once.`,
  `Simple interest at ${ownRate.value && Number(rate.value) > 0 ? Number(rate.value) : values.value.interest_rate}% a year on late dues and assessments.`,
  "Payments apply to interest, then late fees, then collection costs, then assessments.",
]);
const rateProblem = computed(() => {
  if (!ownRate.value) return "";
  const n = Number(rate.value);
  if (rate.value === "" || !(n > 0)) return "Enter your declaration's rate a year.";
  return n > MAX_INTEREST_RATE ? `Interest can be at most ${MAX_INTEREST_RATE}% a year.` : "";
});

async function apply() {
  if (saving.value || rateProblem.value) return;
  saving.value = true;
  try {
    const res = await $fetch<Partial<HoaOrganization>>("/api/org/money/collection-rules", {
      method: "PATCH",
      body: {
        orgId: props.organization.id,
        preset: preset.value,
        late_fee_enabled: lateFeeAllowed.value,
        ...(ownRate.value ? { interest_rate: Number(rate.value) } : {}),
      },
    });
    open.value = false;
    emit("applied", res);
  } catch (e: any) {
    toast.error(e?.data?.message || e?.message || "Could not apply these rules");
  } finally {
    saving.value = false;
  }
}
</script>

<template>
  <AppBottomSheet v-model:open="open" title="Florida's rules" size="md">
    <form id="florida-rules-form" class="space-y-4" novalidate data-testid="florida-rules" @submit.prevent="apply">
      <div class="space-y-2" role="radiogroup" aria-label="Kind of association">
        <label class="flex items-center gap-3 text-sm cursor-pointer">
          <input v-model="preset" type="radio" name="florida-kind" value="fl_condo" :disabled="saving" />
          <span>Condominium (§ 718.116)</span>
        </label>
        <label class="flex items-center gap-3 text-sm cursor-pointer">
          <input v-model="preset" type="radio" name="florida-kind" value="fl_hoa" :disabled="saving" />
          <span>Homeowners' association (§ 720.3085)</span>
        </label>
      </div>

      <ul class="list-disc space-y-1 pl-5 text-sm" data-testid="florida-values">
        <li v-for="r in rules" :key="r">{{ r }}</li>
      </ul>

      <div class="space-y-3 border-t pt-4">
        <label class="flex items-start gap-3 text-sm cursor-pointer">
          <input v-model="lateFeeAllowed" type="checkbox" class="mt-1" data-testid="florida-late-fee" :disabled="saving" />
          <span>Our declaration or bylaws allow an administrative late fee</span>
        </label>
        <label class="flex items-start gap-3 text-sm cursor-pointer">
          <input v-model="ownRate" type="checkbox" class="mt-1" data-testid="florida-own-rate" :disabled="saving" />
          <span>Our declaration sets its own interest rate</span>
        </label>
        <div v-if="ownRate" class="space-y-1.5">
          <Label for="florida-rate">Rate a year (%)</Label>
          <AppInput id="florida-rate" v-model="rate" type="number" inputmode="decimal" min="0" :max="MAX_INTEREST_RATE" step="0.01" :disabled="saving" />
          <p v-if="rateProblem" class="text-sm text-destructive">{{ rateProblem }}</p>
        </div>
      </div>

      <p class="type-meta">
        These follow Florida Statutes § 718.116(3) or § 720.3085(3). Check your declaration: its rate and its rules come first.
      </p>
    </form>
    <template #footer>
      <AppButton type="button" variant="ghost" @click="open = false">Cancel</AppButton>
      <AppButton type="submit" form="florida-rules-form" :disabled="saving || !!rateProblem" data-testid="florida-apply">
        {{ saving ? "Applying..." : "Apply" }}
      </AppButton>
    </template>
  </AppBottomSheet>
</template>
