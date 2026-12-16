<!--
  Organization › Subscription in the settings shape (docs/plan-ux-rollout.md
  W12.1, 2.9 Settings): the plan as grouped fields, add-ons as rows with their
  switches inline (each saves as it flips, as before), billing history, the
  payment method and cancelling as headed groups. The billing actions are the
  same controls as before, in the same state.
-->
<template>
  <div class="space-y-6 max-w-2xl" data-testid="subscription-settings">
    <!-- Current plan -->
    <section class="space-y-2" aria-labelledby="sub-plan">
      <h2 id="sub-plan" class="type-meta px-4">Current plan</h2>

      <!-- The transition grace window, said plainly and with its date. -->
      <div v-if="grace?.active" class="px-4 text-sm" data-testid="subscription-grace">
        <p class="font-medium t-text">{{ grace.headline }}</p>
        <p class="t-text-secondary">{{ grace.detail }}</p>
      </div>

      <AppGroupedList as="dl">
        <AppGroupedField label="Plan">
          <span class="font-medium">{{ planName }}</span>
          <span class="block type-meta">{{ planDescription }}</span>
        </AppGroupedField>
        <AppGroupedField label="Status">
          <AppBadge :variant="statusVariant" data-testid="subscription-card-status">{{ statusLabel }}</AppBadge>
        </AppGroupedField>
        <AppGroupedField v-if="!comped" label="Price" strong :value="`${formattedPrice} per ${billingCycle}`" />
        <AppGroupedField v-for="u in usageItems" :key="u.label" :label="u.label" :value="u.value" />
      </AppGroupedList>

      <p v-if="isTrialing" class="type-meta px-4" data-testid="subscription-trial">
        Your trial ends {{ trialEndsFormatted }}. Add a payment method to continue after your trial.
      </p>

      <div class="flex flex-wrap justify-between gap-2 px-4">
        <AppButton variant="outline" disabled>
          <Icon name="lucide:arrow-up-circle" class="h-4 w-4 mr-2" />
          Upgrade Plan
        </AppButton>
        <AppButton variant="ghost" disabled>
          Manage Billing
        </AppButton>
      </div>
    </section>

    <!-- Plan features -->
    <section v-if="planFeatures.length > 0" class="space-y-2" aria-labelledby="sub-features">
      <h2 id="sub-features" class="type-meta px-4">Plan features</h2>
      <AppGroupedList as="ul">
        <li v-for="(feature, index) in planFeatures" :key="index" class="subscription__row">
          <Icon name="lucide:check" class="h-4 w-4 shrink-0 text-success" />
          <span class="text-sm">{{ feature }}</span>
        </li>
      </AppGroupedList>
    </section>

    <!-- Add-ons -->
    <section class="space-y-2" aria-labelledby="sub-addons">
      <h2 id="sub-addons" class="type-meta px-4">Add-ons</h2>
      <AppGroupedList as="ul">
        <li
          v-for="addon in addons"
          :key="addon.key"
          class="subscription__row justify-between"
          :data-addon-row="addon.key"
        >
          <div class="min-w-0">
            <div class="flex flex-wrap items-center gap-2">
              <p class="type-card">{{ addon.name }}</p>
              <AppBadge variant="secondary">{{ addon.blurb }}</AppBadge>
            </div>
            <p class="type-meta mt-0.5">{{ addon.description }}</p>
            <p class="type-meta mt-0.5 tabular-nums">
              {{ billingCycle === "yearly" ? `$${addon.yearlyPrice}/yr` : `$${addon.monthlyPrice}/mo` }}
            </p>
          </div>
          <div class="flex items-center gap-2 shrink-0">
            <span v-if="saving.is(addon.key)" class="spinner-ios" aria-hidden="true" />
            <AppSwitch
              :model-value="saving.choice(addon.key, !!addonState[addon.key])"
              :disabled="saving.is(addon.key) || (addon.key === 'phone_voice' && !addonState.phone_line && !addonState.phone_voice)"
              :aria-label="addon.name"
              @update:model-value="(v: boolean) => toggleAddon(addon.key, v)"
            />
          </div>
        </li>
      </AppGroupedList>
      <p class="type-meta px-4">
        Optional extras billed with your plan. Add-ons require an active paid subscription; changes are prorated on
        your next invoice.
      </p>
    </section>

    <!-- Billing history -->
    <section class="space-y-2" aria-labelledby="sub-history">
      <h2 id="sub-history" class="type-meta px-4">Billing history</h2>
      <AppGroupedList
        empty
        empty-icon="lucide:receipt"
        empty-title="No billing history available"
        empty-description="Your invoices will appear here once you have an active subscription."
      />
    </section>

    <!-- Payment method -->
    <section class="space-y-2" aria-labelledby="sub-method">
      <h2 id="sub-method" class="type-meta px-4">Payment method</h2>
      <AppGroupedList :empty="!hasPaymentMethod" empty-icon="lucide:credit-card" empty-title="No payment method on file">
        <template #empty-actions>
          <AppButton disabled>
            <Icon name="lucide:plus" class="h-4 w-4 mr-2" />
            Add Payment Method
          </AppButton>
        </template>
        <div class="subscription__row justify-between">
          <div class="flex items-center gap-3">
            <Icon name="lucide:credit-card" class="h-6 w-6" />
            <div>
              <p class="type-card">**** **** **** {{ last4 }}</p>
              <p class="type-meta">Expires {{ expiryDate }}</p>
            </div>
          </div>
          <AppButton variant="outline" size="sm" disabled>
            Update
          </AppButton>
        </div>
      </AppGroupedList>
    </section>

    <!-- Cancel -->
    <section class="space-y-2" aria-labelledby="sub-cancel">
      <h2 id="sub-cancel" class="type-meta px-4">Cancel</h2>
      <AppGroupedList as="ul">
        <li class="subscription__row justify-between">
          <div class="min-w-0">
            <p class="type-card text-destructive">Cancel subscription</p>
            <p class="type-meta">You'll lose access at the end of your billing period.</p>
          </div>
          <AppButton variant="destructive" size="sm" disabled class="shrink-0">
            Cancel
          </AppButton>
        </li>
      </AppGroupedList>
    </section>
  </div>
