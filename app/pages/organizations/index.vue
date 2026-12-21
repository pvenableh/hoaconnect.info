<script setup lang="ts">
import { assetImageUrl } from "#core/shared/asset-url";
import { toast } from "vue-sonner";

definePageMeta({
  middleware: ["auth", "subscription"],
  layout: "auth",
});

const { user } = useDirectusAuth();
// `$config` is `useRuntimeConfig()` at runtime; bind it so the template resolves
// it under the core-layer type structure. Same value, no behavior change.
const config = useRuntimeConfig();
const { list: listMembers } = useDirectusItems("hoa_members");
const { setOrganization, selectedOrgId } = await useSelectedOrg();

// Fetch all organizations the user belongs to
const {
  data: memberships,
  pending,
  refresh,
} = await useAsyncData(
  "user-organizations",
  async () => {
    if (!user.value?.id) return [];

    try {
      const result = await listMembers({
        fields: [
          "id",
          "role.id",
          "role.name",
          "status",
          "organization.id",
          "organization.name",
          "organization.slug",
          "organization.status",
          "organization.subscription_status",
          "organization.subscription_plan.name",
          "organization.subscription_plan.price_monthly",
          "organization.trial_ends_at",
          "organization.settings.logo",
          "organization.member_count",
          "organization.date_created",
        ],
        filter: {
          user: { _eq: user.value.id },
        },
        sort: ["organization.name"],
      });

      return result || [];
    } catch (error) {
      console.error("Error fetching organizations:", error);
      return [];
    }
  },
  {
    watch: [user],
  }
);

// Computed helpers
const getStatusColor = (status: string | null | undefined) => {
  switch (status) {
    case "active":
      return "bg-green-100 text-green-800 dark:bg-green-500/20 dark:text-green-200";
    case "trial":
      return "bg-blue-100 text-blue-800 dark:bg-blue-500/20 dark:text-blue-200";
    case "expired":
      return "bg-red-100 text-red-800 dark:bg-red-500/20 dark:text-red-200";
    case "canceled":
      return "t-bg-subtle t-text";
    default:
      return "t-bg-subtle t-text-muted";
  }
};

const getStatusLabel = (status: string | null | undefined) => {
  switch (status) {
    case "active":
      return "Active";
    case "trial":
      return "Trial";
    case "expired":
      return "Expired";
    case "canceled":
      return "Canceled";
    default:
      return "Unknown";
  }
};

const getTrialDaysRemaining = (trialEndsAt: string | null | undefined) => {
  if (!trialEndsAt) return null;
  const endDate = new Date(trialEndsAt);
  const now = new Date();
  const diffTime = endDate.getTime() - now.getTime();
  const diffDays = Math.ceil(diffTime / (1000 * 60 * 60 * 24));
  return diffDays > 0 ? diffDays : 0;
};

const formatDate = (dateString: string | null | undefined) => {
  if (!dateString) return "N/A";
  return new Date(dateString).toLocaleDateString("en-US", {
    year: "numeric",
    month: "short",
    day: "numeric",
  });
};

const handleSelectOrg = async (orgId: string) => {
  await setOrganization(orgId);
  toast.success("Organization switched successfully");
  window.location.href = "/dashboard";
};

const handleManageSubscription = (orgId: string, _slug: string) => {
  // Navigate to subscription management for this org
  navigateTo(`/settings/subscription?org=${orgId}`);
};

// Only for someone who looks after two or more; empty while the feature is off.
const { data: moneyElsewhere } = await useAsyncData(
  "organizations-communities-money",
  () => $fetch<{ communities: unknown[] }>("/api/user/communities-money").then((r) => r.communities.length > 1, () => false),
  { server: false, default: () => false },
);
</script>

