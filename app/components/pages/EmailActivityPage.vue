<script setup lang="ts">
import { toast } from "vue-sonner";
import type { HoaEmailActivity, HoaEmail } from "#core/types/directus";
import type { DataTableSort } from "~/components/App/DataTable.vue";

const { navigateToOrg } = useOrgNavigation();
const { canWorkArea } = useCurrentDomainAccess();
const comms = useCommsBase();

// Await to ensure org is loaded during SSR
const { currentOrg, selectedOrgId, isLoading } = await useSelectedOrg();

// Access control
// Admins, and anyone who works Communications (a manager grant, or a helper or committee).
const hasAccess = computed(() => canWorkArea("communications"));

// Computed organization from the composable
const organization = computed(() => currentOrg.value?.organization || null);
const orgId = computed(() => selectedOrgId.value);

// State
const activities = ref<HoaEmailActivity[]>([]);
const emails = ref<HoaEmail[]>([]);
const loading = ref(true);
const loadingMore = ref(false);
const searchQuery = ref("");
const eventFilter = ref<string>("all");
const emailFilter = ref<string>("all");

// Pagination state for infinite scroll
const currentPage = ref(0);
const hasMore = ref(true);

// Total counts from database (for accurate stats)
const totalCounts = ref({
  total: 0,
  delivered: 0,
  open: 0,
  click: 0,
  bounce: 0,
});

// Computed stats from loaded data
const loadedStats = computed(() => {
  const total = activities.value.length;
  const opens = activities.value.filter((a) => a.event === "open").length;
  const clicks = activities.value.filter((a) => a.event === "click").length;
  const bounces = activities.value.filter((a) => a.event === "bounce").length;
  const delivered = activities.value.filter((a) => a.event === "delivered").length;

  return { total, opens, clicks, bounces, delivered };
});

// Event options
const eventOptions = [
  { label: "All Events", value: "all" },
  { label: "Delivered", value: "delivered", color: "green", icon: "lucide:check-circle" },
  { label: "Opened", value: "open", color: "blue", icon: "lucide:mail-open" },
  { label: "Clicked", value: "click", color: "purple", icon: "lucide:mouse-pointer-click" },
  { label: "Bounced", value: "bounce", color: "red", icon: "lucide:alert-triangle" },
  { label: "Processed", value: "processed", color: "gray", icon: "lucide:loader" },
  { label: "Deferred", value: "deferred", color: "yellow", icon: "lucide:clock" },
  { label: "Dropped", value: "dropped", color: "orange", icon: "lucide:x-circle" },
  { label: "Spam Report", value: "spam_report", color: "red", icon: "lucide:flag" },
  { label: "Unsubscribe", value: "unsubscribe", color: "gray", icon: "lucide:user-minus" },
];

// Computed
const filteredActivities = computed(() => {
  let result = activities.value;

  if (eventFilter.value !== "all") {
    result = result.filter((a) => a.event === eventFilter.value);
  }

  if (emailFilter.value !== "all") {
    result = result.filter((a) => {
      const recipient = a.email_recipient;
      if (typeof recipient === "object" && recipient) {
        const email = recipient.email;
        if (typeof email === "object" && email) {
          return String(email.id) === emailFilter.value;
        }
        return String(recipient.email) === emailFilter.value;
      }
      return false;
    });
  }

  if (searchQuery.value) {
    const query = searchQuery.value.toLowerCase();
    result = result.filter(
      (a) =>
        a.email?.toLowerCase().includes(query) ||
        (typeof a.member === "object" &&
          a.member?.first_name?.toLowerCase().includes(query)) ||
        (typeof a.member === "object" &&
          a.member?.last_name?.toLowerCase().includes(query))
    );
  }

  return result;
});

const emailOptions = computed(() => {
  return [
    { label: "All Emails", value: "all" },
    ...emails.value.map((e) => ({
      label: e.subject || `Email ${e.id}`,
      value: String(e.id),
    })),
  ];
});

// Methods — one route (/api/org/communications/activity, docs/spec-delegation.md)
// reads the counts, a page of events and the sent emails with the app's token,
// so a helper holding Communications sees what an admin sees.
interface ActivityPage {
  activities: HoaEmailActivity[];
  hasMore: boolean;
  emails?: HoaEmail[];
  counts?: typeof totalCounts.value;
}