</template>

<script setup lang="ts">
import { toast } from "vue-sonner";
import type { HoaOrganization, SubscriptionPlan } from "#core/types/directus";
import type { StorageMeter } from "#core/app/composables/useOrgStorage";
import { ADDON_LIST } from "#core/shared/billing/addons";
import { useConfirm } from "#core/app/composables/useConfirm";
import { describeGrace } from "#core/shared/transition/grace";
import { resolveEntitlement } from "#core/shared/utils/entitlement";
import { useStorageFormat } from "#core/app/composables/useStorageFormat";
import { failureReason } from "#core/shared/failure-reason";

const props = defineProps<{
  organization: HoaOrganization;
}>();

const storage = useOrgStorage();
const { formatFileSize } = useStorageFormat();

// ---- live storage usage meter ----
const meter = ref<StorageMeter | null>(null);
onMounted(async () => {
  try {
    meter.value = await storage.getMeter();
  } catch {
    /* best-effort */
  }
});
const storageUsedLabel = computed(() =>
  meter.value ? formatFileSize(meter.value.usedBytes) : "—"
);
const storageLimitLabel = computed(() => {
  if (!meter.value) return maxStorageGb.value ? `${maxStorageGb.value}GB` : null;
  if (meter.value.limitBytes == null) return "Unlimited";
  return formatFileSize(meter.value.limitBytes);
});

// ---- paid add-ons ----
const addons = ADDON_LIST;
const saving = useSaving({ rows: true });
const addonState = ref<Record<string, boolean>>({
  ...((props.organization as any).active_addons &&
  typeof (props.organization as any).active_addons === "object"
    ? (props.organization as any).active_addons
    : {}),
});
const { confirm } = useConfirm();
async function toggleAddon(key: string, next: boolean) {
  if (key === "phone_line" && !next) {
    const ok = await confirm({
      title: "Turn off the phone line?",
      body: "Callers stop reaching your number right away. The number is held for 30 days, and your menu and settings are kept. The Custom voice turns off with it.",
      confirmLabel: "Turn Off Phone Line",
      destructive: true,
    });
    if (!ok) return;
  }
  await saving.run(key, async () => {
    try {
      await storage.setAddon(key, next);
      // The voice goes with the line.
      addonState.value = { ...addonState.value, [key]: next, ...(key === "phone_line" && !next ? { phone_voice: false } : {}) };
      // Refresh the meter — the storage limit just changed.
      try {
        meter.value = await storage.getMeter();
      } catch {
        /* ignore */
      }
      toast.success(next ? "Add-on enabled" : "Add-on removed");
    } catch (e: any) {
      toast.error(failureReason(e, "Could not update add-on"));
    }
  }, { choice: next });
}

