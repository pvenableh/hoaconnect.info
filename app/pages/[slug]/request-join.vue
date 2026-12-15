<script setup lang="ts">
import { toast } from "vue-sonner";
import { failureReason } from "#core/shared/failure-reason";

definePageMeta({
  // No hard auth gate: a brand-new visitor can land here from the public site's
  // "Request access" CTA. Logged-out visitors are guided to create an account
  // (or sign in) first; the submit endpoint still requires a session.
  layout: "auth",
});

const route = useRoute();
const router = useRouter();
const config = useRuntimeConfig();
const { loggedIn } = useUserSession();

// Get slug from route params
const slug = computed(() => route.params.slug as string);

// Form state
const saving = useSaving();
const submitted = ref(false);
const form = reactive({
  unitNumber: "",
  memberType: "owner" as "owner" | "tenant" | "property_manager",
  message: "",
});

// Minimal shape of /api/hoa/find used by this page
interface JoinOrganization {
  id: string;
  name: string;
  logo?: string | { id: string } | null;
}

// Fetch organization by slug
const { data: organization, pending, error } = await useAsyncData(
  `join-request-org-${slug.value}`,
  async () => {
    const response = await $fetch<JoinOrganization>(`/api/hoa/find?slug=${slug.value}`);
    return response;
  }
);

// Carries the sign-in when the page is drawn on the server; plain $fetch doesn't,
// so opening or refreshing the page would be refused.
const requestFetch = useRequestFetch();
// Check if user already has a pending request or is a member
const { data: existingStatus, refresh: refreshStatus } = await useAsyncData(
  `join-request-status-${slug.value}`,
  async () => {
    if (!organization.value?.id) return null;
    try {
      const response = await requestFetch("/api/hoa/check-membership", {
        method: "POST",
        body: { organizationId: organization.value.id },
      });
      return response;
    } catch {
      return null;
    }
  },
  {
    watch: [organization],
  }
);

// Helper function to get Directus file URL
const getFileUrl = (file: any) => {
  if (!file) return "";
  const fileId = typeof file === "object" ? file.id : file;
  return `${config.public.directus.url}/assets/${fileId}`;
};

const memberTypeOptions = [
  { value: "owner", label: "Owner", description: "I own a unit/property" },
  { value: "tenant", label: "Tenant", description: "I am renting a unit" },
  { value: "property_manager", label: "Property Manager", description: "I manage properties for owners" },
];

const handleSubmit = async () => {
  const org = organization.value;
  if (!org?.id) return;

  await saving.run(async () => {
    try {
      await $fetch("/api/hoa/request-join", {
        method: "POST",
        body: {
          organizationId: org.id,
          unitNumber: form.unitNumber || null,
          memberType: form.memberType,
          message: form.message || null,
        },
      });

      submitted.value = true;
      toast.success("Request submitted!", {
        description: "An administrator will review your request.",
      });
    } catch (error: any) {
      toast.error("Failed to submit request", {
        description: failureReason(error, "Please try again."),
      });
    }
  });
};

// Set SEO meta
useSeoMeta({
  title: () =>
    organization.value
      ? `Request to Join - ${organization.value.name}`
      : "Request to Join",
  description: () =>
    organization.value
      ? `Request to join ${organization.value.name}`
      : "Request to join an HOA",
});
</script>

