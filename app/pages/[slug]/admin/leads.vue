<script setup lang="ts">
import { toast } from "vue-sonner";
import { approvalAge } from "#core/shared/money/approval-order";
import { LEAD_STATUS, type LeadView } from "~/components/Leads/LeadSheet.vue";
import { failureReason } from "#core/shared/failure-reason";

definePageMeta({
  middleware: ["admin", "subscription"],
  layout: "auth",
});

/**
 * Website leads (docs/plan-ux-rollout.md W11.5, 2.9 "Queues"): a tab line of
 * New · Handled · All. On a phone each lead is a row (name, what about, age,
 * status dot) that opens as a sheet with Call · Text · Email and Mark handled;
 * no swipe. The desk keeps its cards with the inline links and buttons.
 */
const { buildOrgPath } = useOrgNavigation();
// Whole-layout swap after mount, so the server's desk HTML hydrates.
const phone = usePhoneLayout();
const { selectedOrgId } = await useSelectedOrg();
const { list, updateRequest } = useRequests();

const { data: leads, status, refresh } = await useAsyncData(
  `admin-leads-${selectedOrgId.value}`,
  () => list({ category: { _eq: "landing_inquiry" } }, ["-date_created"]),
  { watch: [selectedOrgId], server: false }
);
// server: false, so the server renders "idle": count it as loading, or the
// server's empty state and the client's first-render spinner disagree at hydration.
const pending = computed(() => !leads.value && (status.value === "idle" || status.value === "pending"));

const isHandled = (r: any) => r.status === "resolved" || r.status === "closed";
const statusFilter = ref<"open" | "resolved" | "all">("open");
const filtered = computed(() => {
  let rows = leads.value || [];
  if (statusFilter.value === "open")
    rows = rows.filter((r: any) => r.status !== "resolved" && r.status !== "closed");
  else if (statusFilter.value === "resolved")
    rows = rows.filter((r: any) => r.status === "resolved" || r.status === "closed");
  return rows;
});
const openCount = computed(
  () => (leads.value || []).filter((r: any) => r.status !== "resolved" && r.status !== "closed").length
);
const tabs = computed(() => [
  { value: "open", label: "New", count: openCount.value },
  { value: "resolved", label: "Handled" },
  { value: "all", label: "All" },
]);
const tab = computed({
  get: () => statusFilter.value as string,
  set: (v: string) => (statusFilter.value = v as typeof statusFilter.value),
});

const CATEGORY_LABEL: Record<string, string> = {
  sale: "Purchase",
  rental: "Rental",
  general: "General",
};
const meta = (r: any) => r.metadata || {};
const fmtDate = (d?: string) =>
  d ? new Date(d).toLocaleDateString(undefined, { month: "short", day: "numeric", year: "numeric" }) : "";

const nameOf = (r: any) => meta(r).visitor_name || "Website visitor";
const sourceOf = (r: any) => CATEGORY_LABEL[meta(r).inquiry_category] || "General";

// ── Phone: the lead as a sheet (no route of its own) ─────────────────────────
const openId = ref<string | null>(null);
const sheetOpen = ref(false);
const openLead = (r: any) => {
  openId.value = r.id;
  sheetOpen.value = true;
};
const sheetLead = computed<LeadView | null>(() => {
  const r = (leads.value || []).find((x: any) => x.id === openId.value);
  if (!r) return null;
  return {
    id: r.id,
    name: nameOf(r),
    email: meta(r).visitor_email || null,
    phone: meta(r).visitor_phone || null,
    source: sourceOf(r),
    received: fmtDate(r.date_created),
    message: r.description || null,
    handled: isHandled(r),
  };
});

const saving = useSaving({ rows: true });
/** True once written. */
const setStatus = (id: string, status: "resolved" | "open") =>
  saving.run(id, async () => {
    try {
      await updateRequest(id, { status } as any);
      await refresh();
      return true;
    } catch (e: any) {
      toast.error(failureReason(e, "Couldn't update the lead"));
      return false;
    }
  });
</script>

