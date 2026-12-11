<script setup lang="ts">
/**
 * HomePaySheet — pay one charge from the home without leaving it
 * (docs/plan-unified-experience.md §5, owner "Pay sheet"). The same
 * `PaymentMethods` the payments page opens in its dialog, in a bottom sheet.
 * Stripe confirms by webhook, so `paid` asks the home to read again shortly.
 */
import type { PaymentRequest } from "#core/types/directus";

const props = defineProps<{ chargeId: string | null }>();
const emit = defineEmits<{ close: []; paid: [] }>();

const { user } = useDirectusAuth();
// The community in view (useSelectedOrg keeps it in this state).
const orgId = useState<string | null>("selectedOrgId");
type OwnCharge = PaymentRequest & { credit_covers?: number | null; payable?: boolean };
const charge = ref<OwnCharge | null>(null);
const failed = ref(false);
/** The demo community takes no payments; the sheet says so rather than asking Stripe. */
const demo = ref(false);

// The caller's own charges come from GET /api/org/money/my-charges, which also
// says how much of each the member's held credit will pay (credit_covers):
// the Pay amount nets it, so credit is never paid for twice.
watch(
  () => props.chargeId,
  async (id) => {
    charge.value = null;
    failed.value = false;
    demo.value = false;
    if (!id) return;
    try {
      if (!orgId.value) throw new Error("No community selected");
      const res = await $fetch<{ charges: OwnCharge[]; demo?: boolean }>("/api/org/money/my-charges", { query: { orgId: orgId.value } });
      demo.value = res.demo === true;
      const found = (res.charges ?? []).find((c) => String(c.id) === String(id)) ?? null;
      if (!found) throw new Error("Not found");
      charge.value = found;
    } catch {
      failed.value = true;
    }
  },
  { immediate: true },
);

// Directus returns decimals as strings ("250.00"); PaymentMethods takes a number.
const remaining = computed(() => Number(charge.value?.amount_remaining ?? charge.value?.amount ?? 0));
const covered = computed(() => Math.min(remaining.value, Number(charge.value?.credit_covers ?? 0)));
const amount = computed(() => Math.max(0, Math.round((remaining.value - covered.value) * 100) / 100));
const money = (v: number) => new Intl.NumberFormat("en-US", { style: "currency", currency: "USD" }).format(v || 0);
const onPaid = () => {
  emit("paid");
  emit("close");
};
</script>

<template>
  <AppBottomSheet
    :open="!!chargeId"
    :title="charge?.title ?? 'Pay'"
    :description="charge ? (covered > 0 ? `${money(amount)} due after ${money(covered)} credit` : `${money(amount)} due`) : undefined"
    @update:open="(v: boolean) => !v && emit('close')"
  >
    <div data-testid="home-pay-sheet">
      <p v-if="failed" class="text-sm t-text-muted">That charge could not be loaded. Try the Payments page.</p>
      <div v-else-if="!charge" class="flex justify-center py-8"><div class="spinner-ios" /></div>
      <!-- QuickBooks leads, or the charge is a QuickBooks copy: nothing is paid online (spec-quickbooks.md Decided 3, 12). -->
      <p v-else-if="charge.payable === false" class="text-sm t-text-muted" data-testid="pay-sheet-not-online">
        Your community takes payments through QuickBooks. Pay as your QuickBooks invoice says; your balance here updates after it syncs.
      </p>
      <p v-else-if="amount <= 0" class="text-sm t-text-muted" data-testid="pay-sheet-credit-covers">
        Your credit of {{ money(covered) }} covers this charge. It is applied at the next billing run; nothing to pay.
      </p>
      <p v-else-if="demo" class="text-sm t-text-secondary" data-testid="pay-sheet-demo">
        Payments are disabled in the demo. In your community, this is where you pay {{ money(amount) }} by bank account or card.
      </p>
      <PaymentMethods
        v-else
        :email="user?.email || ''"
        :amount="amount"
        :heading="false"
        :metadata="{
          organizationId: charge.organization,
          memberId: charge.member,
          paymentRequestId: charge.id,
          description: charge.title,
          routeDuesToConnect: true,
        }"
        return-url="/payments?payment_success=true"
        @success="onPaid"
      />
    </div>
  </AppBottomSheet>
</template>
