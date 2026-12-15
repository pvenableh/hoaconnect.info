<script setup lang="ts">
import { toast } from "vue-sonner";
import { failureReason } from "#core/shared/failure-reason";
// Agency dashboard (docs/plan-agency-multi-property-billing.md §8): properties +
// seat usage, payment method / invoices (Stripe Customer Portal), add-property,
// detach, manual seat-sync, and the initial subscribe flow. Access is gated by
// the overview endpoint (viewer+); manage actions require owner/billing_admin.
definePageMeta({ middleware: ["auth"], layout: "auth" });

const route = useRoute();
const accountId = computed(() => String(route.params.accountId));
// Carries the sign-in when the page is drawn on the server; plain $fetch doesn't,
// so opening or refreshing the page would be refused.
const requestFetch = useRequestFetch();
const { user } = useDirectusAuth();
const { accounts: billingAccounts } = useBillingMemberships();
const { confirm, alert } = useConfirm();

const myRole = computed(
  () => billingAccounts.value.find((a) => a.id === accountId.value)?.role ?? null
);
const canManage = computed(
  () => myRole.value === "owner" || myRole.value === "billing_admin"
);

const { data, pending: reading, error, refresh } = await useAsyncData(
  `billing-overview-${accountId.value}`,
  () => requestFetch("/api/billing-account/overview", { query: { accountId: accountId.value } }),
  { watch: [accountId] }
);

// Only the first read: an answer must not swap the page for "Loading…".
const pending = useFirstLoad(reading, () => accountId.value);

const account = computed(() => (data.value as any)?.account ?? null);
const properties = computed(() => (data.value as any)?.properties ?? []);
const members = computed(() => (data.value as any)?.members ?? []);
const stripeInfo = computed(() => (data.value as any)?.stripe ?? null);
const seatsActive = computed(() => (data.value as any)?.seatsActive ?? 0);

const saving = useSaving();
const showAdd = ref(false);
const showSubscribe = ref(false);
const newProp = reactive({
  name: "",
  slug: "",
  street_address: "",
  city: "",
  state: "",
  zip: "",
  // The community's own administrator. Required by the API — see the
  // board-admin guarantee in add-property.post.ts. An agency that creates a
  // property and keeps the only admin seat has created a community that cannot
  // leave, and every later fix for that has to go through the manager.
  boardAdminFirstName: "",
  boardAdminLastName: "",
  boardAdminEmail: "",
});
const canCreateProperty = computed(
  () =>
    !!newProp.name &&
    !!newProp.slug &&
    !!newProp.boardAdminFirstName &&
    !!newProp.boardAdminLastName &&
    !!newProp.boardAdminEmail
);

/** What the last detach did, so the grace date is visible rather than implied. */
const lastDetach = ref<{ name: string; graceEndsAt: string | null } | null>(null);

const config = useRuntimeConfig();
const agencyPrices = {
  monthly: config.public.agencyPriceIdMonthly as string | undefined,
  yearly: config.public.agencyPriceIdYearly as string | undefined,
};
const canSetUpBilling = !!(agencyPrices.monthly || agencyPrices.yearly);

const statusColor = (s: string | null | undefined) =>
  ({ active: "bg-green-500", trial: "bg-blue-500", past_due: "bg-amber-500", expired: "bg-red-500", canceled: "bg-[var(--theme-text-muted)]" }[s || ""] || "bg-[var(--theme-text-muted)]");

const fmtDate = (iso: string | null | undefined) =>
  iso ? new Date(iso).toLocaleDateString(undefined, { month: "short", day: "numeric", year: "numeric" }) : "—";
const fmtMoney = (n: number, currency = "usd") =>
  new Intl.NumberFormat("en-US", { style: "currency", currency: currency.toUpperCase() }).format(n);

// The detach column only exists for someone who can actually detach, so the
// column list is computed rather than a static array with a hidden cell.
const propertyColumns = computed(() => [
  { key: "name", label: "Property", sortable: true },
  { key: "status", label: "Status", sortable: true, hideOnMobile: true },
  { key: "member_count", label: "Members", sortable: true, hideOnMobile: true },
  ...(canManage.value ? [{ key: "actions", label: "", align: "right" as const }] : []),
]);

async function syncSeats() {
  await saving.run("seats", async () => {
    try {
      await $fetch("/api/stripe/billing-account/sync-seats", { method: "POST", body: { accountId: accountId.value } });
      await refresh();
    } catch (e: any) {
      toast.error(failureReason(e, "Failed to sync seats"));
    }
  });
}

