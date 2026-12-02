<script setup lang="ts">
import { requestTypeList } from "#core/app/config/requestWorkflows";

definePageMeta({
  middleware: ["admin", "subscription"],
  layout: "auth",
});

const { buildOrgPath } = useOrgNavigation();
const { selectedOrgId } = await useSelectedOrg();
const { list } = useRequests();

const basePath = computed(() => buildOrgPath("/admin/requests"));

// Table or board: remembered per person (D4); the table is the default, and the only
// choice a phone starts with.
const view = ref<string>("table");
onMounted(() => {
  try {
    const saved = localStorage.getItem("requests-view-v1");
    if (saved === "board" || saved === "table") view.value = saved;
  } catch {
    /* private mode: stay on the table */
  }
});
watch(view, (v) => {
  try {
    localStorage.setItem("requests-view-v1", v);
  } catch {
    /* not saved */
  }
});

const typeFilter = ref<string>("all");
const statusFilter = ref<string>("open");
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

const filtered = computed(() => {
  let rows = requests.value || [];
  if (typeFilter.value !== "all") rows = rows.filter((r) => r.type === typeFilter.value);
  if (statusFilter.value === "open") rows = rows.filter((r) => r.status !== "closed" && r.status !== "resolved");
  else if (statusFilter.value === "resolved") rows = rows.filter((r) => r.status === "resolved" || r.status === "closed");
  return rows;
});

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
      <AppPageHeader title="Requests">
        <template #actions>
          <!-- Secondary links: a phone puts both behind More and keeps the row for the one primary. -->
          <AppHeaderMore
            :items="[
              { label: 'Website leads', icon: 'lucide:globe', to: buildOrgPath('/admin/leads') },
              { label: 'Teams', icon: 'lucide:users', to: buildOrgPath('/admin/teams') },
            ]"
          />
          <NuxtLink :to="buildOrgPath('/admin/leads')" class="hidden sm:block">
            <AppButton variant="outline" class="rounded-full">
              <Icon name="lucide:globe" class="w-4 h-4 mr-1.5" />
              Website leads
            </AppButton>
          </NuxtLink>
          <NuxtLink :to="buildOrgPath('/admin/teams')" class="hidden sm:block">
            <AppButton variant="outline" class="rounded-full">
              <Icon name="lucide:users" class="w-4 h-4 mr-1.5" />
              Teams
            </AppButton>
          </NuxtLink>
          <AppButton class="rounded-full" @click="showNew = !showNew">
            <Icon name="lucide:plus" class="w-4 h-4 mr-1.5" />
            New request
          </AppButton>
        </template>
      </AppPageHeader>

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

      <!-- Filters (plan §2.3): the one segmented control is the view; status and
           type are selects, so a phone keeps them on one row instead of two of pills;
           the type select gives way (it truncates) so the view switch stays on the row. -->
      <div class="flex items-center gap-2">
        <Select v-model="statusFilter">
          <AppSelectTrigger class="w-28 shrink-0 rounded-full" aria-label="Status">
            <SelectValue />
          </AppSelectTrigger>
          <AppSelectContent>
            <SelectItem value="open">Open</SelectItem>
            <SelectItem value="resolved">Resolved</SelectItem>
            <SelectItem value="all">All</SelectItem>
          </AppSelectContent>
        </Select>
        <Select v-model="typeFilter">
          <AppSelectTrigger class="min-w-0 flex-1 sm:w-48 sm:flex-none rounded-full" aria-label="Type">
            <SelectValue />
          </AppSelectTrigger>
          <AppSelectContent>
            <SelectItem value="all">All types</SelectItem>
            <SelectItem v-for="t in requestTypeList" :key="t.type" :value="t.type">{{ t.label }}</SelectItem>
          </AppSelectContent>
        </Select>
        <AppSegmentedControl
          v-model="view"
          class="ml-auto shrink-0"
          size="sm"
          label="View"
          :items="[{ value: 'table', label: 'Table' }, { value: 'board', label: 'Board' }]"
        />
      </div>

      <RequestsRequestBoard v-if="view === 'board' && filtered.length" :requests="filtered" :base-path="basePath" @moved="refresh" />
      <div v-else class="ios-card p-2">
        <RequestsRequestList
          :requests="filtered"
          :base-path="basePath"
          :loading="pending"
          :filtered="!!requests?.length"
          panel
          panel-mode="board"
        >
          <template #empty-actions>
            <AppButton class="rounded-full" @click="showNew = true">New Request</AppButton>
          </template>
        </RequestsRequestList>
      </div>
    </PageContainer>
  </div>
</template>
