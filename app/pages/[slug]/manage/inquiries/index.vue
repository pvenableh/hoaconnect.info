<script setup lang="ts">
/**
 * Manager inquiries queue. The list comes from /api/org/inquiries, read with
 * the app's token behind the "inquiries" area (or "violations" alone, for the
 * violation requests), so a helper or committee holding it sees what a manager
 * sees (docs/spec-delegation.md). Creating a violation is gated server-side
 * (/api/hoa/requests/manager-create checks the "violations" area), and so is its
 * member picker (/api/org/violations/members). Reuses the shared request list
 * components.
 */
import { requestTypeList, getWorkflow, getStateMeta } from "#core/app/config/requestWorkflows";
import { toast } from "vue-sonner";

definePageMeta({
  middleware: ["manager", "subscription"],
  layout: "auth",
  managerCapability: ["inquiries", "violations"],
});

const { buildOrgPath } = useOrgNavigation();
const { selectedOrgId } = await useSelectedOrg();
const { list } = useInquiries();
const { managerCan } = useCurrentDomainAccess();

const basePath = computed(() => buildOrgPath("/manage/inquiries"));
const typeFilter = ref<string>("all");
const statusFilter = ref<string>("open");

const { data: requests, status, refresh } = await useAsyncData(
  `manage-inquiries-${selectedOrgId.value}`,
  () => list(),
  { watch: [selectedOrgId], server: false }
);
// "idle" is the server's render and the client's first one (server: false):
// both show the skeleton, so hydration matches and the list can replace it.
const pending = computed(() => status.value === "idle" || status.value === "pending");

const filtered = computed(() => {
  let rows = requests.value || [];
  if (typeFilter.value !== "all") rows = rows.filter((r) => r.type === typeFilter.value);
  if (statusFilter.value === "open") rows = rows.filter((r) => r.status !== "closed" && r.status !== "resolved");
  else if (statusFilter.value === "resolved") rows = rows.filter((r) => r.status === "resolved" || r.status === "closed");
  return rows;
});

// ── Violation creation (gated) ──
const canCreateViolation = computed(() => managerCan("violations"));
const showNew = ref(false);
const creating = ref(false);
const form = reactive({ title: "", description: "", priority: "normal", member: "" });
const members = ref<any[]>([]);

const openNew = async () => {
  showNew.value = true;
  if (!members.value.length && selectedOrgId.value) {
    try {
      ({ members: members.value } = await $fetch<{ members: any[] }>("/api/org/violations/members", {
        query: { orgId: selectedOrgId.value },
      }));
    } catch {
      /* member select stays empty */
    }
  }
};

const createViolation = async () => {
  if (!selectedOrgId.value) return;
  if (!form.title.trim()) {
    toast.error("Title is required");
    return;
  }
  creating.value = true;
  try {
    const wf = getWorkflow("violation");
    const status = getStateMeta("violation", wf.initialState).status;
    const { request } = await $fetch<{ request: { id: string } }>("/api/hoa/requests/manager-create", {
      method: "POST",
      body: {
        organization: selectedOrgId.value,
        type: "violation",
        title: form.title.trim(),
        description: form.description.trim() || null,
        priority: form.priority,
        member: form.member || null,
        status,
        metadata: { workflow_state: wf.initialState },
      },
    });
    toast.success("Violation created");
    showNew.value = false;
    form.title = "";
    form.description = "";
    form.priority = "normal";
    form.member = "";
    await refresh();
    navigateTo(`${basePath.value}/${request.id}`);
  } catch (e: any) {
    toast.error(e.data?.message || e.message || "Failed to create violation");
  } finally {
    creating.value = false;
  }
};
</script>

<template>
  <div class="min-h-screen t-bg t-text t-transition">
    <PageContainer class="space-y-6">
      <AppPageHeader title="Inquiries">
        <template v-if="canCreateViolation" #actions>
          <AppButton class="rounded-full" @click="openNew">
            <Icon name="lucide:plus" class="w-4 h-4 mr-1.5" />New violation
          </AppButton>
        </template>
      </AppPageHeader>

      <!-- Filters -->
      <div class="flex flex-wrap items-center gap-2">
        <div class="flex min-w-0 max-w-full gap-1.5 overflow-x-auto [mask-image:linear-gradient(to_right,#000_85%,transparent)]">
          <button
            v-for="opt in [{ key: 'all', label: 'All types' }, ...requestTypeList.map((t) => ({ key: t.type, label: t.label }))]"
            :key="opt.key"
            @click="typeFilter = opt.key"
            class="filter-pill flex-shrink-0"
            :class="{ 'filter-pill--active': typeFilter === opt.key }"
          >{{ opt.label }}</button>
        </div>
        <div class="flex gap-1.5 sm:ml-auto">
          <button
            v-for="opt in [{ key: 'open', label: 'Open' }, { key: 'resolved', label: 'Resolved' }, { key: 'all', label: 'All' }]"
            :key="opt.key"
            @click="statusFilter = opt.key"
            class="filter-pill"
            :class="{ 'filter-pill--active': statusFilter === opt.key }"
          >{{ opt.label }}</button>
        </div>
      </div>

      <div class="ios-card p-2">
        <RequestsRequestList
          :requests="filtered"
          :base-path="basePath"
          :loading="pending"
          :filtered="!!requests?.length"
        >
          <template v-if="canCreateViolation" #empty-actions>
            <AppButton class="rounded-full" @click="openNew">New violation</AppButton>
          </template>
        </RequestsRequestList>
      </div>
    </PageContainer>

    <AppBottomSheet
      v-model:open="showNew"
      title="New violation"
      description="Record a violation for a member."
      size="md"
    >
        <form id="new-violation-form" class="space-y-4" @submit.prevent="createViolation">
          <div class="space-y-1.5">
            <Label>Title</Label>
            <AppInput v-model="form.title" placeholder="e.g. Unauthorized exterior modification" />
          </div>
          <div class="space-y-1.5">
            <Label>Member (optional)</Label>
            <select v-model="form.member" class="flex h-9 w-full rounded-md border bg-transparent px-3 text-sm">
              <option value="">— none —</option>
              <option v-for="m in members" :key="m.id" :value="m.id">{{ (m.first_name || "") + " " + (m.last_name || "") }}</option>
            </select>
          </div>
          <div class="space-y-1.5">
            <Label>Priority</Label>
            <select v-model="form.priority" class="flex h-9 w-full rounded-md border bg-transparent px-3 text-sm">
              <option value="low">Low</option>
              <option value="normal">Normal</option>
              <option value="high">High</option>
              <option value="urgent">Urgent</option>
            </select>
          </div>
          <div class="space-y-1.5">
            <Label>Description</Label>
            <textarea v-model="form.description" rows="4" class="flex w-full rounded-md border bg-transparent px-3 py-2 text-sm" placeholder="Details of the violation…" />
          </div>
        </form>
        <template #footer>
          <AppButton type="button" variant="outline" class="rounded-full" @click="showNew = false">Cancel</AppButton>
          <AppButton type="submit" form="new-violation-form" class="rounded-full" :disabled="creating">
            {{ creating ? "Creating…" : "Create violation" }}
          </AppButton>
        </template>
    </AppBottomSheet>
  </div>
</template>