async function fetchActivities(reset = false) {
  if (reset) {
    currentPage.value = 0;
    activities.value = [];
    hasMore.value = true;
  }

  if (!hasMore.value && !reset) return;
  if (!orgId.value) return;

  loading.value = reset || activities.value.length === 0;
  loadingMore.value = !reset && activities.value.length > 0;

  try {
    const res = await $fetch<ActivityPage>("/api/org/communications/activity", {
      query: { orgId: orgId.value, page: currentPage.value },
    });
    const newActivities = res.activities || [];
    activities.value = reset ? newActivities : [...activities.value, ...newActivities];
    if (res.counts) totalCounts.value = res.counts;
    if (res.emails) emails.value = res.emails;
    hasMore.value = res.hasMore;
    currentPage.value++;
  } catch (error: any) {
    console.error("Failed to fetch activities:", error);
    toast.error("Failed to load email activity");
  } finally {
    loading.value = false;
    loadingMore.value = false;
  }
}

// This used to return a bare hue that the template interpolated into
// `text-${hue}-500`. Tailwind never sees a class assembled at runtime, so every
// one of those icons had been rendering uncoloured — found by looking at the
// generated CSS, not by reading the code. Whole class names, and status
// meanings instead of hues, so both modes are handled for free.
function getEventColorClass(event?: string): string {
  const colorMap: Record<string, string> = {
    delivered: "text-success",
    open: "text-info",
    click: "text-info",
    bounce: "text-destructive",
    processed: "t-text-muted",
    deferred: "text-warning",
    dropped: "text-warning",
    spam_report: "text-destructive",
    unsubscribe: "t-text-muted",
    group_unsubscribe: "t-text-muted",
    group_resubscribe: "text-success",
  };
  return colorMap[event || ""] || "t-text-muted";
}

function getEventIcon(event?: string): string {
  const iconMap: Record<string, string> = {
    delivered: "lucide:check-circle",
    open: "lucide:mail-open",
    click: "lucide:mouse-pointer-click",
    bounce: "lucide:alert-triangle",
    processed: "lucide:loader",
    deferred: "lucide:clock",
    dropped: "lucide:x-circle",
    spam_report: "lucide:flag",
    unsubscribe: "lucide:user-minus",
    group_unsubscribe: "lucide:users-minus",
    group_resubscribe: "lucide:user-plus",
  };
  return iconMap[event || ""] || "lucide:mail";
}

function formatDate(date?: string | null): string {
  if (!date) return "-";
  return new Date(date).toLocaleDateString("en-US", {
    month: "short",
    day: "numeric",
    hour: "numeric",
    minute: "2-digit",
  });
}

function getMemberName(activity: HoaEmailActivity): string {
  if (typeof activity.member === "object" && activity.member) {
    return `${activity.member.first_name || ""} ${activity.member.last_name || ""}`.trim();
  }
  return activity.email || "Unknown";
}

// The desk keeps every column. A phone row (the W5.3 contract, plan 2.9
// "Tables") is who it happened to and when, then the event as a status dot and
// which email; the clicked URL stays on the desk.
const activityColumns = [
  { key: "event", label: "Event", sortable: true },
  { key: "recipient", label: "Recipient", sortable: true, value: (a: HoaEmailActivity) => getMemberName(a) },
  { key: "subject", label: "Email", value: (a: HoaEmailActivity) => getEmailSubject(a) },
  { key: "clicked_url", label: "Clicked URL" },
  { key: "date_created", label: "Time", sortable: true },
];
const activityPhone = { primary: "recipient", trailing: "date_created", status: "event", meta: ["subject"] };
const PHONE_PAGE = 25;

// The event as a status dot on a phone: delivery outcomes are semantic.
function eventTone(event?: string): "neutral" | "good" | "warn" | "bad" | "info" {
  const tones: Record<string, "good" | "warn" | "bad" | "info"> = {
    delivered: "good",
    group_resubscribe: "good",
    open: "info",
    click: "info",
    deferred: "warn",
    dropped: "warn",
    bounce: "bad",
    spam_report: "bad",
  };
  return tones[event || ""] || "neutral";
}
function eventLabel(event?: string): string {
  return eventOptions.find((o) => o.value === event)?.label
    ?? (event ? event.replace(/_/g, " ").replace(/^\w/, (c) => c.toUpperCase()) : "Event");
}