async function openPortal() {
  await saving.run("portal", async () => {
    try {
      const { url } = await $fetch<{ url: string }>("/api/stripe/billing-account/portal", {
        method: "POST",
        body: { accountId: accountId.value },
      });
      window.location.href = url;
    } catch (e: any) {
      toast.error(failureReason(e, "Could not open billing portal"));
    }
  });
}

async function addProperty() {
  if (!canCreateProperty.value) return;
  await saving.run("add", async () => {
    try {
      const { name, slug, street_address, city, state, zip } = newProp;
      const res: any = await $fetch("/api/billing-account/add-property", {
        method: "POST",
        body: {
          accountId: accountId.value,
          name,
          slug,
          street_address,
          city,
          state,
          zip,
          boardAdmin: {
            firstName: newProp.boardAdminFirstName,
            lastName: newProp.boardAdminLastName,
            email: newProp.boardAdminEmail,
          },
        },
      });
      showAdd.value = false;
      // The property exists either way; a failed invitation is worth saying out
      // loud, because the guarantee it provides is the point of the field.
      if (res?.boardAdminInvite && res.boardAdminInvite.sent === false) {
        await alert({
          title: `${name} was created, but the administrator invitation to ${res.boardAdminInvite.email} could not be sent.`,
          body:
            `Invite them from the property's Members page — until someone from the community holds an admin seat, ` +
            `the community cannot take its account back.`,
        });
      }
      Object.assign(newProp, {
        name: "",
        slug: "",
        street_address: "",
        city: "",
        state: "",
        zip: "",
        boardAdminFirstName: "",
        boardAdminLastName: "",
        boardAdminEmail: "",
      });
      await refresh();
    } catch (e: any) {
      toast.error(failureReason(e, "Failed to add property"));
    }
  });
}

/**
 * Detach is a BILLING change, not an offboarding — and since Phase 4 it is also
 * not a cliff. The old copy here ("it will revert to self-billed and need its
 * own subscription") described the old behaviour, where the org's status went
 * straight to expired and the board was locked out of an account they still
 * had to run. It now opens a 60-day grace window instead, and nobody's access
 * is touched. Saying so is the difference between an agency that detaches a
 * property cleanly and one that avoids the button.
 */
async function detach(orgId: string, name: string) {
  if (
    !(await confirm({
      title: `Remove "${name}" from this billing account?`,
      body:
        `It stops being billed through this account and your seat count goes down. ` +
        `Nobody loses access — your managers keep working on it. ` +
        `The community keeps running for 60 days while it sorts out its own subscription. ` +
        `To actually hand a community over — revoke a manager's access and promote a board member — ` +
        `use the transition wizard in that community's Settings → Vendors & management.`,
      confirmLabel: "Remove",
      destructive: true,
    }))
  )
    return;
  await saving.run(`detach:${orgId}`, async () => {
    try {
      const res: any = await $fetch("/api/billing-account/detach-org", {
        method: "POST",
        body: { orgId },
      });
      lastDetach.value = { name, graceEndsAt: res?.graceEndsAt ?? null };
      await refresh();
    } catch (e: any) {
      toast.error(failureReason(e, "Failed to detach property"));
    }
  });
}

/** Paid here, and waiting for Stripe's word to reach the account (seconds, or days for a bank). */
const paid = ref(route.query.redirect_status === "succeeded");

async function onSubscribed() {
  showSubscribe.value = false;
  paid.value = true;
  await refresh();
}
</script>

