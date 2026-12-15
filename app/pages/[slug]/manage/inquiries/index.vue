<script setup lang="ts">
/**
 * Manager inquiries queue. The list comes from /api/org/inquiries, read with
 * the app's token behind the "inquiries" area (or "violations" alone, for the
 * violation requests), so a helper or committee holding it sees what a manager
 * sees (docs/spec-delegation.md). Creating a violation is gated server-side
 * (/api/hoa/requests/manager-create checks the "violations" area), and so is its
 * member picker (/api/org/violations/members).
 *
 * The list is the staff queue admins have (RequestsRequestQueue,
 * docs/plan-ux-rollout.md W7.3): Open · Mine · Waiting, swipe Assign and Close,
 * selection, the Filter sheet on phones. Rows open the inquiry's page; Assign
 * and Close go through the inquiries routes, so a helper holding the area works
 * them as a manager does.
 */
import { getWorkflow, getStateMeta } from "#core/app/config/requestWorkflows";
import { toast } from "vue-sonner";
import { failureReason } from "#core/shared/failure-reason";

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

const { data: requests, status, refresh } = await useAsyncData(
  `manage-inquiries-${selectedOrgId.value}`,
  () => list(),
  { watch: [selectedOrgId], server: false }
);
// "idle" is the server's render and the client's first one (server: false):
// both show the skeleton, so hydration matches and the list can replace it.
const pending = computed(() => !requests.value && (status.value === "idle" || status.value === "pending"));

const queueRef = ref<{ selectItem: any[] } | null>(null);

// ── Violation creation (gated) ──
const canCreateViolation = computed(() => managerCan("violations"));
const showNew = ref(false);
const saving = useSaving();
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
  await saving.run(async () => {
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
      toast.error(failureReason(e, "Failed to create violation"));
    }
  });
};
</script>

<template>
  <div class="min-h-screen t-bg t-text t-transition">
    <PageContainer class="space-y-6">
      <AppPageHeader
        title="Inquiries"
        :primary="canCreateViolation ? { label: 'New violation', icon: 'lucide:plus', onSelect: openNew } : undefined"
        :more="queueRef?.selectItem?.length ? queueRef.selectItem : undefined"
      />

      <RequestsRequestQueue
        ref="queueRef"
        :requests="requests"
        :loading="pending"
        :base-path="basePath"
        :org-id="selectedOrgId"
        @refresh="refresh"
      >
        <template v-if="canCreateViolation" #empty-actions>
          <AppButton @click="openNew">New violation</AppButton>
        </template>
      </RequestsRequestQueue>
    </PageContainer>

    <AppBottomSheet
      v-model:open="showNew"
      title="New violation"
      description="Record a violation for a member."
      size="md"
    >
        <form id="new-violation-form" :ref="saving.root" class="space-y-4" @submit.prevent="createViolation">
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
          <AppButton type="button" variant="outline" @click="showNew = false">Cancel</AppButton>
          <AppButton type="submit" form="new-violation-form" :saving="saving.is()" saving-label="Creating…">
            Create violation
          </AppButton>
        </template>
    </AppBottomSheet>
  </div>
</template>
