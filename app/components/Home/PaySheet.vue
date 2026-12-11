<script setup lang="ts">
/**
 * HomePaySheet — pay one charge from the home without leaving it
 * (docs/plan-unified-experience.md §5, owner "Pay sheet"). The same
 * `PaymentMethods` the payments page opens in its dialog, in a bottom sheet.
 * Stripe confirms by webhook, so `paid` asks the home to read again shortly.
 */
import type { PaymentRequest } from "#core/types/directus";
import { ON_ITS_WAY_LABEL } from "#core/shared/billing/pending-payments";

const props = defineProps<{ chargeId: string | null }>();
const emit = defineEmits<{ close: []; paid: [] }>();

const { user } = useDirectusAuth();
// The community in view (useSelectedOrg keeps it in this state).
const orgId = useState<string | null>("selectedOrgId");
type OwnCharge = PaymentRequest & { credit_covers?: number | null; payable?: boolean; on_its_way?: boolean };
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
// Where Stripe sends the browser back to when a method needs a redirect: an
// absolute address on this community's own Payments page.
const route = useRoute();
const { activeHoa } = useActiveHoa();
const returnUrl = computed(() => {
  const slug = (route.params.slug as string | undefined) ?? (activeHoa.value as { slug?: string } | null)?.slug;
  const path = slug ? `/${slug}/payments` : "/payments";
  return `${import.meta.client ? window.location.origin : ""}${path}?payment_success=true`;
});
</script>

<template>
  <AppBottomSheet
    :open="!!chargeId"
    :title="charge?.title ?? 'Pay'"
    :description="charge ? (covered > 0 ? `${money(amount)} due after ${money(covered)} credit` : `${money(amount)} due`) : undefined"
    @update:open="(v: boolean) => !v && emit('close')"
  >
    <div data-testid="home-pay-sheet">
      <PaymentTestModeBand :org-id="orgId" class="mb-3" />
      <p v-if="failed" class="text-sm t-text-muted">That charge could not be loaded. Try the Payments page.</p>
      <div v-else-if="!charge" class="flex justify-center py-8"><div class="spinner-ios" /></div>
      <!-- QuickBooks leads, or the charge is a QuickBooks copy: nothing is paid online (spec-quickbooks.md Decided 3, 12). -->
      <p v-else-if="charge.payable === false" class="text-sm t-text-muted" data-testid="pay-sheet-not-online">
        Your community takes payments through QuickBooks. Pay as your QuickBooks invoice says; your balance here updates after it syncs.
      </p>
      <!-- A bank payment on this charge is still clearing (spec-payments-exact §3): no second payment. -->
      <p v-else-if="charge.on_its_way" class="text-sm t-text-muted" data-testid="pay-sheet-on-its-way">
        {{ ON_ITS_WAY_LABEL }}: your bank payment is clearing. It usually takes a few business days.
      </p>
      <p v-else-if="amount <= 0" class="text-sm t-text-muted" data-testid="pay-sheet-credit-covers">
        Your credit of {{ money(covered) }} covers this charge. It is applied at the next billing run; nothing to pay.
      </p>
      <p v-else-if="demo" class="text-sm t-text-secondary" data-testid="pay-sheet-demo">
        Payments are disabled in the demo. In your community, this is where you pay {{ money(amount) }} by bank account or card.
      </p>
      <PaymentMethods
        v-else
        :key="charge.id"
        :email="user?.email || ''"
        :organization-id="String(charge.organization || orgId)"
        :charge-ids="[String(charge.id)]"
        :member-id="charge.member ? String(charge.member) : null"
        :description="charge.title"
        :heading="false"
        :return-url="returnUrl"
        @success="emit('paid')"
        @done="emit('close')"
      />
    </div>
  </AppBottomSheet>
</template>