<template>
  <div class="mx-auto max-w-4xl px-4 py-8">
    <div v-if="pending" class="py-16 text-center t-text-muted">Loading…</div>

    <div v-else-if="error || !account" class="py-16 text-center">
      <p class="t-text-secondary">You don’t have access to this billing account, or it doesn’t exist.</p>
      <NuxtLink to="/dashboard" class="mt-3 inline-block text-sm text-blue-600">← Back to dashboard</NuxtLink>
    </div>

    <template v-else>
      <!-- Header -->
      <!-- allow-page-eyebrow: agency billing sits outside any community -->
      <AppPageHeader eyebrow="Agency billing" :title="account.name">
        <template #meta>
          <span :class="['inline-block h-2.5 w-2.5 rounded-full', statusColor(account.subscription_status)]" />
          <span class="type-meta capitalize">
            {{ account.subscription_status }}
            <template v-if="account.subscription_status === 'trial' && account.trial_ends_at">
              · trial ends {{ fmtDate(account.trial_ends_at) }}
            </template>
            <template v-if="account.is_free_account"> · comped</template>
          </span>
        </template>
        <template #actions>
          <span class="rounded-md t-bg-subtle px-3 py-1.5 text-sm t-text-secondary">
            <strong>{{ seatsActive }}</strong> active /
            <strong>{{ account.seats_purchased }}</strong> seats
          </span>
        </template>
      </AppPageHeader>

      <!-- Paid, but the webhook hasn't landed: no invitation to pay again. -->
      <div v-if="paid && account.needsSubscription" class="mt-6 rounded-lg border border-blue-200 bg-blue-50 p-4 text-sm text-blue-900" role="status" data-testid="billing-paid">
        Your payment went through to Stripe. The subscription shows here once Stripe confirms it, usually within a minute.
        <AppButton variant="link" size="sm" class="px-1" @click="refresh()">Check again</AppButton>
      </div>
      <!-- Subscribe prompt (no live subscription, not comped) -->
      <div v-else-if="canManage && account.needsSubscription && !account.is_free_account" class="mt-6 rounded-lg border border-amber-200 bg-amber-50 p-4">
        <div class="flex items-center justify-between gap-3">
          <p class="text-sm text-amber-800">No active subscription — properties under this account are not entitled until you subscribe.</p>
          <AppButton
            v-if="canSetUpBilling"
            size="sm"
            class="shrink-0"
            @click="showSubscribe = !showSubscribe"
          >
            {{ showSubscribe ? "Cancel" : "Set up billing" }}
          </AppButton>
          <span v-else class="shrink-0 text-xs text-amber-700">Set STRIPE_AGENCY_PRICE_ID_* to enable</span>
        </div>
        <div v-if="showSubscribe && canSetUpBilling" class="mt-4 border-t border-amber-200 pt-4">
          <BillingAccountSubscribe
            :account-id="accountId"
            :prices="agencyPrices"
            :billing-cycle="account.billing_cycle"
            :email="user?.email || ''"
            :name="account.name"
            @success="onSubscribed"
          />
        </div>
      </div>

      <!-- Properties -->
      <section class="mt-8">
        <div class="mb-2 flex items-center justify-between">
          <h2 class="text-sm font-semibold uppercase tracking-wide t-text-muted">Properties</h2>
          <div class="flex items-center gap-2">
            <button v-if="canManage" :disabled="saving.active.value" :aria-busy="saving.is('seats') || undefined" class="text-sm text-blue-600 disabled:opacity-50" @click="syncSeats">{{ saving.is("seats") ? "Syncing…" : "Sync seats" }}</button>
            <AppButton v-if="canManage" size="sm" :disabled="saving.active.value" @click="showAdd = !showAdd">+ Add property</AppButton>
          </div>
        </div>

        <!-- Add property form -->
        <div v-if="showAdd && canManage" :ref="saving.root" class="mb-3 rounded-lg border t-bg-subtle p-4">
          <div class="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <input v-model="newProp.name" placeholder="Property name" class="rounded-md border px-3 py-2 text-sm" />
            <input v-model="newProp.slug" placeholder="slug (lowercase-hyphenated)" class="rounded-md border px-3 py-2 text-sm" />
            <input v-model="newProp.street_address" placeholder="Street address" class="rounded-md border px-3 py-2 text-sm" />
            <input v-model="newProp.city" placeholder="City" class="rounded-md border px-3 py-2 text-sm" />
            <input v-model="newProp.state" placeholder="State" class="rounded-md border px-3 py-2 text-sm" />
            <input v-model="newProp.zip" placeholder="ZIP" class="rounded-md border px-3 py-2 text-sm" />
          </div>

          <div class="mt-4 rounded-md border t-border bg-white p-3">
            <p class="text-sm font-medium t-text">Who runs this community's account?</p>
            <p class="mt-0.5 text-xs t-text-muted">
              Someone from the community — a board member, not your staff. They're invited as an
              administrator alongside you. This is what lets the community take its own account back
              later without going through you, and it's required.
            </p>
            <div class="mt-3 grid grid-cols-1 gap-3 sm:grid-cols-3">
              <input v-model="newProp.boardAdminFirstName" placeholder="First name" class="rounded-md border px-3 py-2 text-sm" />
              <input v-model="newProp.boardAdminLastName" placeholder="Last name" class="rounded-md border px-3 py-2 text-sm" />
              <input v-model="newProp.boardAdminEmail" type="email" placeholder="board@community.org" class="rounded-md border px-3 py-2 text-sm" />
            </div>
          </div>

          <div class="mt-3 flex justify-end gap-2">
            <button class="text-sm t-text-muted" @click="showAdd = false">Cancel</button>
            <AppButton size="sm" :saving="saving.is('add')" saving-label="Creating…" :disabled="saving.active.value || !canCreateProperty" @click="addProperty">Create property</AppButton>
          </div>
        </div>

        <div v-if="lastDetach" class="mb-3 rounded-lg border border-blue-200 bg-blue-50 p-4 text-sm text-blue-900">
          <p class="font-medium">{{ lastDetach.name }} is no longer billed through this account.</p>
          <p v-if="lastDetach.graceEndsAt">
            Nobody lost access, and the community keeps running until
            {{ fmtDate(lastDetach.graceEndsAt) }} while it sets up its own subscription.
          </p>
          <p v-else>Nobody lost access. The community keeps running.</p>
        </div>

        <div class="overflow-hidden rounded-lg border px-2 pb-2">
          <AppDataTable
            :columns="propertyColumns"
            :rows="properties"
            empty-title="No properties attached yet"
            empty-description="Attach a community and its subscription bills through this account."
            empty-icon="lucide:building-2"
          >
            <template #cell-name="{ row }">
              <NuxtLink :to="`/${row.slug}`" class="font-medium t-text hover:t-text-accent">{{ row.name }}</NuxtLink>
              <span class="ml-1 text-xs t-text-muted">/{{ row.slug }}</span>
            </template>
            <template #cell-status="{ value }">
              <span class="capitalize">{{ value }}</span>
            </template>
            <template #cell-member_count="{ value }">{{ value ?? "—" }}</template>
            <template #cell-actions="{ row }">
              <AppButton variant="ghost" size="sm" :saving="saving.is(`detach:${row.id}`)" saving-label="Detaching…" :disabled="saving.active.value" class="text-destructive" @click="detach(row.id, row.name)">
                Detach
              </AppButton>
            </template>
          </AppDataTable>
        </div>
      </section>

      <!-- Billing -->
      <section class="mt-8 grid grid-cols-1 gap-6 sm:grid-cols-2">
        <div class="rounded-lg border p-4">
          <h2 class="mb-2 text-sm font-semibold uppercase tracking-wide t-text-muted">Payment method</h2>
          <p v-if="stripeInfo?.paymentMethod" class="text-sm t-text-secondary">
            <span class="capitalize">{{ stripeInfo.paymentMethod.brand || stripeInfo.paymentMethod.type }}</span>
            •••• {{ stripeInfo.paymentMethod.last4 }}
            <span v-if="stripeInfo.paymentMethod.exp_month" class="t-text-muted">
              (exp {{ stripeInfo.paymentMethod.exp_month }}/{{ stripeInfo.paymentMethod.exp_year }})
            </span>
          </p>
          <p v-else class="text-sm t-text-muted">No payment method on file.</p>
          <button v-if="canManage && account.hasSubscription" :disabled="saving.active.value" :aria-busy="saving.is('portal') || undefined" class="mt-3 rounded-md border px-3 py-1.5 text-sm hover:t-bg-subtle disabled:opacity-50" @click="openPortal">
            Manage payment &amp; invoices →
          </button>
        </div>

        <div class="rounded-lg border p-4">
          <h2 class="mb-2 text-sm font-semibold uppercase tracking-wide t-text-muted">Recent invoices</h2>
          <ul v-if="stripeInfo?.invoices?.length" class="space-y-1.5 text-sm">
            <li v-for="inv in stripeInfo.invoices.slice(0, 6)" :key="inv.id" class="flex items-center justify-between">
              <a :href="inv.hosted_invoice_url" target="_blank" rel="noopener" class="text-blue-600 hover:underline">
                {{ fmtDate(inv.created) }}
              </a>
              <span class="t-text-secondary">{{ fmtMoney(inv.total, inv.currency) }}</span>
              <span class="text-xs capitalize t-text-muted">{{ inv.status }}</span>
            </li>
          </ul>
          <p v-else class="text-sm t-text-muted">No invoices yet.</p>
          <p v-if="stripeInfo?.upcoming" class="mt-2 text-xs t-text-muted">
            Next: {{ fmtMoney(stripeInfo.upcoming.total, stripeInfo.upcoming.currency) }}
            <template v-if="stripeInfo.upcoming.next_payment_attempt"> on {{ fmtDate(stripeInfo.upcoming.next_payment_attempt) }}</template>
          </p>
        </div>
      </section>

      <!-- Members -->
      <section class="mt-8">
        <h2 class="mb-2 text-sm font-semibold uppercase tracking-wide t-text-muted">Billing team</h2>
        <ul class="rounded-lg border divide-y text-sm">
          <li v-for="m in members" :key="m.id" class="flex items-center justify-between px-4 py-2">
            <span>{{ [m.user?.first_name, m.user?.last_name].filter(Boolean).join(" ") || m.user?.email }}</span>
            <span class="text-xs capitalize t-text-muted">{{ m.role }}</span>
          </li>
        </ul>
      </section>
    </template>
  </div>
</template>