// Phones: one Filter button opening a sheet (event, email and sort), applied
// filters as chips under the search (W5.2). The desk keeps its inline row.
const { isCompact } = useWidthClass();
const filtersOpen = ref(false);
const sort = ref<DataTableSort | null>(null);
const sortItems = [
  { value: "none", label: "Newest first" },
  { value: "date_created:asc", label: "Oldest first" },
  { value: "recipient:asc", label: "Recipient, A to Z" },
  { value: "event:asc", label: "Event, A to Z" },
];
const sortValue = computed({
  get: () => (sort.value ? `${sort.value.key}:${sort.value.dir}` : "none"),
  set: (v: string) => {
    const [key, dir] = v.split(":");
    sort.value = key && key !== "none" ? { key, dir: dir === "desc" ? "desc" : "asc" } : null;
  },
});
const filterChips = computed(() => {
  const chips: { key: string; label: string }[] = [];
  if (eventFilter.value !== "all") chips.push({ key: "event", label: eventLabel(eventFilter.value) });
  if (emailFilter.value !== "all") {
    chips.push({ key: "email", label: emailOptions.value.find((o) => o.value === emailFilter.value)?.label ?? "One email" });
  }
  return chips;
});
function removeChip(key: string) {
  if (key === "event") eventFilter.value = "all";
  if (key === "email") emailFilter.value = "all";
}
function clearFilters() {
  eventFilter.value = "all";
  emailFilter.value = "all";
}

function getEmailSubject(activity: HoaEmailActivity): string {
  if (typeof activity.email_recipient === "object" && activity.email_recipient) {
    const email = activity.email_recipient.email;
    if (typeof email === "object" && email) {
      return email.subject || `Email #${email.id}`;
    }
  }
  return "-";
}

async function refreshData() {
  await fetchActivities(true);
}

// Infinite scroll handler
const scrollContainer = ref<HTMLElement | null>(null);

function handleScroll() {
  if (!scrollContainer.value || loadingMore.value || !hasMore.value) return;

  const { scrollTop, scrollHeight, clientHeight } = scrollContainer.value;
  const scrollPercentage = (scrollTop + clientHeight) / scrollHeight;

  // Load more when scrolled 80% down
  if (scrollPercentage > 0.8) {
    fetchActivities(false);
  }
}

// Navigation
const goToEmails = () => {
  navigateToOrg(comms.path());
};

// Initialize
onMounted(() => {
  if (hasAccess.value) {
    refreshData();
  }
});

useSeoMeta({
  title: "Email Activity",
  description: "Track email opens, clicks, bounces, and delivery status",
});
</script>

