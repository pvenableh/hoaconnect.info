<script setup lang="ts">
import { navEntry } from "#core/shared/nav/registry";
import { emailListDate } from "#core/shared/email/list-order";
import { emailPhoneMeta, emailStatusDot, unschedulePayload } from "#core/shared/email/list-phone";
import { createDeferredQueue } from "#core/shared/undo/deferred-commit";
import { showUndoToast } from "#core/app/utils/undo-toast";
import type { SwipeAction } from "#core/app/composables/useSwipeRow";
import type { HeaderMoreItem, SplitItem } from "@/components/App/header-types";
import { DropdownMenuItem } from "@/components/ui/dropdown-menu";
import { toast } from "vue-sonner";
import { Dialog, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import type { HoaEmail } from "#core/types/directus";
import type { EmailListResponse } from "#core/app/composables/useEmailSystem";
import { failureReason } from "#core/shared/failure-reason";

const { navigateToOrg, buildOrgPath } = useOrgNavigation();
const comms = useCommsBase();
const emailSystem = useEmailSystem();

// Declared before the await: composables must not run after a top-level await.
const activeTab = useTabQuery({
  values: ["all", "sent", "scheduled", "drafts"],
  fallback: "all",
});
// Below 768 px, after mount (usePhoneLayout), so the server's desk HTML hydrates.
const phone = usePhoneLayout();
// Phones lead with Sent · Scheduled · Drafts: "all" (the desk's default and
// old links) reads as Sent there; a query naming one of the three is kept.
const shownTab = computed<string>({
  get: () => (phone.value && activeTab.value === "all" ? "sent" : activeTab.value),
  set: (v) => (activeTab.value = v as typeof activeTab.value),
});

// Awaited so the org is loaded during SSR.
const { currentOrg, selectedOrgId, isLoading } = await useSelectedOrg();

// Computed organization from the composable
const organization = computed(() => currentOrg.value?.organization || null);
const orgId = computed(() => selectedOrgId.value);

// Pagination
const currentPage = ref(1);
const pageLimit = 20;

// Search by subject: what is typed, and what the list reads (after a pause).
const searchText = ref("");
const search = ref("");
let searchTimer: ReturnType<typeof setTimeout> | undefined;
watch(searchText, (v) => {
  clearTimeout(searchTimer);
  searchTimer = setTimeout(() => {
    search.value = v.trim();
    currentPage.value = 1;
  }, 300);
});

const tabItems = [
  { value: "all", label: "All", icon: "lucide:inbox" },
  { value: "sent", label: "Sent", icon: "lucide:send" },
  { value: "scheduled", label: "Scheduled", icon: "lucide:clock" },
  { value: "drafts", label: "Drafts", icon: "lucide:file-pen" },
];
const phoneTabItems = tabItems.filter((t) => t.value !== "all");

// Columns: subject identifies the email and stays on a phone; the rest is
// context that drops away rather than pushing the table sideways.
// Get status filter based on tab
const statusFilter = computed(() => {
  switch (shownTab.value) {
    case "sent":
      return "sent";
    case "scheduled":
      return "scheduled";
    case "drafts":
      return "draft";
    default:
      return undefined;
  }
});

const noEmails = (): EmailListResponse => ({
  success: false,
  emails: [],
  pagination: { page: 1, limit: 20, total: 0, totalPages: 0 },
});

// Fetch emails list
const {
  data: emailsData,
  refresh: refreshEmails,
  status: fetchStatus,
} = await useAsyncData(
  `hoa-emails-list-${orgId.value}-${activeTab.value}`,
  async () => {
    if (!orgId.value) return noEmails();

    try {
      return await emailSystem.listEmails(orgId.value, {
        status: statusFilter.value,
        page: currentPage.value,
        limit: pageLimit,
        search: search.value,
      });
    } catch (error) {
      console.error("Error fetching emails:", error);
      return noEmails();
    }
  },
  {
    watch: [orgId, shownTab, currentPage, search],
    server: false,
  }
);

// Deleted or unscheduled inside the Undo window (or written, until the refresh lands): off the list.
const held = ref(new Set<string>());
const emails = computed(() => (emailsData.value?.emails || []).filter((e: HoaEmail) => !held.value.has(e.id)));
const pagination = computed(() => emailsData.value?.pagination || { page: 1, limit: 20, total: 0, totalPages: 0 });
// The whole community's, not the page's.
const counts = computed(() => emailsData.value?.counts || { sent: 0, scheduled: 0, draft: 0, failed: 0 });
// Only until the first counts arrive; a tab switch keeps the last numbers.
const countsLoading = computed(() => !emailsData.value?.counts && (fetchStatus.value === "idle" || fetchStatus.value === "pending"));

// Delete confirmation
const showDeleteDialog = ref(false);
const deleting = useSaving();
const emailToDelete = ref<string | null>(null);
// A failed send that reached nobody can be removed too (core/shared/email/
// failed-sends.ts); the server decides, this only picks the wording.
const deletingFailed = computed(() => emails.value.find((e: HoaEmail) => e.id === emailToDelete.value)?.status === "failed");

const handleDelete = async () => {
  const id = emailToDelete.value;
  if (!id) return;

  await deleting.run(async () => {
    try {
      const failed = deletingFailed.value;
      await emailSystem.deleteEmail(id);
      toast.success(failed ? "Failed email removed" : "Email draft deleted");
      await refreshEmails();
    } catch (error: any) {
      toast.error(failureReason(error, "Failed to delete email"));
    } finally {
      showDeleteDialog.value = false;
      emailToDelete.value = null;
    }
  });
};

const confirmDelete = (id: string) => {
  emailToDelete.value = id;
  showDeleteDialog.value = true;
};

// Phone swipes (plan 2.3): a draft's Delete and a scheduled email's Unschedule
// are instant with a 6 s Undo. The row leaves at once; the write waits out the
// window (createDeferredQueue), so Undo makes no call, and the toast and the
// write share one deadline (showUndoToast). What is waiting is written when the
// page hides or the list unmounts. Nothing that sends is on a swipe.
const queue = createDeferredQueue({ onError: (k) => console.warn("[email] deferred write failed", k) });
let leaving = false;
const hide = (id: string) => (held.value = new Set(held.value).add(id));
const unhide = (id: string) => {
  const next = new Set(held.value);
  next.delete(id);
  held.value = next;
};

async function settleWrite(id: string, write: () => Promise<unknown>, failed: string) {
  try {
    await write();
    await refreshEmails();
  } catch (error: any) {
    toast.error(failureReason(error, failed));
  } finally {
    unhide(id);
  }
}

function deleteDraftLater(row: HoaEmail) {
  if (held.value.has(row.id)) return;
  hide(row.id);
  const handle = queue.defer(`delete:${row.id}`, () =>
    settleWrite(
      row.id,
      () => $fetch(`/api/email/${row.id}`, { method: "DELETE", ...(leaving ? { keepalive: true } : {}) }),
      "Couldn't delete the draft"
    )
  );
  showUndoToast("Draft deleted", {
    handle,
    description: row.subject || undefined,
    onUndone: () => unhide(row.id),
    tooLate: "The draft was already deleted.",
  });
}

/** Back to drafts: the email as saved, its content kept, `scheduled_at` cleared (save.post.ts). */
async function unscheduleNow(id: string) {
  const keep = leaving ? { keepalive: true } : {};
  const read = await $fetch<{ email: Record<string, any> }>(`/api/email/${id}`, keep);
  if (read.email?.status !== "scheduled") return;
  await $fetch("/api/email/save", { method: "POST", body: unschedulePayload(read.email, orgId.value!), ...keep });
}

function unscheduleLater(row: HoaEmail) {
  if (held.value.has(row.id) || !orgId.value) return;
  hide(row.id);
  const handle = queue.defer(`unschedule:${row.id}`, () =>
    settleWrite(row.id, () => unscheduleNow(row.id), "Couldn't unschedule the email")
  );
  showUndoToast("Moved to drafts", {
    handle,
    description: row.subject || undefined,
    onUndone: () => unhide(row.id),
    tooLate: "It was already moved to drafts.",
  });
}

function swipeActions(row: HoaEmail): SwipeAction[] {
  if (row.status === "draft") {
    return [{ label: "Delete", icon: "lucide:trash-2", tone: "danger", run: () => deleteDraftLater(row) }];
  }
  if (row.status === "scheduled") {
    return [{ label: "Unschedule", icon: "lucide:calendar-x", tone: "neutral", run: () => unscheduleLater(row) }];
  }
  return [];
}

const flush = () => {
  leaving = true;
  return queue.flush().finally(() => (leaving = false));
};
if (import.meta.client) {
  const onHide = () => void flush();
  const onVis = () => document.visibilityState === "hidden" && void flush();
  onMounted(() => {
    window.addEventListener("pagehide", onHide);
    document.addEventListener("visibilitychange", onVis);
  });
  onBeforeUnmount(() => {
    clearTimeout(searchTimer);
    window.removeEventListener("pagehide", onHide);
    document.removeEventListener("visibilitychange", onVis);
    void flush();
  });
}

// Duplicate: a copy as a draft (no schedule, counters or recipients), opened to edit.
const duplicating = useSaving();
const duplicateRow = async (id: string) => {
  await duplicating.run(async () => {
    try {
      const { draftId } = await emailSystem.duplicateEmail(id);
      toast.success("Copied to a new draft");
      await navigateToOrg(comms.path(`/compose?id=${draftId}`));
    } catch (error: any) {
      toast.error(failureReason(error, "Couldn't copy the email"));
    }
  });
};

// Navigation
const showNewSheet = ref(false);
const goToCompose = () => {
  navigateToOrg(comms.path("/compose"));
};

// Phones: "New notice" opens the compose route (a plain notice composer below
// 768 px). The desk: Compose, with Quick notice beside it.
const composeItems = computed<SplitItem[]>(() =>
  phone.value
    ? [{ label: "New notice", icon: "lucide:plus", onSelect: goToCompose, testid: "email-new-notice" }]
    : [
        { label: "New email", icon: "lucide:plus", onSelect: () => (showNewSheet.value = true), testid: "email-compose" },
        {
          label: "Quick notice",
          icon: "lucide:megaphone",
          description: "A plain notice: to, subject, body",
          onSelect: () => navigateToOrg(comms.path("/compose?mode=notice")),
          testid: "email-quick-notice",
        },
      ]
);

const goToActivity = () => {
  navigateToOrg(comms.path("/activity"));
};

const goToTemplates = () => {
  navigateToOrg(comms.path("/templates"));
};

const goToEmail = (id: string) => {
  navigateToOrg(comms.path(`/${id}`));
};

// Phones keep Templates and Activity behind the header's ⋯.
const phoneMore = computed<HeaderMoreItem[] | undefined>(() =>
  phone.value
    ? [
        ...(!comms.managed.value ? [{ label: "Templates", icon: "lucide:layout-template", onSelect: goToTemplates }] : []),
        { label: "Activity", icon: "lucide:activity", onSelect: goToActivity },
      ]
    : undefined
);

const goToPage = (page: number) => {
  currentPage.value = page;
};

// Format helpers
const formatDate = (date: string | null | undefined) => {
  if (!date) return "—";
  return new Date(date).toLocaleDateString("en-US", {
    year: "numeric",
    month: "short",
    day: "numeric",
    hour: "2-digit",
    minute: "2-digit",
  });
};

const getStatusBadgeClass = (status: string) => {
  const classes: Record<string, string> = {
    draft: "t-bg-subtle t-text-secondary",
    scheduled: "bg-info/15 text-info",
    sending: "bg-warning/15 text-warning",
    paused: "bg-warning/15 text-warning",
    sent: "bg-success/15 text-success",
    failed: "bg-destructive/15 text-destructive",
  };
  return classes[status] || classes.draft;
};

const getEmailTypeBadgeClass = (type: string) => {
  const classes: Record<string, string> = {
    basic: "t-bg-subtle t-text-secondary",
    // CATEGORICAL — the hue names the kind of email, not how it went, so these
    // keep arbitrary hues. `alert` is red because alerts are red, not because
    // anything failed; it deliberately does NOT use the destructive token,
    // which on this page means "this send failed".
    alert: "bg-red-100 text-red-700 dark:bg-red-500/20 dark:text-red-200",
    newsletter: "bg-sky-100 text-sky-700 dark:bg-sky-500/20 dark:text-sky-200",
    announcement: "bg-orange-100 text-orange-700 dark:bg-orange-500/20 dark:text-orange-200",
    reminder: "bg-amber-100 text-amber-700 dark:bg-amber-500/20 dark:text-amber-200",
    notice: "bg-emerald-100 text-emerald-700 dark:bg-emerald-500/20 dark:text-emerald-200",
  };
  return classes[type] || classes.basic;
};

useSeoMeta({
  title: "Email Management",
  description: "Send and manage emails to your HOA members",
});
</script>

<template>
  <div class="min-h-screen t-bg">
    <PageContainer>
      <!-- allow-page-title: one body for two routes — /admin/communications is Email, /manage/communications (the manager hat) is Communications; the title is the admin one -->
      <AppPageHeader
        :eyebrow="comms.managed.value ? 'Communications' : navEntry('community')?.label"
        title="Email"
        description="Alerts, newsletters, reminders, and notices for your members."
        :more="phoneMore"
      >
        <template #actions>
          <template v-if="!phone">
            <AppButton v-if="!comms.managed.value" variant="outline" @click="goToTemplates">
              <Icon name="lucide:layout-template" />
              Templates
            </AppButton>
            <AppButton variant="outline" @click="goToActivity">
              <Icon name="lucide:activity" />
              Activity
            </AppButton>
          </template>
          <AppSplitButton :items="composeItems" />
        </template>
      </AppPageHeader>

      <!-- Loading State -->
      <div v-if="isLoading" class="flex flex-col items-center py-12 gap-3">
        <span class="spinner-ios" />
        <p class="type-meta">Loading your organization…</p>
      </div>

      <!-- No Organization State -->
      <div v-else-if="!organization" class="text-center py-12">
        <Alert variant="destructive" class="max-w-md mx-auto">
          <Icon name="lucide:alert-circle" class="w-4 h-4" />
          <AlertTitle>No Organization Found</AlertTitle>
          <AlertDescription> You are not associated with any HOA organization. </AlertDescription>
        </Alert>
      </div>

      <!-- Main Content -->
      <div v-else class="space-y-6">
        <!-- Organization Info -->
        <AppCard class="max-sm:hidden">
          <div class="p-6 space-y-1.5">
            <CardTitle>{{ organization.name }}</CardTitle>
            <CardDescription v-if="organization.street_address">
              {{ organization.street_address }}
            </CardDescription>
          </div>
        </AppCard>

        <!-- Quick Stats: the desk's; a phone leads with the tabs and rows.
               Skeletons until the list is in: a 0 there read as "nothing sent". -->
        <AppStatBand v-if="!phone" class="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
          <!-- The four buckets, so they add up; the tabs below already show the total. -->
          <AppStatCard label="Sent" :loading="countsLoading" :value="counts.sent" icon="lucide:check-circle" />
          <AppStatCard label="Scheduled" :loading="countsLoading" :value="counts.scheduled" icon="lucide:clock" />
          <AppStatCard label="Drafts" :loading="countsLoading" :value="counts.draft" icon="lucide:file-edit" />
          <AppStatCard label="Failed" :loading="countsLoading" :value="counts.failed" icon="lucide:alert-triangle" />
        </AppStatBand>

        <AppInput
          v-model="searchText"
          type="search"
          placeholder="Search emails by subject"
          aria-label="Search emails by subject"
          data-testid="email-search"
        />

        <AppTabLine v-if="phone" v-model="shownTab" :items="phoneTabItems" label="Email views" />
        <AppTabLine v-else v-model="activeTab" :items="tabItems" label="Email views" />

        <!-- Emails List: one grouped list, the row opens the email -->
        <div class="space-y-4">
          <!-- Loading — content-shaped skeleton -->
          <WidgetRowSkeleton v-if="fetchStatus === 'idle' || fetchStatus === 'pending'" :rows="6" :avatar="false" />

          <!-- Phones: grouped rows with a status dot; drafts swipe Delete and
                   scheduled emails swipe Unschedule, both also in the row's ⋯. -->
          <AppSwipeList v-else-if="phone && emails.length" as="ul" class="ios-card overflow-hidden divide-y" data-testid="email-phone-list">
            <AppSwipeRow
              v-for="row in emails"
              :key="row.id"
              as="li"
              :label="row.subject || 'Email'"
              :trailing="swipeActions(row)"
              :data-email-id="row.id"
              data-testid="email-phone-row"
            >
              <AppGroupedRow
                :to="buildOrgPath(comms.path(`/${row.id}`))"
                :title="row.subject || '(No subject)'"
                :meta="emailPhoneMeta(row)"
                :status="emailStatusDot(row.status).tone"
                :status-label="emailStatusDot(row.status).label"
                data-record-row
              />
              <template v-if="row.status === 'failed'" #menu>
                <DropdownMenuItem
                  class="min-h-[44px] cursor-pointer gap-2 text-destructive focus:text-destructive"
                  data-testid="email-remove-failed"
                  @select="confirmDelete(row.id)"
                >
                  <Icon name="lucide:trash-2" class="size-4" />
                  Remove
                </DropdownMenuItem>
              </template>
            </AppSwipeRow>
          </AppSwipeList>

          <AppGroupedList v-else-if="emails.length">
            <div v-for="row in emails" :key="row.id" data-record-row class="flex items-center gap-2 pr-3">
              <!-- allow-raw-button: the whole grouped row is the tap target that opens the email -->
              <button
                type="button"
                class="ios-press flex min-h-[44px] min-w-0 flex-1 items-center gap-3 px-4 py-3 text-left"
                @click="goToEmail(row.id)"
              >
                <span class="min-w-0 flex-1">
                  <span class="type-card block truncate">{{ row.subject }}</span>
                  <span class="type-meta block truncate">
                    <span
                      class="mr-1 inline-flex items-center rounded-md px-2 py-0.5 text-xs font-medium capitalize"
                      :class="getEmailTypeBadgeClass(row.email_type || 'basic')"
                      >{{ row.email_type || "basic" }}</span
                    >
                    <template v-if="row.status === 'sent' || row.status === 'failed'">
                      <span class="text-success">{{ row.delivered_count || 0 }}</span
                      >/{{ row.recipient_count || 0 }}
                      <span v-if="row.failed_count" class="text-destructive">({{ row.failed_count }} failed)</span>
                      ·
                    </template>
                    {{ formatDate(emailListDate(row)) }}
                  </span>
                </span>
                <span
                  class="inline-flex shrink-0 items-center px-2 py-1 text-xs font-medium rounded-md capitalize"
                  :class="getStatusBadgeClass(row.status || 'draft')"
                >
                  {{ row.status || "draft" }}
                </span>
              </button>
              <AppButton
                variant="ghost"
                size="icon-sm"
                aria-label="Duplicate email"
                data-testid="email-duplicate"
                @click="duplicateRow(row.id)"
              >
                <Icon name="lucide:copy" />
              </AppButton>
              <AppButton
                v-if="row.status === 'draft' || row.status === 'failed'"
                variant="ghost"
                size="icon-sm"
                :aria-label="row.status === 'draft' ? 'Delete draft' : 'Remove failed email'"
                @click="confirmDelete(row.id)"
              >
                <Icon name="lucide:trash-2" class="text-destructive" />
              </AppButton>
            </div>
          </AppGroupedList>

          <!-- First run is only the "all" tab; the other tabs being empty just
                   means nothing has reached that state yet. -->
          <AppEmptyState
            v-else-if="search"
            icon="lucide:search"
            title="No emails match"
            :description="`Nothing in ${shownTab === 'all' ? 'your emails' : shownTab} has “${search}” in its subject.`"
          />
          <AppEmptyState
            v-else-if="shownTab === 'all'"
            icon="lucide:mail"
            title="Email your community"
            description="Write your first email to reach everyone in the community."
            :steps="['Compose a message and choose who receives it', 'Send it now or save a draft', 'Follow delivery in the activity log']"
            size="sm"
          >
            <template #actions>
              <AppButton @click="goToCompose">
                <Icon name="lucide:plus" />
                Compose Email
              </AppButton>
            </template>
          </AppEmptyState>
          <AppEmptyState
            v-else
            icon="lucide:mail"
            :title="`Nothing in ${shownTab}`"
            description="Emails appear here once they reach this state."
          >
            <AppButton @click="goToCompose">
              <Icon name="lucide:plus" />
              Compose an email
            </AppButton>
          </AppEmptyState>

          <!-- Pagination -->
          <div v-if="pagination.totalPages > 1" class="flex flex-wrap justify-between items-center gap-2">
            <p class="text-sm t-text-secondary">
              Showing {{ (pagination.page - 1) * pagination.limit + 1 }} to
              {{ Math.min(pagination.page * pagination.limit, pagination.total) }} of {{ pagination.total }} emails
            </p>
            <div class="flex gap-2">
              <AppButton variant="outline" size="sm" :disabled="pagination.page <= 1" @click="goToPage(pagination.page - 1)">
                Previous
              </AppButton>
              <AppButton
                variant="outline"
                size="sm"
                :disabled="pagination.page >= pagination.totalPages"
                @click="goToPage(pagination.page + 1)"
              >
                Next
              </AppButton>
            </div>
          </div>
        </div>
      </div>

      <EmailNewEmailSheet v-model:open="showNewSheet" :org-id="orgId" />

      <!-- Delete Confirmation Dialog -->
      <Dialog :open="showDeleteDialog" @update:open="(v) => deleting.active.value || (showDeleteDialog = v)">
        <AppDialogContent>
          <DialogHeader>
            <DialogTitle>{{ deletingFailed ? "Remove Failed Email" : "Delete Draft" }}</DialogTitle>
            <DialogDescription>
              <template v-if="deletingFailed">
                This email reached nobody. Removing it takes it off the list for good, along with its failed recipient rows. This action
                cannot be undone.
              </template>
              <template v-else> Are you sure you want to delete this email draft? This action cannot be undone. </template>
            </DialogDescription>
          </DialogHeader>
          <DialogFooter :ref="deleting.root">
            <AppButton variant="outline" @click="showDeleteDialog = false"> Cancel </AppButton>
            <AppButton
              variant="destructive"
              :saving="deleting.is()"
              :saving-label="deletingFailed ? 'Removing…' : 'Deleting…'"
              @click="handleDelete"
            >
              {{ deletingFailed ? "Remove" : "Delete" }}
            </AppButton>
          </DialogFooter>
        </AppDialogContent>
      </Dialog>
    </PageContainer>
  </div>
</template>