<template>
  <div class="min-h-screen t-bg">
    <div class="container mx-auto px-6 py-12">
      <div class="max-w-lg mx-auto">
        <!-- Loading State -->
        <div v-if="pending" class="text-center py-12">
          <Icon
            name="lucide:loader-2"
            class="w-8 h-8 animate-spin mx-auto mb-4"
          />
          <p class="text-sm t-text-secondary">Loading...</p>
        </div>

        <!-- Organization Not Found -->
        <template v-else-if="!organization">
          <AppPageHeader title="Request to Join" />
          <AppEmptyState icon="lucide:building-2" title="Community not found" description="The community you're looking for doesn't exist.">
            <template #actions>
              <AppButton type="button" variant="outline" @click="router.push('/')">Go Home</AppButton>
            </template>
          </AppEmptyState>
        </template>

        <!-- Not signed in — need an account to request access -->
        <div v-else-if="!loggedIn">
          <div v-if="organization?.logo" class="mb-4">
            <img :src="getFileUrl(organization.logo)" :alt="organization.name" class="h-16 mx-auto object-contain" />
          </div>
          <AppPageHeader title="Request to Join" :description="organization.name" />
          <AppCard>
            <div class="p-6 space-y-1.5">
              <CardTitle>Create an account to continue</CardTitle>
              <CardDescription>
                Membership is verified by an administrator. Create your account (or sign in), then
                submit your request to join.
              </CardDescription>
            </div>
            <CardContent class="space-y-3">
              <AppButton class="w-full" @click="router.push(`/${slug}/signup`)">
                <Icon name="lucide:user-plus" class="w-4 h-4 mr-2" />
                Create account
              </AppButton>
              <AppButton variant="outline" class="w-full" @click="router.push('/auth/login')">
                I already have an account
              </AppButton>
            </CardContent>
          </AppCard>
        </div>

        <!-- Already a member -->
        <template v-else-if="existingStatus?.isMember">
          <AppPageHeader title="Request to Join" :description="organization.name" />
          <AppEmptyState icon="lucide:check-circle" title="You're already a member" :description="`You are already a member of ${organization.name}.`">
            <template #actions>
              <AppButton type="button" @click="router.push(`/${slug}/documents`)">Go to Dashboard</AppButton>
            </template>
          </AppEmptyState>
        </template>

        <!-- Already has pending request -->
        <template v-else-if="existingStatus?.hasPendingRequest">
          <AppPageHeader title="Request to Join" :description="organization.name" />
          <AppEmptyState
            icon="lucide:clock"
            title="Request pending"
            :description="`You already have a pending request to join ${organization.name}. An administrator will review it.`"
          >
            <template #actions>
              <AppButton type="button" variant="outline" @click="router.push('/')">Go Home</AppButton>
            </template>
          </AppEmptyState>
        </template>

        <!-- Success State -->
        <template v-else-if="submitted">
          <AppPageHeader title="Request to Join" :description="organization.name" />
          <AppEmptyState
            icon="lucide:mail-check"
            title="Request submitted"
            :description="`Your request to join ${organization.name} has been submitted. An administrator will review it, and you'll be notified once it's approved.`"
          >
            <template #actions>
              <AppButton type="button" variant="outline" @click="router.push('/')">Go Home</AppButton>
            </template>
          </AppEmptyState>
        </template>

        <!-- Request Form -->
        <div v-else>
          <div v-if="organization?.logo" class="mb-4">
            <img
              :src="getFileUrl(organization.logo)"
              :alt="organization.name"
              class="h-16 mx-auto object-contain"
            />
          </div>
          <AppPageHeader title="Request to Join" :description="organization.name" />

          <!-- Form -->
          <AppCard>
            <div class="p-6 space-y-1.5">
              <CardTitle>Membership Request</CardTitle>
              <CardDescription>
                Fill out this form to request membership. An administrator will
                review your request.
              </CardDescription>
            </div>
            <CardContent>
              <form :ref="saving.root" @submit.prevent="handleSubmit" class="space-y-6">
                <!-- Member Type -->
                <div class="space-y-3">
                  <Label>I am a</Label>
                  <div class="grid gap-3">
                    <label
                      v-for="option in memberTypeOptions"
                      :key="option.value"
                      class="flex items-start gap-3 p-4 border rounded-lg cursor-pointer transition-colors"
                      :class="form.memberType === option.value ? 'border-primary bg-primary/5' : 'hover:t-bg-subtle'"
                    >
                      <input
                        type="radio"
                        :value="option.value"
                        v-model="form.memberType"
                        class="mt-1"
                      />
                      <div>
                        <p class="font-medium">{{ option.label }}</p>
                        <p class="text-sm t-text-secondary">{{ option.description }}</p>
                      </div>
                    </label>
                  </div>
                </div>

                <!-- Unit Number -->
                <div class="space-y-2">
                  <Label for="unit-number">Unit Number (Optional)</Label>
                  <AppInput
                    id="unit-number"
                    v-model="form.unitNumber"
                    placeholder="e.g., 101, A-5, etc."
                  />
                  <p class="text-xs t-text-muted">
                    If you know your unit number, enter it here
                  </p>
                </div>

                <!-- Message -->
                <div class="space-y-2">
                  <Label for="message">Additional Information (Optional)</Label>
                  <AppTextarea
                    id="message"
                    v-model="form.message"
                    placeholder="Any additional information you'd like to share..."
                    rows="3"
                  />
                </div>

                <!-- Submit -->
                <AppButton
                  type="submit"
                  class="w-full"
                  :saving="saving.is()"
                  saving-label="Submitting…"
                >
                  Submit Request
                </AppButton>
              </form>
            </CardContent>
          </AppCard>

          <!-- Back Link -->
          <div class="text-center mt-6">
            <NuxtLink
              :to="`/${slug}`"
              class="text-sm t-text-secondary hover:t-text transition-colors"
            >
              &larr; Back to {{ organization.name }}
            </NuxtLink>
          </div>
        </div>
      </div>
    </div>
  </div>
</template>
