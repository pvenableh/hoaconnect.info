<script setup lang="ts">
/**
 * Requests, the staff queue (docs/plan-ux-rollout.md W7.1, 2.9 Queues): the
 * queue itself is RequestsRequestQueue (shared with manage/inquiries, W7.3);
 * here it opens rows in the slide-over at the desk and offers the board.
 */
definePageMeta({
  middleware: ["admin", "subscription"],
  layout: "auth",
});

const { buildOrgPath } = useOrgNavigation();
const { selectedOrgId } = await useSelectedOrg();
const { list } = useRequests();

const basePath = computed(() => buildOrgPath("/admin/requests"));

const showNew = ref(false);
// "+ New → New Request" and Spotlight land here with ?new=request.
useCreateIntent("request", () => {
  showNew.value = true;
});

const { data: requests, status, refresh } = await useAsyncData(
  `admin-requests-${selectedOrgId.value}`,
  () => list({}, ["-date_updated"]),
  { watch: [selectedOrgId], server: false }
);
// server: false, so the server renders "idle": count it as loading, or the
// server's empty state and the client's first-render spinner disagree at hydration.
// A refresh with rows already shown (the one after the panel closes) keeps them:
// swapping in the skeleton flashed the list and replaced the row focus returns to.
const pending = computed(
  () => !requests.value && (status.value === "idle" || status.value === "pending")
);

const queueRef = ref<{ selectItem: { label: string }[] } | null>(null);
const headerMore = computed(() => [
  ...((queueRef.value?.selectItem as any[]) ?? []),
  { label: "Website leads", icon: "lucide:globe", to: buildOrgPath("/admin/leads") },
  { label: "Teams", icon: "lucide:users", to: buildOrgPath("/admin/teams") },
]);

const onCreated = async (id: string) => {
  showNew.value = false;
  await refresh();
  navigateTo(`${basePath.value}/${id}`);
};

// Rows open in the slide-over panel; re-fetch when it closes so any status
// transitions made inside the panel land back in the list.
const route = useRoute();
watch(
  () => route.query.slide,
  (now, was) => {
    if (was && !now) refresh();
  }
);
</script>

<template>
  <div class="min-h-screen t-bg t-text t-transition">
    <PageContainer class="space-y-6">
      <AppPageHeader
        title="Requests"
        :primary="{ label: 'New request', icon: 'lucide:plus', onSelect: () => (showNew = !showNew) }"
        :more="headerMore"
      />

      <!--
        Requests is where the dock now lands. The list says what is in the
        queue; this says whether the queue is being worked. Deliberately reads
        the UNFILTERED set — the health of the queue is not a property of the
        filter you happen to have on.
      -->
      <AdminRequestsGlance :requests="requests || []" :loading="pending" />

      <!-- New request inline -->
      <AppBottomSheet v-model:open="showNew" title="New request">
        <RequestsRequestForm
          staff
          :organization-id="selectedOrgId"
          :allowed-types="['maintenance','arc','violation','complaint','task']"
          @created="onCreated"
          @cancel="showNew = false"
        />
      </AppBottomSheet>

      <RequestsRequestQueue
        ref="queueRef"
        :requests="requests"
        :loading="pending"
        :base-path="basePath"
        :org-id="selectedOrgId"
        panel
        board
        @refresh="refresh"
      >
        <template #empty-actions>
          <AppButton class="rounded-md" @click="showNew = true">New Request</AppButton>
        </template>
      </RequestsRequestQueue>
    </PageContainer>
  </div>
</template>