// Extract subscription plan details
const subscriptionPlan = computed(() => {
  if (typeof props.organization.subscription_plan === "object") {
    return props.organization.subscription_plan as SubscriptionPlan;
  }
  return null;
});

// The same resolution the Settings glance uses: a parent billing account's
// state wins, and a comped community reads as comped here too, not as a
// "Free Plan" on trial while the glance says Comped.
const ent = computed(() => resolveEntitlement(props.organization as any));
const comped = computed(() => ent.value.is_free_account);

// Plan info
const planName = computed(() => {
  if (comped.value) return "Comped";
  return subscriptionPlan.value?.name || "Free Plan";
});

const planDescription = computed(() => {
  if (comped.value) return "No subscription charges";
  return subscriptionPlan.value?.description || "Basic HOA management features";
});

const billingCycle = computed(() => {
  return props.organization.billing_cycle || "month";
});

const formattedPrice = computed(() => {
  const plan = subscriptionPlan.value;
  if (!plan) return "$0";

  const rawPrice = billingCycle.value === "yearly"
    ? plan.price_yearly
    : plan.price_monthly;

  if (!rawPrice || rawPrice === 0) return "Free";
  const price = typeof rawPrice === "string" ? parseFloat(rawPrice) : rawPrice;
  if (isNaN(price)) return "Free";
  return `$${price.toFixed(2)}`;
});

// Plan features (parsed from JSON)
const planFeatures = computed(() => {
  const features = subscriptionPlan.value?.features;
  if (!features) return [];
  if (typeof features === "string") {
    try {
      return JSON.parse(features);
    } catch {
      return [];
    }
  }
  return Array.isArray(features) ? features : [];
});

// Plan limits
const maxMembers = computed(() => subscriptionPlan.value?.max_members);
const maxDocuments = computed(() => subscriptionPlan.value?.max_documents);
const maxStorageGb = computed(() => subscriptionPlan.value?.max_storage_gb);

// Status
// A community in its transition grace window reads as "Canceled" on this card
// while everything on the page still works — accurate about the subscription,
// misleading about the community. The grace badge takes precedence and carries
// the date, because the date is the only thing on this screen the board can
// still act on.
const grace = computed(() => describeGrace((props.organization as any).grace_ends_at));
const inGrace = computed(() => grace.value?.active === true);

const statusLabel = computed(() => {
  if (comped.value) return "Comped";
  if (inGrace.value) return grace.value!.badge;
  switch (ent.value.subscription_status) {
    case "active":
      return "Active";
    case "trial":
      return "Trial";
    case "canceled":
      return "Canceled";
    case "expired":
      return "Expired";
    default:
      return "Unknown";
  }
});

const statusVariant = computed(() => {
  if (comped.value) return "default";
  if (inGrace.value) return "secondary";
  switch (ent.value.subscription_status) {
    case "active":
      return "default";
    case "trial":
      return "secondary";
    case "canceled":
    case "expired":
      return "destructive";
    default:
      return "outline";
  }
});

const isTrialing = computed(() => !comped.value && ent.value.subscription_status === "trial");

const trialEndsFormatted = computed(() => {
  if (!ent.value.trial_ends_at) return "soon";
  const date = new Date(ent.value.trial_ends_at);
  return date.toLocaleDateString("en-US", {
    month: "long",
    day: "numeric",
    year: "numeric",
  });
});

// Payment method (placeholder - would come from Stripe)
const hasPaymentMethod = computed(() => false);
const last4 = computed(() => "");
const expiryDate = computed(() => "");

const usageItems = computed(() => [
  {
    label: "Members",
    value: `${props.organization.member_count || 0}${maxMembers.value ? ` / ${maxMembers.value}` : ""}`,
  },
  { label: "Documents", value: `-${maxDocuments.value ? ` / ${maxDocuments.value}` : ""}` },
  {
    label: "Storage",
    value: `${storageUsedLabel.value}${storageLimitLabel.value ? ` / ${storageLimitLabel.value}` : ""}`,
  },
]);
</script>

<style scoped>
.subscription__row {
  display: flex;
  align-items: center;
  gap: 0.75rem;
  padding: 0.75rem calc(var(--card-inset) + 0.375rem);
}
</style>