<template>
  <div class="min-h-screen t-bg">
    <PageContainer>
        <CommunicationsTabs />
        <!-- Header -->
        <div class="flex flex-col md:flex-row md:items-center md:justify-between mb-8">
          <div>
            <h1 class="text-3xl font-bold mb-2">Email Activity</h1>
            <p class="t-text-secondary">
              Track email opens, clicks, bounces, and delivery status
            </p>
          </div>
          <div class="mt-4 md:mt-0 flex gap-3">
            <AppButton variant="outline" :disabled="loading" @click="refreshData">
              <Icon
                name="lucide:refresh-cw"
                class="w-4 h-4 mr-2"
                :class="{ 'animate-spin': loading }"
              />
              Refresh
            </AppButton>
            <AppButton variant="outline" @click="goToEmails">
              <Icon name="lucide:mail" class="w-4 h-4 mr-2" />
              Emails
            </AppButton>
          </div>
        </div>

        <!-- Loading State -->
        <div v-if="isLoading" class="text-center py-12">
          <Icon name="lucide:loader-2" class="w-8 h-8 animate-spin mx-auto mb-4" />
          <p class="text-sm t-text-secondary">Loading your organization...</p>
        </div>

        <!-- No Organization State -->
        <div v-else-if="!organization" class="text-center py-12">
          <Alert variant="destructive" class="max-w-md mx-auto">
            <Icon name="lucide:alert-circle" class="w-4 h-4" />
            <AlertTitle>No Organization Found</AlertTitle>
            <AlertDescription>
              You are not associated with any HOA organization.
            </AlertDescription>
          </Alert>
        </div>

        <!-- Access Denied -->
        <div v-else-if="!hasAccess" class="text-center py-12">
          <Icon name="lucide:shield-x" class="w-16 h-16 text-destructive mx-auto mb-4" />
          <h2 class="text-xl font-semibold mb-2">Access Denied</h2>
          <p class="t-text-secondary">
            You don't have permission to view email activity.
          </p>
        </div>

        <!-- Main Content -->
        <template v-else>
          <!-- Stats Cards with Total Counts -->
          <AppStatBand class="grid grid-cols-2 md:grid-cols-5 gap-4 mb-6">
            <AppStatCard
              label="Total events"
              :value="totalCounts.total.toLocaleString()"
              :description="activities.length < totalCounts.total ? `${activities.length.toLocaleString()} loaded` : undefined"
              icon="lucide:activity"
            />
            <AppStatCard
              label="Delivered"
              :value="totalCounts.delivered.toLocaleString()"
              :description="loadedStats.delivered < totalCounts.delivered && totalCounts.delivered > 0 ? `${loadedStats.delivered.toLocaleString()} in view` : undefined"
              icon="lucide:mail-check"
            />
            <AppStatCard
              label="Opens"
              :value="totalCounts.open.toLocaleString()"
              :description="totalCounts.delivered > 0 ? `${Math.round((totalCounts.open / totalCounts.delivered) * 100)}% open rate` : undefined"
              icon="lucide:mail-open"
            />
            <AppStatCard
              label="Clicks"
              :value="totalCounts.click.toLocaleString()"
              :description="totalCounts.open > 0 ? `${Math.round((totalCounts.click / totalCounts.open) * 100)}% click rate` : undefined"
              icon="lucide:mouse-pointer-click"
            />
            <AppStatCard
              label="Bounces"
              :value="totalCounts.bounce.toLocaleString()"
              :description="totalCounts.delivered > 0 ? `${Math.round((totalCounts.bounce / (totalCounts.delivered + totalCounts.bounce)) * 100)}% bounce rate` : undefined"
              icon="lucide:mail-x"
            />
          </AppStatBand>

          <!-- Filters: a sheet on a phone (W5.2), the inline row at the desk -->
          <div v-if="isCompact" class="mb-4 space-y-3" data-testid="activity-phone-filters">
            <div class="flex flex-wrap items-start gap-2">
              <AppInput
                v-model="searchQuery"
                type="search"
                placeholder="Search by email or name..."
                class="flex-1 min-w-0"
              >
                <template #leading>
                  <Icon name="lucide:search" class="w-4 h-4 t-text-muted" />
                </template>
              </AppInput>
              <AppFilterSheet
                v-model:open="filtersOpen"
                v-model:sort="sortValue"
                title="Filter activity"
                :chips="filterChips"
                :sort-items="sortItems"
                @remove="removeChip"
                @clear="clearFilters"
              >
                <div class="flex flex-col gap-1.5">
                  <Label for="activity-filter-event" class="type-label t-text-muted">Event</Label>
                  <Select v-model="eventFilter">
                    <AppSelectTrigger id="activity-filter-event" class="w-full rounded-md" data-testid="activity-filter-event">
                      <SelectValue placeholder="Filter by event" />
                    </AppSelectTrigger>
                    <AppSelectContent>
                      <SelectItem v-for="option in eventOptions" :key="option.value" :value="option.value">
                        {{ option.label }}
                      </SelectItem>
                    </AppSelectContent>
                  </Select>
                </div>
                <div class="flex flex-col gap-1.5">
                  <Label for="activity-filter-email" class="type-label t-text-muted">Email</Label>
                  <Select v-model="emailFilter">
                    <AppSelectTrigger id="activity-filter-email" class="w-full rounded-md" data-testid="activity-filter-email">
                      <SelectValue placeholder="Filter by email" />
                    </AppSelectTrigger>
                    <AppSelectContent>
                      <SelectItem v-for="option in emailOptions" :key="option.value" :value="option.value">
                        {{ option.label }}
                      </SelectItem>
                    </AppSelectContent>
                  </Select>
                </div>
              </AppFilterSheet>
            </div>
          </div>
          <div v-else class="flex flex-col sm:flex-row gap-4 mb-6">
            <AppInput
              v-model="searchQuery"
              placeholder="Search by email or name..."
              class="flex-1 max-w-md"
            >
              <template #leading>
                <Icon name="lucide:search" class="w-4 h-4 t-text-muted" />
              </template>
            </AppInput>
            <Select v-model="eventFilter">
              <AppSelectTrigger class="w-40">
                <SelectValue placeholder="Filter by event" />
              </AppSelectTrigger>
              <AppSelectContent>
                <SelectItem
                  v-for="option in eventOptions"
                  :key="option.value"
                  :value="option.value"
                >
                  {{ option.label }}
                </SelectItem>
              </AppSelectContent>
            </Select>
            <Select v-model="emailFilter">
              <AppSelectTrigger class="w-60">
                <SelectValue placeholder="Filter by email" />
              </AppSelectTrigger>
              <AppSelectContent>
                <SelectItem
                  v-for="option in emailOptions"
                  :key="option.value"
                  :value="option.value"
                >
                  {{ option.label }}
                </SelectItem>
              </AppSelectContent>
            </Select>
          </div>

          <!-- Activity Table with Infinite Scroll -->
          <AppCard>
            <CardContent class="p-0">
              <!-- A phone scrolls the page, not a box inside it: "Show more", then Load More. -->
              <div
                ref="scrollContainer"
                class="sm:max-h-[60vh] sm:overflow-y-auto"
                @scroll="handleScroll"
              >
                <AppDataTable
                  v-model:sort="sort"
                  class="px-2 pb-2"
                  :columns="activityColumns"
                  :rows="filteredActivities"
                  :phone="activityPhone"
                  :phone-page-size="PHONE_PAGE"
                  :loading="loading"
                  :filtered="eventFilter !== 'all' || emailFilter !== 'all' || !!searchQuery"
                  sticky-header
                  empty-title="No activity yet"
                  empty-description="Email activity appears here once emails are sent and tracked."
                  empty-icon="lucide:inbox"
                >
                  <template #cell-event="{ row }">
                    <AppStatusDot v-if="isCompact" :tone="eventTone(row.event)" :label="eventLabel(row.event)" />
                    <div v-else class="flex items-center gap-2">
                      <Icon
                        :name="getEventIcon(row.event)"
                        :class="getEventColorClass(row.event)"
                        class="w-5 h-5"
                      />
                      <AppBadge
                        :variant="row.event === 'bounce' ? 'destructive' : 'secondary'"
                        class="capitalize"
                      >
                        {{ row.event }}
                      </AppBadge>
                    </div>
                  </template>
                  <template #cell-recipient="{ row }">
                    <p class="font-medium text-sm" :class="{ truncate: isCompact }">{{ getMemberName(row) }}</p>
                    <p v-if="!isCompact" class="text-xs t-text-muted">{{ row.email }}</p>
                  </template>
                  <template #cell-clicked_url="{ value }">
                    <a
                      v-if="value"
                      :href="value as string"
                      target="_blank"
                      rel="noopener"
                      class="text-xs t-text-accent hover:underline truncate block max-w-[200px]"
                    >
                      {{ value }}
                    </a>
                    <span v-else class="t-text-muted">—</span>
                  </template>
                  <template #cell-date_created="{ value }">
                    <span class="text-sm t-text-secondary">{{ formatDate(value as string) }}</span>
                  </template>
                </AppDataTable>

                <!-- Load More Indicator -->
                <div v-if="loadingMore" class="flex items-center justify-center py-4">
                  <Icon
                    name="lucide:loader-2"
                    class="w-5 h-5 animate-spin t-text-muted mr-2"
                  />
                  <span class="text-sm t-text-muted">Loading more...</span>
                </div>

                <!-- End of Data -->
                <div
                  v-else-if="!hasMore && activities.length > 0"
                  class="text-center py-4 text-sm t-text-muted"
                >
                  All {{ activities.length.toLocaleString() }} events loaded
                </div>
              </div>
            </CardContent>
          </AppCard>

          <!-- Pagination Info -->
          <div class="mt-4 flex items-center justify-between text-sm t-text-muted">
            <div>
              Showing {{ filteredActivities.length.toLocaleString() }} of
              {{ activities.length.toLocaleString() }} loaded events
            </div>
            <div v-if="hasMore" class="flex items-center gap-2">
              <AppButton
                size="sm"
                variant="ghost"
                :disabled="loadingMore"
                @click="fetchActivities(false)"
              >
                <Icon name="lucide:arrow-down" class="w-4 h-4 mr-1" />
                Load More
              </AppButton>
            </div>
          </div>

          <!-- Data freshness note -->
          <p
            v-if="totalCounts.total > activities.length"
            class="mt-2 text-xs t-text-muted text-center"
          >
            Showing the most recent {{ activities.length.toLocaleString() }} of
            {{ totalCounts.total.toLocaleString() }} total events. Scroll down or click "Load
            More" to see older events.
          </p>
        </template>
      </PageContainer>
  </div>
</template>
