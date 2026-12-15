<template>
  <section class="space-y-3">
    <div class="space-y-1">
      <h2 class="type-section flex items-center gap-2">
        <Icon name="lucide:banknote" class="h-5 w-5" />
        Payouts (Stripe Connect)
        <PaymentStripeModeBadge class="ml-auto" :test-mode="paymentsTestMode" />
      </h2>
      <p class="type-meta">
        Connect a Stripe account so resident dues are deposited directly into
        your association's bank. A {{ feePercentLabel }} platform fee applies to
        each dues payment.
      </p>
    </div>

    <!-- Status row -->
    <AppGroupedList>
      <div class="flex items-center justify-between gap-4 px-4 py-3">
        <div class="flex items-center gap-3 min-w-0">
          <div
            class="w-10 h-10 shrink-0 rounded-full flex items-center justify-center"
            :class="statusVisual.bg"
          >
            <Icon :name="statusVisual.icon" class="h-5 w-5" :class="statusVisual.text" />
          </div>
          <div class="min-w-0">
            <p class="type-card">{{ statusVisual.label }}</p>
            <p class="type-meta">{{ statusVisual.hint }}</p>
          </div>
        </div>

        <div v-if="status === 'active'" class="flex flex-col items-end gap-1 text-xs shrink-0">
          <span class="inline-flex items-center gap-1 text-green-600">
            <Icon name="lucide:check" class="h-3.5 w-3.5" /> Charges enabled
          </span>
          <span class="inline-flex items-center gap-1 text-green-600">
            <Icon name="lucide:check" class="h-3.5 w-3.5" /> Payouts enabled
          </span>
        </div>
      </div>
    </AppGroupedList>

    <!-- CTA -->
    <div class="flex justify-end">
      <AppButton
        v-if="status !== 'active'"
        :saving="saving.is()"
        saving-label="Opening Stripe…"
        @click="startOnboarding"
      >
        {{ ctaLabel }}
      </AppButton>
      <AppButton
        v-else
        variant="outline"
        :saving="saving.is()"
        saving-label="Opening Stripe…"
        @click="startOnboarding"
      >
        Manage account
      </AppButton>
    </div>
  </section>
</template>

<script setup lang="ts">
import type { HoaOrganization } from "#core/types/directus";
import { toast } from "vue-sonner";
import { failureReason } from "#core/shared/failure-reason";

const props = defineProps<{
  organization: HoaOrganization;
}>();

const emit = defineEmits<{
  refresh: [];
}>();

const config = useRuntimeConfig();
const route = useRoute();

const saving = useSaving();

/**
 * Setting the address returns at once, while the page stays up for a second or
 * two more: the button stays pressed until the browser leaves. Back can bring
 * this same page out of the browser's cache, and a Stripe that never answers
 * must not hold it for good.
 */
const leaving = () =>
  new Promise<void>((done) => {
    window.addEventListener("pageshow", () => done(), { once: true });
    setTimeout(done, 20_000);
  });

// Connect fields are added by scripts/add-connect-fields.ts; until
// `pnpm generate:types` is run they aren't on the HoaOrganization type, so we
// read them through a loose accessor.
// The community's own Stripe mode (spec-payments-exact §7): a test community onboards a test account.
const { testMode: paymentsTestMode } = usePaymentsMode(() => (props.organization as { id?: string } | null)?.id ?? null);
const org = computed(() => props.organization as HoaOrganization & {
  stripe_connect_account_id?: string | null;
  connect_onboarding_status?: "none" | "pending" | "restricted" | "active" | null;
  connect_charges_enabled?: boolean | null;
  connect_payouts_enabled?: boolean | null;
});

const status = computed(
  () => org.value.connect_onboarding_status || "none"
);

const feePercentLabel = computed(() => {
  const pct = parseFloat((config.public as any).stripeConnectFeePercent ?? "2");
  return `${Number.isFinite(pct) ? pct : 2}%`;
});

const statusVisual = computed(() => {
  switch (status.value) {
    case "active":
      return {
        label: "Connected",
        hint: "Your association is receiving payouts.",
        icon: "lucide:check-circle-2",
        bg: "bg-green-100",
        text: "text-green-600",
      };
    case "pending":
      return {
        label: "Onboarding in progress",
        hint: "Finish the Stripe steps to start receiving payouts.",
        icon: "lucide:clock",
        bg: "bg-amber-100",
        text: "text-amber-600",
      };
    case "restricted":
      return {
        label: "Action required",
        hint: "Stripe needs more information before enabling payouts.",
        icon: "lucide:alert-triangle",
        bg: "bg-red-100",
        text: "text-red-600",
      };
    default:
      return {
        label: "Not connected",
        hint: "Set up payouts to collect dues into your own bank.",
        icon: "lucide:link",
        // The neutral member of a status map — the one case that is not a
        // colour with a meaning, so it takes the theme's own quiet surface.
        bg: "t-bg-subtle",
        text: "t-text-muted",
      };
  }
});

const ctaLabel = computed(() =>
  status.value === "none" ? "Set up payouts" : "Continue onboarding"
);

const startOnboarding = () => saving.run(async () => {
  try {
    // Ensure a connected account exists (idempotent on the server).
    if (!org.value.stripe_connect_account_id) {
      await $fetch("/api/stripe/connect/account", {
        method: "POST",
        body: {
          organizationId: props.organization.id,
          email: (props.organization as any).email || undefined,
        },
      });
    }

    // Generate an onboarding/management link and redirect to Stripe.
    const { url } = await $fetch<{ url: string }>(
      "/api/stripe/connect/account-link",
      {
        method: "POST",
        body: {
          organizationId: props.organization.id,
          returnPath: `${route.path}?connect=return`,
          refreshPath: `${route.path}?connect=refresh`,
        },
      }
    );

    if (url) {
      window.location.href = url;
      await leaving();
    } else {
      throw new Error("No onboarding link returned");
    }
  } catch (error: any) {
    console.error("Connect onboarding failed:", error);
    toast.error(failureReason(error, "Could not start Stripe onboarding"));
  }
});

// When Stripe redirects back, prompt a refresh of the org so the synced status
// shows. The account.updated webhook does the actual status sync.
onMounted(() => {
  const flag = route.query.connect;
  if (flag === "return") {
    toast.success("Returned from Stripe. Updating payout status…");
    emit("refresh");
  } else if (flag === "refresh") {
    toast.info("Onboarding link expired — please try again.");
  }
});
</script>
