<script setup lang="ts">
definePageMeta({
  middleware: ["auth", "subscription"],
  layout: "auth",
});

const { buildOrgPath } = useOrgNavigation();
const { user } = useDirectusAuth();
const { selectedOrgId } = await useSelectedOrg();
const { list } = useRequests();

const basePath = computed(() => buildOrgPath("/requests"));
// `?ask=1` is "Ask my community" (from /support): the form opens on a question.
const route = useRoute();
const askOnly = computed(() => route.query.ask === "1");
const showNew = ref(askOnly.value);

// Members see only their own requests (the API enforces this too).
const { data: requests, status, refresh } = await useAsyncData(
  `my-requests-${selectedOrgId.value}`,
  () =>
    list(
      {
        _or: [
          { submitted_by: { _eq: user.value?.id } },
          { member: { user: { _eq: user.value?.id } } },
        ],
      },
      ["-date_updated"]
    ),
  { watch: [selectedOrgId], server: false }
);
// server: false, so the server renders "idle": count it as loading, or the
// server's empty state and the client's first-render spinner disagree at hydration.
const pending = computed(() => status.value === "idle" || status.value === "pending");

const onCreated = async (id: string) => {
  showNew.value = false;
  await refresh();
  navigateTo(`${basePath.value}/${id}`);
};
</script>

<template>
  <div class="min-h-screen t-bg t-text t-transition">
    <PageContainer class="space-y-6">
      <AppPageHeader title="Requests" description="Questions for your community, maintenance, architectural review and complaints.">
        <template #actions>
          <AppButton class="rounded-full" @click="showNew = !showNew">
            <Icon name="lucide:plus" class="w-4 h-4 mr-1.5" />
            New request
          </AppButton>
        </template>
      </AppPageHeader>

      <AppBottomSheet v-model:open="showNew" title="New request">
        <RequestsRequestForm
          :organization-id="selectedOrgId"
          :allowed-types="askOnly ? ['question'] : ['question', 'maintenance', 'arc', 'complaint']"
          @created="onCreated"
          @cancel="showNew = false"
        />
      </AppBottomSheet>

      <div class="ios-card p-2">
        <!-- This list holds only the requests the viewer sent (a board member
             included), so the empty state says so. The header's New request is
             the one way in; the empty state does not repeat it. -->
        <RequestsRequestList
          :requests="requests || []"
          :base-path="basePath"
          :loading="pending"
          empty-title="No requests from you yet"
          empty-description="The ones you send show up here."
        />
      </div>
    </PageContainer>
  </div>
</template>