<template>
  <div class="min-h-screen t-bg t-text t-transition">
    <PageContainer class="space-y-6">
      <AppPageHeader
        title="Leads"
        description="Inquiries submitted from your public landing page."
        :back-to="buildOrgPath('/admin/requests')"
        back-label="Requests"
      />

      <AppTabLine v-model="tab" :items="tabs" label="Lead status" />

      <div v-if="pending" class="flex justify-center py-16"><div class="spinner-ios" /></div>

      <div v-else-if="!filtered.length" class="ios-card">
        <AppEmptyState
          icon="lucide:inbox"
          :title="statusFilter === 'resolved' ? 'No handled leads' : 'No leads here yet'"
          description="Inquiries from your public landing page show here."
          size="sm"
        />
      </div>

      <!-- Phone: one row per lead; it opens as a sheet with Call · Text · Email -->
      <AppGroupedList v-else-if="phone" as="ul" data-testid="leads-phone-list">
        <li v-for="lead in filtered" :key="lead.id">
          <AppGroupedRow
            button
            :title="nameOf(lead)"
            :meta="sourceOf(lead)"
            :trailing="approvalAge(lead.date_created)"
            :status="isHandled(lead) ? 'ok' : 'warn'"
            :status-label="isHandled(lead) ? 'Handled' : 'New'"
            :data-lead="lead.id"
            @click="openLead(lead)"
          />
        </li>
      </AppGroupedList>

      <div v-else class="space-y-3" data-testid="leads-desk-list">
        <div
          v-for="lead in filtered"
          :key="lead.id"
          class="ios-card p-5 flex flex-col sm:flex-row sm:items-start gap-4"
          :data-lead="lead.id"
        >
          <div class="flex-1 min-w-0">
            <div class="flex items-center gap-2 mb-1.5">
              <span class="type-micro t-text-secondary">{{ sourceOf(lead) }}</span>
              <span class="text-xs t-text-muted">{{ fmtDate(lead.date_created) }}</span>
              <span class="text-xs t-text-muted">{{ isHandled(lead) ? "Handled" : "New" }}</span>
            </div>
            <div class="flex items-center gap-2">
              <AppStatusPicker
                :model-value="isHandled(lead) ? 'resolved' : 'open'"
                :options="LEAD_STATUS"
                noun="lead"
                :saving="saving.is(lead.id)"
                data-testid="lead-status"
                @update:model-value="(v: string) => setStatus(lead.id, v === 'resolved' ? 'resolved' : 'open')"
              />
              <p class="font-medium t-text">{{ nameOf(lead) }}</p>
            </div>
            <div class="flex flex-wrap items-center gap-x-4 gap-y-0.5 mt-1 text-sm">
              <a
                v-if="meta(lead).visitor_email"
                :href="`mailto:${meta(lead).visitor_email}`"
                class="t-link inline-flex items-center gap-1"
              >
                <Icon name="lucide:mail" class="w-3.5 h-3.5" />
                {{ meta(lead).visitor_email }}
              </a>
              <a
                v-if="meta(lead).visitor_phone"
                :href="`tel:${meta(lead).visitor_phone}`"
                class="t-link inline-flex items-center gap-1"
              >
                <Icon name="lucide:phone" class="w-3.5 h-3.5" />
                {{ meta(lead).visitor_phone }}
              </a>
            </div>
            <p v-if="lead.description" class="mt-2 text-sm t-text-secondary whitespace-pre-wrap">
              {{ lead.description }}
            </p>
          </div>

          <div class="shrink-0">
            <AppButton
              v-if="!isHandled(lead)"
              size="sm"
              variant="outline"
              :saving="saving.is(lead.id)"
              data-testid="lead-desk-handled"
              @click="setStatus(lead.id, 'resolved')"
            >
              <Icon name="lucide:check" class="w-4 h-4 mr-1.5" />
              Mark handled
            </AppButton>
            <AppButton
              v-else
              size="sm"
              variant="ghost"
              :saving="saving.is(lead.id)"
              @click="setStatus(lead.id, 'open')"
            >
              Reopen
            </AppButton>
          </div>
        </div>
      </div>
    </PageContainer>

    <LeadsLeadSheet v-model:open="sheetOpen" :lead="sheetLead" :save="setStatus" />
  </div>
</template>