<template>
  <div class="min-h-screen t-bg-subtle">
    <main class="max-w-6xl mx-auto px-6 py-8">
      <AppPageHeader title="My Organizations" description="Manage all organizations you belong to">
        <template #actions>
          <AppButton v-if="moneyElsewhere" as-child variant="outline">
            <NuxtLink to="/communities">Money in All Communities</NuxtLink>
          </AppButton>
          <AppButton as-child>
            <NuxtLink to="/organizations/new">
              <Icon name="lucide:plus" />
              Create Organization
            </NuxtLink>
          </AppButton>
        </template>
      </AppPageHeader>

      <!-- Loading State -->
      <div v-if="pending" class="flex justify-center py-12">
        <div class="animate-spin rounded-full h-8 w-8 border-b-2 border-blue-600"></div>
      </div>

      <!-- Empty State -->
      <div
        v-else-if="!memberships || memberships.length === 0"
        class="text-center py-16 bg-white rounded-xl border t-border"
      >
        <Icon name="i-lucide-building-2" class="w-12 h-12 mx-auto t-text-muted mb-4" />
        <h3 class="text-lg font-medium t-text mb-2">No Organizations</h3>
        <p class="t-text-secondary mb-6">
          You don't belong to any organizations yet.
        </p>
        <NuxtLink
          to="/organizations/new"
          class="inline-flex items-center gap-2 px-4 py-2 bg-blue-600 text-white rounded-lg hover:bg-blue-700 transition"
        >
          <Icon name="i-lucide-plus" class="w-4 h-4" />
          Create Your First Organization
        </NuxtLink>
      </div>

      <!-- Organizations List -->
      <div v-else class="space-y-4">
        <div
          v-for="membership in memberships"
          :key="membership.id"
          class="bg-white rounded-xl border t-border p-6 hover:t-border transition"
          :class="{
            'ring-2 ring-blue-500 border-blue-500':
              membership.organization?.id === selectedOrgId,
          }"
        >
          <div class="flex items-start justify-between">
            <!-- Left: Org Info -->
            <div class="flex items-start gap-4">
              <!-- Logo or Placeholder -->
              <div
                class="w-14 h-14 rounded-lg t-bg-subtle flex items-center justify-center flex-shrink-0"
              >
                <img
                  v-if="membership.organization?.settings?.logo"
                  :src="assetImageUrl(
                    config.public.directus.url,
                    typeof membership.organization.settings.logo === 'string'
                      ? membership.organization.settings.logo
                      : membership.organization.settings.logo?.id,
                    'logo'
                  )"
                  :alt="membership.organization?.name"
                  class="w-full h-full object-contain rounded-lg"
                />
                <Icon
                  v-else
                  name="i-lucide-building-2"
                  class="w-7 h-7 t-text-muted"
                />
              </div>

              <!-- Info -->
              <div>
                <div class="flex items-center gap-3 mb-1">
                  <h3 class="text-lg font-semibold t-text">
                    {{ membership.organization?.name || "Unknown Organization" }}
                  </h3>
                  <span
                    v-if="membership.organization?.id === selectedOrgId"
                    class="text-xs bg-blue-100 text-blue-700 dark:bg-blue-500/20 dark:text-blue-200 px-2 py-0.5 rounded-full"
                  >
                    Current
                  </span>
                </div>

                <div class="flex items-center gap-4 text-sm t-text-secondary">
                  <span class="flex items-center gap-1">
                    <Icon name="i-lucide-shield" class="w-4 h-4" />
                    {{ membership.role?.name || "Member" }}
                  </span>
                  <span class="flex items-center gap-1">
                    <Icon name="i-lucide-link" class="w-4 h-4" />
                    /{{ membership.organization?.slug }}
                  </span>
                  <span
                    v-if="membership.organization?.member_count"
                    class="flex items-center gap-1"
                  >
                    <Icon name="i-lucide-users" class="w-4 h-4" />
                    {{ membership.organization.member_count }} members
                  </span>
                </div>

                <!-- Subscription Info -->
                <div class="flex items-center gap-3 mt-3">
                  <span
                    :class="[
                      'text-xs font-medium px-2.5 py-1 rounded-full',
                      getStatusColor(membership.organization?.subscription_status),
                    ]"
                  >
                    {{ getStatusLabel(membership.organization?.subscription_status) }}
                  </span>

                  <span
                    v-if="membership.organization?.subscription_plan?.name"
                    class="text-xs t-text-secondary"
                  >
                    {{ membership.organization.subscription_plan.name }} Plan
                  </span>

                  <span
                    v-if="
                      membership.organization?.subscription_status === 'trial' &&
                      membership.organization?.trial_ends_at
                    "
                    class="text-xs text-blue-600 font-medium"
                  >
                    {{
                      getTrialDaysRemaining(membership.organization.trial_ends_at)
                    }}
                    days left
                  </span>

                  <span
                    v-if="membership.organization?.subscription_status === 'expired'"
                    class="text-xs text-red-600 font-medium"
                  >
                    Subscription expired
                  </span>
                </div>
              </div>
            </div>

            <!-- Right: Actions -->
            <div class="flex items-center gap-2">
              <AppButton
                v-if="membership.organization?.id !== selectedOrgId"
                @click="handleSelectOrg(membership.organization?.id)"
                variant="ghost"
                class="text-blue-600 hover:bg-blue-50 hover:text-blue-600"
              >
                Switch to this
              </AppButton>

              <AppButton
                v-if="
                  membership.organization?.subscription_status === 'expired' ||
                  membership.organization?.subscription_status === 'canceled'
                "
                @click="
                  handleManageSubscription(
                    membership.organization?.id,
                    membership.organization?.slug
                  )
                "
                variant="ghost"
                class="bg-green-600 text-white hover:bg-green-700 hover:text-white"
              >
                Renew Subscription
              </AppButton>

              <NuxtLink
                v-if="
                  membership.role?.name === 'HOA Admin' ||
                  membership.role?.name === 'Administrator'
                "
                :to="`/settings/organization`"
                @click="handleSelectOrg(membership.organization?.id)"
                class="p-2 t-text-muted hover:t-text hover:t-bg-subtle rounded-lg transition"
                title="Settings"
              >
                <Icon name="i-lucide-settings" class="w-5 h-5" />
              </NuxtLink>
            </div>
          </div>

          <!-- Warning for expired subscriptions -->
          <div
            v-if="membership.organization?.subscription_status === 'expired'"
            class="mt-4 p-3 bg-red-50 border border-red-200 rounded-lg"
          >
            <div class="flex items-start gap-2">
              <Icon
                name="i-lucide-alert-circle"
                class="w-5 h-5 text-red-600 flex-shrink-0 mt-0.5"
              />
              <div class="text-sm text-red-800">
                <p class="font-medium">Subscription Expired</p>
                <p class="mt-0.5">
                  Your subscription has expired. Renew now to restore full access
                  to all features.
                </p>
              </div>
            </div>
          </div>

          <!-- Trial ending warning -->
          <div
            v-else-if="
              membership.organization?.subscription_status === 'trial' &&
              getTrialDaysRemaining(membership.organization?.trial_ends_at) !== null &&
              getTrialDaysRemaining(membership.organization?.trial_ends_at)! <= 7
            "
            class="mt-4 p-3 bg-amber-50 border border-amber-200 rounded-lg"
          >
            <div class="flex items-start gap-2">
              <Icon
                name="i-lucide-clock"
                class="w-5 h-5 text-amber-600 flex-shrink-0 mt-0.5"
              />
              <div class="text-sm text-amber-800">
                <p class="font-medium">Trial Ending Soon</p>
                <p class="mt-0.5">
                  Your trial ends on
                  {{ formatDate(membership.organization?.trial_ends_at) }}. Add a
                  payment method to continue using all features.
                </p>
              </div>
            </div>
          </div>
        </div>
      </div>
    </main>
  </div>
</template>
