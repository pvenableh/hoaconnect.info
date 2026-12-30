<script setup lang="ts">
import { escapeRichText } from "#core/shared/rich-text";
import { toast } from "vue-sonner";
import { Dialog, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import type { HoaEmailsFile } from "#core/types/directus";
import { recipientChip } from "#core/shared/email/send-progress";
import { planUnknownResend } from "#core/shared/email/resend-unknown";
import { canRemoveEmail, planFailedRetry, summarizeFailures } from "#core/shared/email/failed-sends";
import {
  emailFactsSentence,
  groupRecipients,
  openedAddresses,
  recipientDot,
  type RecipientGroupKey,
} from "#core/shared/email/detail-summary";
import { failureReason } from "#core/shared/failure-reason";
import { ALL_STATUSES, filterRecipients, statusOptions } from "#core/shared/email/recipient-filter";
import { OPENS_NOTE } from "#core/shared/email/activity-totals";

const props = defineProps<{
  emailId: string;
}>();

const { navigateToOrg } = useOrgNavigation();
const comms = useCommsBase();
const emailSystem = useEmailSystem();

// Tab state
const activeTab = ref("activity");
// A control INSIDE a card, so `sm` — the page-level size would compete with the
// card's own title. Not URL-synced: this is a detail within one record, not a
// view of the page.
const tabItems = [
  { value: "activity", label: "Activity", icon: "lucide:list" },
  { value: "charts", label: "Charts", icon: "lucide:bar-chart-2" },
];

// Fetch email details
const {
  data: emailData,
  refresh,
  status: fetchStatus,
} = await useAsyncData(
  `email-detail-${props.emailId}`,
  async () => {
    try {
      return await emailSystem.getEmail(props.emailId);
    } catch (error) {
      console.error("Error fetching email:", error);
      return null;
    }
  },
  {
    immediate: true,
  }
);

const email = computed(() => emailData.value?.email || null);
/** The email as the preview frame's page: greeting, its own HTML, sign-off; plain type, and pictures that fit. */
const emailDocument = computed(
  () =>
    '<!doctype html><meta charset="utf-8"><base target="_blank">' +
    "<style>body{margin:0;font:14px/1.6 system-ui,sans-serif;color:#44403c;overflow-wrap:anywhere}img{max-width:100%;height:auto}a{color:#3b82f6}</style>" +
    (email.value?.greeting ? `<p><em>${escapeRichText(email.value.greeting)}</em></p>` : "") +
    (email.value?.content ?? "") +
    (email.value?.salutation ? `<p>${escapeRichText(email.value.salutation)},</p>` : "")
);

// The send queue (Phase 3b): while this email is sending, poll its progress
// every 5 s; when it finishes, reload the email so the counts and the rows
// catch up. A finished queued send keeps its final label.
const sendProgress = useSendProgress();
const isQueuedSend = computed(() => !!(email.value as any)?.send_run_key);
watch(
  () => [email.value?.status, isQueuedSend.value] as const,
  ([status, queued]) => {
    if (status === "sending" && queued) sendProgress.watchSend(props.emailId);
    else if (queued && !sendProgress.progress.value) sendProgress.watchSend(props.emailId);
  },
  { immediate: true }
);
watch(
  () => sendProgress.progress.value?.phase,
  (phase, prev) => {
    if (phase === "done" && prev && prev !== "done") refresh();
  }
);

// Activity data state - using manual fetch instead of useAsyncData for better control
const activityData = ref<{
  success: boolean;
  noResult: number | null;
  failed: { stats: boolean; links: boolean; feed: boolean; noResult: boolean };
  stats: {
    opens: number;
    uniqueOpens: number;
    clicks: number;
    uniqueClicks: number;
    bounces: number;
    delivered: number;
    dropped: number;
    spamReports: number;
    unsubscribes: number;
  };
  clickedUrls: Array<{ url: string; count: number }>;
  recentActivity: Array<{
    id: string;
    event: string;
    email: string;
    clickedUrl?: string;
    timestamp: string;
    recipientName?: string;
  }>;
} | null>(null);
const activityFetched = ref(false);
// A read that failed says so; it is never shown as a zero.
const activityFailed = ref(false);

// Fetch activity when email is loaded and has 'sent' status
const fetchActivity = async () => {
  if (activityFetched.value) return;
  if (!email.value || email.value.status !== "sent") return;

  try {
    const headers = useRequestHeaders(["cookie"]);
    const org = email.value.organization as any;
    const organizationId = typeof org === "string" ? org : org?.id;
    const result = await $fetch(`/api/email/${props.emailId}/activity`, {
      headers,
      query: { organizationId },
    });
    activityData.value = result as typeof activityData.value;
    activityFailed.value = false;
    activityFetched.value = true;
  } catch (error) {
    console.error("Error fetching activity:", error);
    activityFailed.value = true;
  }
};

// Trigger activity fetch when email status becomes 'sent'
watch(
  () => email.value?.status,
  async (status) => {
    if (status === "sent" && !activityFetched.value) {
      await fetchActivity();
    }
  },
  { immediate: true }
);

const activityStats = computed(() => activityData.value?.stats || null);
const clickedUrls = computed(() => activityData.value?.clickedUrls || []);
const recentActivity = computed(() => activityData.value?.recentActivity || []);

// Chart data computed properties
const deliveryChartData = computed(() => {
  if (!email.value) return [];
  const delivered = email.value.delivered_count || 0;
  const failed = email.value.failed_count || 0;
  const total = email.value.recipient_count || 0;
  const pending = Math.max(0, total - delivered - failed);

  return [
    { label: "Delivered", value: delivered, color: "#22c55e" },
    { label: "Failed", value: failed, color: "#ef4444" },
    { label: "Pending", value: pending, color: "#a1a1aa" },
  ].filter((d) => d.value > 0);
});

const engagementChartData = computed(() => {
  if (!activityStats.value) return [];

  return [
    { label: "Opens", value: activityStats.value.uniqueOpens, color: "#3b82f6" },
    { label: "Clicks", value: activityStats.value.uniqueClicks, color: "#8b5cf6" },
    { label: "Bounces", value: activityStats.value.bounces, color: "#f97316" },
    { label: "Spam Reports", value: activityStats.value.spamReports, color: "#ef4444" },
  ].filter((d) => d.value > 0);
});

const eventTypeBreakdown = computed(() => {
  if (!recentActivity.value.length) return [];

  const counts: Record<string, number> = {};
  recentActivity.value.forEach((a) => {
    counts[a.event] = (counts[a.event] || 0) + 1;
  });

  const colorMap: Record<string, string> = {
    open: "#3b82f6",
    click: "#8b5cf6",
    delivered: "#22c55e",
    bounce: "#f97316",
    dropped: "#ef4444",
    spam_report: "#dc2626",
    unsubscribe: "#d97706",
    processed: "#71717a",
    deferred: "#eab308",
  };

  return Object.entries(counts)
    .map(([event, value]) => ({
      label: event.replace(/_/g, " ").replace(/\b\w/g, (c) => c.toUpperCase()),
      value,
      color: colorMap[event] || "#71717a",
    }))
    .sort((a, b) => b.value - a.value);
});

// Delete confirmation
const showDeleteDialog = ref(false);
const deleting = useSaving();

const handleDelete = async () => {
  await deleting.run(async () => {
    try {
      const wasDraft = email.value?.status === "draft";
      await emailSystem.deleteEmail(props.emailId);
      toast.success(wasDraft ? "Email draft deleted" : "Failed email removed");
      await navigateToOrg(comms.path());
    } catch (error: any) {
      toast.error(failureReason(error, "Failed to delete email"));
    } finally {
      showDeleteDialog.value = false;
    }
  });
};

// A draft, or a failed send that reached nobody, can be removed
// (core/shared/email/failed-sends.ts); the server checks again.
const canRemove = computed(() => canRemoveEmail(email.value?.status, ((email.value as any)?.recipients ?? []) as any[]));

// Edit draft
const handleEdit = () => {
  navigateToOrg(comms.path(`/compose?id=${props.emailId}`));
};

// Duplicate: a copy as a draft with no schedule, counters or recipients, opened to edit.
const duplicating = useSaving();
const handleDuplicate = async () => {
  await duplicating.run(async () => {
    try {
      const res = await $fetch<{ draftId: string }>(`/api/email/${props.emailId}/duplicate`, { method: "POST" });
      toast.success("Copied to a new draft");
      await navigateToOrg(comms.path(`/compose?id=${res.draftId}`));
    } catch (error: any) {
      toast.error(failureReason(error, "Couldn't copy the email"));
    }
  });
};

// "Resend to these N unknown" (core/shared/email/resend-unknown.ts): only for a
// finished send, only rows SendGrid has said nothing about for an hour, and it
// makes a draft to review, never a send. The plan (W9.4) calls this "Resend to
// unopened", but the route serves only the unknown set: open tracking is read
// per event, not per recipient row, so an "unopened" draft would need a new
// route. On phones and desk alike the button opens a sheet saying who it
// reaches, and the sheet ends in a confirm naming the count.
const { confirm } = useConfirm();
const resendPlan = computed(() => {
  const e = email.value as any;
  if (!e?.send_run_key || !["sent", "failed", "scheduled"].includes(e.status)) return null;
  const plan = planUnknownResend(e.recipients ?? [], Date.now());
  return plan.memberIds.length || plan.waiting ? plan : null;
});
const resendReadyAt = computed(() => {
  const at = resendPlan.value?.readyAt;
  return at ? new Date(at).toLocaleTimeString("en-US", { hour: "numeric", minute: "2-digit" }) : null;
});
// Who the draft would reach: the unknown rows whose member is in the plan.
const resendPeople = computed(() => {
  const ids = new Set(resendPlan.value?.memberIds ?? []);
  const seen = new Set<string>();
  const out: { id: string; name: string; email: string }[] = [];
  for (const row of ((email.value as any)?.recipients ?? []) as any[]) {
    if (row.status !== "unknown") continue;
    const id = typeof row.member === "string" ? row.member : row.member?.id;
    if (!id || !ids.has(id) || seen.has(id)) continue;
    seen.add(id);
    out.push({ id, name: row.recipient_name || row.recipient_email || "Member", email: row.recipient_email || "" });
  }
  return out;
});
const peopleLabel = (n: number) => (n === 1 ? "1 person" : `${n} people`);
const resendSheetOpen = ref(false);
const resending = useSaving();
const handleResendUnknown = async () => {
  const n = resendPlan.value?.memberIds.length ?? 0;
  if (!n) return;
  const people = peopleLabel(n);
  // The sheet steps aside for the confirm, so two dialogs never trap focus at once.
  resendSheetOpen.value = false;
  const ok = await confirm({
    title: `Make a resend draft for ${people}?`,
    body: "Some of them may already have this email, so they could get it twice. Nothing is sent now: you review the draft and send it yourself.",
    confirmLabel: "Make Draft",
  });
  if (!ok) return;
  await resending.run(async () => {
    try {
      const res = await $fetch<{ draftId: string }>(`/api/email/${props.emailId}/resend-unknown`, { method: "POST" });
      toast.success(`Draft ready for ${people}`);
      await navigateToOrg(comms.path(`/compose?id=${res.draftId}`));
    } catch (error: any) {
      toast.error(failureReason(error, "Couldn't make the draft"));
    }
  });
};

// Phone-first (W9.4): a facts sentence leads, then the recipients grouped by
// what happened to them. The desk keeps its stats strip and recipient table.
const isPhone = usePhoneLayout();
const recipientRows = computed(() => ((email.value as any)?.recipients ?? []) as any[]);
const openedSet = computed(() => openedAddresses(recentActivity.value));
const factsSentence = computed(() =>
  email.value
    ? emailFactsSentence(email.value as any, recipientRows.value, {
        uniqueOpens: activityStats.value?.uniqueOpens ?? null,
        bounces: activityStats.value?.bounces ?? null,
      })
    : ""
);
const recipientGroups = computed(() => groupRecipients(recipientRows.value, openedSet.value, !!activityStats.value));
// Opens are matched to people from the latest events the activity route
// returns; when more people opened than those events name, say so.
const unmatchedOpens = computed(() => {
  const total = activityStats.value?.uniqueOpens ?? 0;
  const matched = recipientGroups.value.find((g) => g.key === "opened")?.rows.length ?? 0;
  return Math.max(0, total - matched);
});
const GROUP_PREVIEW = 5;
const expandedGroups = ref(new Set<RecipientGroupKey>());
const showAllIn = (key: RecipientGroupKey) => {
  expandedGroups.value = new Set([...expandedGroups.value, key]);
};
const groupRowsShown = (g: { key: RecipientGroupKey; rows: any[] }) =>
  expandedGroups.value.has(g.key) ? g.rows : g.rows.slice(0, GROUP_PREVIEW);

// Why a send failed, and "Retry the N that failed" (core/shared/email/
// failed-sends.ts). Like the unknown resend it makes a draft to review, never a
// send; unlike it, a failed row was refused, so nobody gets the email twice.
const failureReasons = computed(() => {
  const e = email.value as any;
  if (!e || !["sent", "failed", "scheduled"].includes(e.status)) return [];
  return summarizeFailures(e.recipients ?? []);
});
const failedCount = computed(() => failureReasons.value.reduce((n, r) => n + r.count, 0));
const retryPlan = computed(() => planFailedRetry(((email.value as any)?.recipients ?? []) as any[]));
const retrying = useSaving();
const handleRetryFailed = async () => {
  const n = retryPlan.value.memberIds.length;
  if (!n) return;
  const people = n === 1 ? "1 person" : `${n} people`;
  await retrying.run(async () => {
    try {
      const res = await $fetch<{ draftId: string }>(`/api/email/${props.emailId}/retry-failed`, { method: "POST" });
      toast.success(`Draft ready for ${people}. Review it and send.`);
      await navigateToOrg(comms.path(`/compose?id=${res.draftId}`));
    } catch (error: any) {
      toast.error(failureReason(error, "Couldn't make the draft"));
    }
  });
};

// Back to list
const handleBack = () => {
  navigateToOrg(comms.path());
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

const formatShortDate = (date: string | null | undefined) => {
  if (!date) return "—";
  return new Date(date).toLocaleDateString("en-US", {
    month: "short",
    day: "numeric",
    hour: "2-digit",
    minute: "2-digit",
  });
};

// Delivery state is SEMANTIC colour, so it rides the status tokens rather than
// a hand-picked hue — same map EmailPage already uses, so a send reads the same
// in the list and on its detail page. The tokens are `light-dark()` pairs, so
// dark mode needs no second class.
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

// The queue's chips (held back with the reason, unknown, the webhook's
// delivery outcome) — one wording, shared with the server's tests.
const CHIP_TONE: Record<string, string> = {
  ok: "bg-success/15 text-success",
  warn: "bg-warning/15 text-warning",
  bad: "bg-destructive/15 text-destructive",
  muted: "t-bg-subtle t-text-secondary",
};
const chipFor = (row: Record<string, any>) => {
  const chip = recipientChip(row);
  return { label: chip.label, class: CHIP_TONE[chip.tone] };
};

const getRecipientStatusBadgeClass = (status: string) => {
  const classes: Record<string, string> = {
    pending: "t-bg-subtle t-text-secondary",
    sent: "bg-success/15 text-success",
    delivered: "bg-success/15 text-success",
    failed: "bg-destructive/15 text-destructive",
    // A bounce is recoverable in a way a hard failure is not, so it warns
    // rather than alarms.
    bounced: "bg-warning/15 text-warning",
  };
  return classes[status] || classes.pending;
};

const recipientColumns = [
  { key: "recipient_name", label: "Name", sortable: true, class: "truncate max-w-[120px]" },
  { key: "recipient_email", label: "Email", sortable: true, hideOnMobile: true, class: "truncate max-w-[160px]" },
  { key: "status", label: "Status", sortable: true },
];

// Recipients: a status filter and a search over the rows the page holds, and a drawer
// with one person's timeline (a read only when it opens).
const recipientStatus = ref<string>(ALL_STATUSES);
const recipientQuery = ref("");
const recipientStatusOptions = computed(() => statusOptions(recipientRows.value));
const filteredRecipients = computed(() => filterRecipients(recipientRows.value, recipientStatus.value, recipientQuery.value));
const timelineOpen = ref(false);
// Shallow: the late-answer check below compares the row itself, and a deep ref would hold a proxy of it.
const timelineRow = shallowRef<Record<string, any> | null>(null);
const timelineLoading = ref(false);
const timelineFailed = ref(false);
const timelineEvents = ref<
  Array<{ id: string; event: string; clickedUrl: string | null; reason: string | null; timestamp: string | null }>
>([]);
const openTimeline = async (row: Record<string, any>) => {
  timelineRow.value = row;
  timelineOpen.value = true;
  timelineLoading.value = true;
  timelineFailed.value = false;
  timelineEvents.value = [];
  const org = email.value?.organization as any;
  try {
    const res = await $fetch<{ events: typeof timelineEvents.value }>(`/api/email/${props.emailId}/recipient-activity`, {
      query: { organizationId: typeof org === "string" ? org : org?.id, recipientId: row.id },
    });
    // The drawer may have moved on to another person while this read ran.
    if (timelineRow.value === row) timelineEvents.value = res.events;
  } catch (error) {
    console.error("Error fetching recipient timeline:", error);
    if (timelineRow.value === row) timelineFailed.value = true;
  } finally {
    if (timelineRow.value === row) timelineLoading.value = false;
  }
};

const attachmentKey = (a: string | HoaEmailsFile) => (typeof a === "string" ? a : a.id);

const attachmentFile = (a: string | HoaEmailsFile) =>
  typeof a === "object" && a && typeof a.directus_files_id === "object" ? a.directus_files_id : null;

const formatFileSize = (bytes: number) => {
  if (!bytes || bytes === 0) return "0 B";
  const units = ["B", "KB", "MB", "GB"];
  const i = Math.floor(Math.log(bytes) / Math.log(1024));
  return `${(bytes / Math.pow(1024, i)).toFixed(1)} ${units[i]}`;
};

// Opens and clicks are CATEGORICAL colour: the hue separates two kinds of
// engagement and carries no judgement, so they keep arbitrary hues. They do
// need a dark pair — these were light-only, which is dark ink on a near-white
// chip once the workspace goes dark. Everything else here is a delivery
// outcome, which is semantic, so it takes a status token.
const ENGAGEMENT_OPEN = "text-blue-700 bg-blue-100 dark:text-blue-200 dark:bg-blue-500/20";
const ENGAGEMENT_CLICK = "text-purple-700 bg-purple-100 dark:text-purple-200 dark:bg-purple-500/20";

const getActivityEventInfo = (event: string) => {
  const events: Record<string, { icon: string; color: string; label: string }> = {
    open: { icon: "lucide:eye", color: ENGAGEMENT_OPEN, label: "Opened" },
    click: { icon: "lucide:mouse-pointer-click", color: ENGAGEMENT_CLICK, label: "Clicked" },
    delivered: { icon: "lucide:check-circle", color: "text-success bg-success/15", label: "Delivered" },
    bounce: { icon: "lucide:alert-triangle", color: "text-warning bg-warning/15", label: "Bounced" },
    dropped: { icon: "lucide:x-circle", color: "text-destructive bg-destructive/15", label: "Dropped" },
    spam_report: { icon: "lucide:shield-alert", color: "text-destructive bg-destructive/15", label: "Spam Report" },
    unsubscribe: { icon: "lucide:user-minus", color: "text-warning bg-warning/15", label: "Unsubscribed" },
    processed: { icon: "lucide:send", color: "t-text-secondary t-bg-subtle", label: "Processed" },
    deferred: { icon: "lucide:clock", color: "text-warning bg-warning/15", label: "Deferred" },
  };
  return events[event] || { icon: "lucide:mail", color: "t-text-secondary t-bg-subtle", label: event };
};

useSeoMeta({
  title: computed(() => email.value?.subject || "Email Details"),
  description: "View email details and delivery status",
});

const deliveryItems = computed(() => {
  const e = email.value;
  const recipients = e?.recipient_count || 0;
  const delivered = e?.delivered_count || 0;
  const failed = e?.failed_count || 0;
  return [
    { label: "Recipients", value: recipients },
    { label: "Delivered", value: delivered },
    { label: "Failed", value: failed, tone: failed ? ("bad" as const) : ("default" as const) },
    { label: "Rate", value: `${recipients ? Math.round((delivered / recipients) * 100) : 0}%` },
  ];
});
</script>

<template>
  <div class="min-h-screen t-bg-subtle">
    <PageContainer>
      <!-- Header -->
      <div class="mb-6">
        <AppButton variant="ghost" size="sm" @click="handleBack" class="mb-4">
          <Icon name="lucide:arrow-left" class="w-4 h-4 mr-2" />
          Back to Emails
        </AppButton>
      </div>

      <!-- Loading State -->
      <div v-if="fetchStatus === 'pending'" class="text-center py-12">
        <Icon name="lucide:loader-2" class="w-8 h-8 animate-spin mx-auto mb-4" />
        <p class="text-sm t-text-secondary">Loading email...</p>
      </div>

      <!-- Not Found State -->
      <div v-else-if="!email" class="text-center py-12">
        <Alert variant="destructive" class="max-w-md mx-auto">
          <Icon name="lucide:alert-circle" class="w-4 h-4" />
          <AlertTitle>Email Not Found</AlertTitle>
          <AlertDescription> The email you're looking for doesn't exist or has been deleted. </AlertDescription>
        </Alert>
        <AppButton @click="handleBack" class="mt-4"> Back to Emails </AppButton>
      </div>

      <!-- Email Details - Two Column Layout -->
      <div v-else class="flex flex-col lg:flex-row gap-6">
        <!-- Left Column - Email Preview (max 600px) -->
        <div class="w-full lg:w-[600px] lg:flex-shrink-0 space-y-6">
          <!-- Email Header -->
          <AppCard>
            <div class="px-6">
              <div class="flex justify-between items-start">
                <div class="space-y-2">
                  <div class="flex items-center gap-2 flex-wrap">
                    <span
                      class="inline-flex items-center px-2.5 py-0.5 text-xs font-medium rounded-md capitalize"
                      :class="getStatusBadgeClass(email.status || 'draft')"
                    >
                      {{ email.status || "draft" }}
                    </span>
                    <span
                      class="inline-flex items-center px-2.5 py-0.5 text-xs font-medium rounded-md t-bg-subtle t-text-secondary capitalize"
                    >
                      {{ email.email_type }}
                    </span>
                  </div>
                  <CardTitle class="text-xl">{{ email.subject }}</CardTitle>
                  <!-- The facts sentence leads (W9.4): sent when, to how many, opened, bounced. -->
                  <AppFactsLine data-testid="email-facts">{{ factsSentence }}</AppFactsLine>
                  <CardDescription v-if="!isPhone" class="text-xs">
                    <!-- Once sent, when it went; before that, when it was written. -->
                    <template v-if="email.sent_at">Sent {{ formatDate(email.sent_at) }}</template>
                    <template v-else>{{ formatDate(email.date_created) }}</template>
                  </CardDescription>
                </div>
                <div class="flex gap-2">
                  <AppButton v-if="email.status === 'draft'" variant="outline" size="sm" @click="handleEdit">
                    <Icon name="lucide:edit" class="w-4 h-4" />
                  </AppButton>
                  <AppButton
                    variant="outline"
                    size="sm"
                    aria-label="Duplicate email"
                    :saving="duplicating.is()"
                    data-testid="detail-duplicate-email"
                    @click="handleDuplicate"
                  >
                    <Icon name="lucide:copy" class="w-4 h-4" />
                  </AppButton>
                  <AppButton
                    v-if="canRemove"
                    variant="destructive"
                    size="sm"
                    :aria-label="email.status === 'draft' ? 'Delete draft' : 'Remove failed email'"
                    data-testid="detail-remove-email"
                    @click="showDeleteDialog = true"
                  >
                    <Icon name="lucide:trash-2" class="w-4 h-4" />
                  </AppButton>
                </div>
              </div>
            </div>
          </AppCard>

          <!-- Delivery Stats -->
          <AppSummaryStrip v-if="!isPhone && (email.status === 'sent' || email.status === 'failed')" :items="deliveryItems" />

          <!-- Why it failed, and trying again -->
          <AppCard v-if="failureReasons.length" data-testid="detail-failure-reasons">
            <CardContent class="py-4 space-y-3">
              <div class="flex flex-wrap items-start gap-3">
                <div class="min-w-0 flex-1 text-sm">
                  <p class="font-medium flex items-center gap-1.5">
                    <Icon name="lucide:alert-triangle" class="w-4 h-4 text-destructive" />
                    {{ failedCount }} {{ failedCount === 1 ? "recipient" : "recipients" }} failed
                  </p>
                  <p class="t-text-secondary">
                    SendGrid refused {{ failedCount === 1 ? "this message" : "these messages" }}, so nothing reached
                    {{ failedCount === 1 ? "this person" : "these people" }}.
                  </p>
                </div>
                <AppButton
                  v-if="retryPlan.memberIds.length"
                  size="sm"
                  variant="outline"
                  :saving="retrying.is()"
                  saving-label="Making draft…"
                  data-testid="detail-retry-failed"
                  @click="handleRetryFailed"
                >
                  <Icon name="lucide:rotate-cw" class="w-4 h-4 mr-1.5" />
                  Retry {{ retryPlan.memberIds.length }} failed
                </AppButton>
              </div>
              <ul class="space-y-2">
                <li v-for="item in failureReasons" :key="item.reason" class="rounded-lg t-bg-subtle p-3 text-sm">
                  <p v-if="item.hint" class="font-medium">{{ item.hint }}</p>
                  <p class="t-text-secondary break-words" :class="item.hint ? 'text-xs mt-1' : ''">
                    <span v-if="failureReasons.length > 1 || item.count !== failedCount">{{ item.count }} × </span>{{ item.reason }}
                  </p>
                </li>
              </ul>
              <p v-if="retryPlan.memberIds.length" class="text-xs t-text-muted">
                Retry makes a draft addressed to just {{ retryPlan.memberIds.length === 1 ? "this person" : "these people" }}. Nothing is
                sent until you review it and press Send.
              </p>
            </CardContent>
          </AppCard>

          <!-- Resend to the unknown (after an hour with no SendGrid event) -->
          <AppCard v-if="resendPlan" data-testid="detail-resend-unknown">
            <CardContent class="py-4 flex flex-wrap items-center gap-3">
              <div class="min-w-0 flex-1 text-sm">
                <p class="font-medium">{{ resendPlan.memberIds.length + resendPlan.waiting }} unknown</p>
                <p class="t-text-secondary">
                  <template v-if="resendPlan.memberIds.length">
                    SendGrid hasn't reported on {{ resendPlan.memberIds.length === 1 ? "this person" : "these people" }} in over an hour, so
                    the email most likely didn't reach them.
                  </template>
                  <template v-if="resendPlan.waiting">
                    {{ resendPlan.waiting }} {{ resendPlan.waiting === 1 ? "is" : "are" }} still within the hour SendGrid gets to report,
                    until {{ resendReadyAt }}.
                  </template>
                </p>
              </div>
              <AppButton
                v-if="resendPlan.memberIds.length"
                size="sm"
                variant="outline"
                :saving="resending.is()"
                saving-label="Making draft…"
                data-testid="detail-resend-open"
                @click="resendSheetOpen = true"
              >
                <Icon name="lucide:mail-plus" class="w-4 h-4 mr-1.5" />
                Resend to {{ resendPlan.memberIds.length }} unknown
              </AppButton>
            </CardContent>
          </AppCard>

          <!-- Recipients grouped by what happened (phones, W9.4); the desk keeps its table below. -->
          <section v-if="isPhone && recipientGroups.length" class="space-y-4" data-testid="recipient-groups" aria-label="Recipients">
            <div v-for="group in recipientGroups" :key="group.key" class="space-y-2" :data-testid="`recipient-group-${group.key}`">
              <h2 class="type-section px-1">
                {{ group.label }}
                <span class="t-text-muted tabular-nums" data-testid="recipient-group-count">· {{ group.rows.length }}</span>
              </h2>
              <AppGroupedList>
                <AppGroupedRow
                  v-for="row in groupRowsShown(group)"
                  :key="row.id"
                  :title="row.recipient_name || row.recipient_email || 'Recipient'"
                  :meta="row.recipient_name ? row.recipient_email : undefined"
                  :status="recipientDot(row).tone"
                  :status-label="recipientDot(row).label"
                  :trailing="recipientDot(row).label"
                  data-testid="recipient-group-row"
                />
              </AppGroupedList>
              <AppButton
                v-if="group.rows.length > GROUP_PREVIEW && !expandedGroups.has(group.key)"
                variant="ghost"
                size="sm"
                class="w-full"
                :data-testid="`recipient-group-show-all-${group.key}`"
                @click="showAllIn(group.key)"
              >
                Show all {{ group.rows.length }}
              </AppButton>
            </div>
            <p v-if="unmatchedOpens" class="type-meta t-text-muted px-1" data-testid="recipient-opens-note">
              {{ unmatchedOpens }} more {{ unmatchedOpens === 1 ? "person" : "people" }} opened; their opens are older than the latest
              events shown here.
            </p>
          </section>

          <!-- Email Content Preview -->
          <AppCard>
            <div class="px-6">
              <CardTitle class="text-sm font-medium t-text-secondary">Email Preview</CardTitle>
            </div>
            <CardContent class="p-0">
              <div class="border rounded-lg overflow-hidden t-bg-subtle">
                <div class="max-w-[600px] mx-auto bg-white">
                  <div class="p-4">
                    <!-- A sandboxed frame, not v-html: an email may be raw HTML with its own
                           styles. No scripts and no origin of ours; its links open in a tab. -->
                    <iframe
                      :srcdoc="emailDocument"
                      sandbox="allow-popups allow-popups-to-escape-sandbox"
                      title="Email preview"
                      class="block w-full h-[60vh] bg-white"
                      data-testid="email-preview"
                    />
                  </div>
                </div>
              </div>
            </CardContent>
          </AppCard>

          <!-- Attachments -->
          <AppCard v-if="email.attachments && email.attachments.length > 0">
            <div class="px-6">
              <CardTitle class="text-sm font-medium flex items-center gap-2">
                <Icon name="lucide:paperclip" class="w-4 h-4" />
                Attachments ({{ email.attachments.length }})
              </CardTitle>
            </div>
            <CardContent class="pt-0">
              <div class="space-y-1">
                <div
                  v-for="attachment in email.attachments"
                  :key="attachmentKey(attachment)"
                  class="flex items-center gap-2 p-2 t-bg-subtle rounded text-sm"
                >
                  <Icon name="lucide:file" class="w-4 h-4 t-text-muted" />
                  <span class="truncate flex-1">
                    {{ attachmentFile(attachment)?.filename_download || "Attachment" }}
                  </span>
                  <span class="text-xs t-text-muted">
                    {{ formatFileSize(attachmentFile(attachment)?.filesize) }}
                  </span>
                </div>
              </div>
            </CardContent>
          </AppCard>

          <!-- Send progress (the send queue) -->
          <AppCard v-if="isQueuedSend && sendProgress.progress.value" data-testid="detail-send-progress">
            <CardContent class="py-4">
              <CommunicationsSendProgress
                :progress="sendProgress.progress.value"
                :resuming="sendProgress.resuming.value"
                :resume-error="sendProgress.resumeError.value"
                @resume="sendProgress.resume()"
              />
            </CardContent>
          </AppCard>

          <!-- Recipients List (the desk) -->
          <AppCard v-if="!isPhone && email.recipients && email.recipients.length > 0">
            <div class="px-6">
              <CardTitle class="text-sm font-medium">
                Recipients ({{
                  filteredRecipients.length === email.recipients.length
                    ? email.recipients.length
                    : `${filteredRecipients.length} of ${email.recipients.length}`
                }})
              </CardTitle>
            </div>
            <CardContent class="pt-0">
              <div class="flex flex-col sm:flex-row gap-2 mb-3" data-testid="recipient-filters">
                <AppInput v-model="recipientQuery" type="search" placeholder="Search by name or email..." class="flex-1 min-w-0">
                  <template #leading>
                    <Icon name="lucide:search" class="w-4 h-4 t-text-muted" />
                  </template>
                </AppInput>
                <Select v-model="recipientStatus">
                  <AppSelectTrigger class="sm:w-56" aria-label="Filter recipients by status" data-testid="recipient-status-filter">
                    <SelectValue placeholder="All statuses" />
                  </AppSelectTrigger>
                  <AppSelectContent>
                    <SelectItem :value="ALL_STATUSES">All statuses</SelectItem>
                    <SelectItem v-for="option in recipientStatusOptions" :key="option.value" :value="option.value">
                      {{ option.label }} ({{ option.count }})
                    </SelectItem>
                  </AppSelectContent>
                </Select>
              </div>
              <div class="max-h-60 overflow-y-auto">
                <AppDataTable
                  :columns="recipientColumns"
                  :rows="filteredRecipients"
                  sticky-header
                  empty-title="No recipients match"
                  empty-description="Try another status or search."
                  empty-icon="lucide:users"
                  @row-click="openTimeline"
                >
                  <template #cell-recipient_name="{ value }">{{ value || "—" }}</template>
                  <template #cell-recipient_email="{ value }">
                    <span class="t-text-secondary">{{ value }}</span>
                  </template>
                  <template #cell-status="{ value, row }">
                    <span
                      v-if="isQueuedSend"
                      class="inline-flex items-center px-1.5 py-0.5 text-xs font-medium rounded"
                      :class="chipFor(row).class"
                      :title="(row as any).error_message || undefined"
                      data-testid="recipient-chip"
                    >
                      {{ chipFor(row).label }}
                    </span>
                    <span
                      v-else
                      class="inline-flex items-center px-1.5 py-0.5 text-xs font-medium rounded capitalize"
                      :class="getRecipientStatusBadgeClass((value as string) || 'pending')"
                    >
                      {{ value || "pending" }}
                    </span>
                  </template>
                </AppDataTable>
              </div>
            </CardContent>
          </AppCard>
        </div>

        <!-- Right Column - Activity Tabs -->
        <div class="flex-1 min-w-0">
          <AppCard class="h-full">
            <div class="px-6">
              <CardTitle class="flex items-center gap-2">
                <Icon name="lucide:activity" class="w-5 h-5" />
                Email Activity
              </CardTitle>
            </div>
            <CardContent>
              <AppSegmentedControl v-model="activeTab" :items="tabItems" size="sm" fill label="Email detail views" class="mb-4" />

              <AppTabPanels :value="activeTab" :items="tabItems">
                <!-- Activity List Tab -->
                <div v-if="activeTab === 'activity'" class="mt-0">
                  <!-- Engagement Stats Row -->
                  <div v-if="activityStats" class="grid grid-cols-4 gap-2 mb-4">
                    <div class="text-center p-2 rounded-lg bg-blue-100 dark:bg-blue-500/15">
                      <p class="text-lg font-bold text-blue-700 dark:text-blue-200">{{ activityStats.uniqueOpens }}</p>
                      <p class="text-xs text-blue-700 dark:text-blue-200">Opens (estimate)</p>
                    </div>
                    <div class="text-center p-2 rounded-lg bg-purple-100 dark:bg-purple-500/15">
                      <p class="text-lg font-bold text-purple-700 dark:text-purple-200">{{ activityStats.uniqueClicks }}</p>
                      <p class="text-xs text-purple-700 dark:text-purple-200">Clicks</p>
                    </div>
                    <div class="text-center p-2 rounded-lg bg-warning/15">
                      <p class="text-lg font-bold text-warning">{{ activityStats.bounces }}</p>
                      <p class="text-xs text-warning">Bounces</p>
                    </div>
                    <div class="text-center p-2 rounded-lg bg-destructive/15">
                      <p class="text-lg font-bold text-destructive">{{ activityStats.spamReports }}</p>
                      <p class="text-xs text-destructive">Spam</p>
                    </div>
                  </div>

                  <p v-if="activityStats" class="text-xs t-text-muted mb-4" data-testid="detail-activity-note">
                    People, not events. Nothing reported back for
                    {{
                      activityData?.failed.noResult || activityData?.noResult == null
                        ? "an unknown number of people (couldn't count)"
                        : peopleLabel(activityData.noResult)
                    }}.
                    {{ OPENS_NOTE }}
                  </p>
                  <p v-else-if="activityFailed" class="text-sm text-destructive mb-4" role="alert" data-testid="detail-activity-failed">
                    Couldn't load the activity numbers just now.
                  </p>

                  <!-- Clicked URLs -->
                  <div v-if="clickedUrls.length > 0" class="mb-4">
                    <h4 class="text-sm font-medium t-text-secondary mb-2 flex items-center gap-2">
                      <Icon name="lucide:link" class="w-4 h-4" />
                      Top Links
                    </h4>
                    <div class="space-y-1">
                      <div
                        v-for="link in clickedUrls.slice(0, 5)"
                        :key="link.url"
                        class="flex items-center justify-between p-2 t-bg-subtle rounded text-sm"
                      >
                        <a :href="link.url" target="_blank" class="text-primary hover:underline truncate max-w-[70%]">
                          {{ link.url }}
                        </a>
                        <span class="t-text-muted text-xs">{{ link.count }} clicks</span>
                      </div>
                    </div>
                  </div>

                  <!-- Activity Feed -->
                  <div>
                    <h4 class="text-sm font-medium t-text-secondary mb-2">Recent Activity</h4>
                    <div v-if="recentActivity.length > 0" class="space-y-1 max-h-[400px] overflow-y-auto">
                      <div
                        v-for="activity in recentActivity"
                        :key="activity.id"
                        class="flex items-center gap-2 p-2 hover:t-bg-subtle rounded"
                      >
                        <div :class="['p-1 rounded-full flex-shrink-0', getActivityEventInfo(activity.event).color]">
                          <Icon :name="getActivityEventInfo(activity.event).icon" class="w-3 h-3" />
                        </div>
                        <div class="flex-1 min-w-0">
                          <div class="text-sm">
                            <span class="font-medium">{{ getActivityEventInfo(activity.event).label }}</span>
                            <span v-if="activity.recipientName" class="t-text-muted"> - {{ activity.recipientName }} </span>
                          </div>
                          <div v-if="activity.clickedUrl" class="text-xs text-primary truncate">
                            {{ activity.clickedUrl }}
                          </div>
                        </div>
                        <div class="text-xs t-text-muted flex-shrink-0">
                          {{ formatShortDate(activity.timestamp) }}
                        </div>
                      </div>
                    </div>
                    <div v-else class="text-center py-8 t-text-muted">
                      <Icon name="lucide:inbox" class="w-8 h-8 mx-auto mb-2" />
                      <p class="text-sm">No activity yet</p>
                    </div>
                  </div>
                </div>

                <!-- Charts Tab -->
                <div v-if="activeTab === 'charts'" class="mt-0">
                  <!-- Delivery Chart -->
                  <div class="mb-6">
                    <h4 class="text-sm font-medium t-text-secondary mb-3">Delivery Status</h4>
                    <div v-if="deliveryChartData.length > 0" class="space-y-2">
                      <div v-for="item in deliveryChartData" :key="item.label" class="flex items-center gap-3">
                        <div class="w-24 text-sm t-text-secondary">{{ item.label }}</div>
                        <div class="flex-1 h-6 t-bg-subtle rounded-full overflow-hidden">
                          <div
                            class="h-full rounded-full transition-all duration-500"
                            :style="{
                              width: `${(item.value / (email.recipient_count || 1)) * 100}%`,
                              backgroundColor: item.color,
                            }"
                          ></div>
                        </div>
                        <div class="w-12 text-sm font-medium text-right">{{ item.value }}</div>
                      </div>
                    </div>
                    <div v-else class="text-center py-4 t-text-muted text-sm">No delivery data available</div>
                  </div>

                  <!-- Engagement Chart -->
                  <div class="mb-6">
                    <h4 class="text-sm font-medium t-text-secondary mb-3">Engagement</h4>
                    <div v-if="engagementChartData.length > 0" class="space-y-2">
                      <div v-for="item in engagementChartData" :key="item.label" class="flex items-center gap-3">
                        <div class="w-24 text-sm t-text-secondary">{{ item.label }}</div>
                        <div class="flex-1 h-6 t-bg-subtle rounded-full overflow-hidden">
                          <div
                            class="h-full rounded-full transition-all duration-500"
                            :style="{
                              width: `${Math.min((item.value / (email.delivered_count || 1)) * 100, 100)}%`,
                              backgroundColor: item.color,
                            }"
                          ></div>
                        </div>
                        <div class="w-12 text-sm font-medium text-right">{{ item.value }}</div>
                      </div>
                    </div>
                    <div v-else class="text-center py-4 t-text-muted text-sm">No engagement data yet</div>
                  </div>

                  <!-- Event Type Breakdown -->
                  <div>
                    <h4 class="text-sm font-medium t-text-secondary mb-3">Event Breakdown</h4>
                    <div v-if="eventTypeBreakdown.length > 0" class="space-y-2">
                      <div v-for="item in eventTypeBreakdown" :key="item.label" class="flex items-center gap-3">
                        <div class="w-24 text-sm t-text-secondary truncate">{{ item.label }}</div>
                        <div class="flex-1 h-6 t-bg-subtle rounded-full overflow-hidden">
                          <div
                            class="h-full rounded-full transition-all duration-500"
                            :style="{
                              width: `${(item.value / recentActivity.length) * 100}%`,
                              backgroundColor: item.color,
                            }"
                          ></div>
                        </div>
                        <div class="w-12 text-sm font-medium text-right">{{ item.value }}</div>
                      </div>
                    </div>
                    <div v-else class="text-center py-4 t-text-muted text-sm">No events recorded</div>
                  </div>

                  <!-- Rates Summary -->
                  <div v-if="activityStats && email.delivered_count" class="mt-6 grid grid-cols-2 gap-4">
                    <!-- These two rates measure the Opens and Clicks tiles above,
                           so they take the same two hues. They used to be cyan and
                           indigo, which tied them to nothing and put cyan — the
                           workspace accent — on something that is not an action. -->
                    <div class="text-center p-4 rounded-lg bg-blue-100 dark:bg-blue-500/15">
                      <p class="text-2xl font-bold text-blue-700 dark:text-blue-200">
                        {{ Math.round((activityStats.uniqueOpens / email.delivered_count) * 100) }}%
                      </p>
                      <p class="text-sm text-blue-700 dark:text-blue-200">Open Rate</p>
                    </div>
                    <div class="text-center p-4 rounded-lg bg-purple-100 dark:bg-purple-500/15">
                      <p class="text-2xl font-bold text-purple-700 dark:text-purple-200">
                        {{ activityStats.uniqueOpens ? Math.round((activityStats.uniqueClicks / activityStats.uniqueOpens) * 100) : 0 }}%
                      </p>
                      <p class="text-sm text-purple-700 dark:text-purple-200">Click-to-Open</p>
                    </div>
                  </div>
                </div>
              </AppTabPanels>
            </CardContent>
          </AppCard>
        </div>
      </div>

      <!-- Resend to the unknown: who it reaches, then a confirm naming the count (a centred dialog at the desk). -->
      <AppBottomSheet
        v-model:open="resendSheetOpen"
        title="Resend to the unknown"
        :description="`A new draft of this email, addressed to the ${peopleLabel(resendPeople.length)} SendGrid never reported on.`"
        :detents="['medium', 'large']"
        :confirm-discard="false"
        size="sm"
      >
        <div class="space-y-3" data-testid="resend-sheet">
          <AppGroupedList>
            <AppGroupedRow
              v-for="person in resendPeople"
              :key="person.id"
              :title="person.name"
              :meta="person.email && person.email !== person.name ? person.email : undefined"
              data-testid="resend-sheet-person"
            />
          </AppGroupedList>
          <p class="type-meta t-text-secondary">
            Some of them may already have this email, so they could get it twice. Nothing is sent now: you review the draft and send it
            yourself.
          </p>
        </div>
        <template #footer>
          <AppButton variant="outline" data-testid="resend-sheet-cancel" @click="resendSheetOpen = false">Cancel</AppButton>
          <AppButton :disabled="!resendPeople.length" data-testid="resend-sheet-confirm" @click="handleResendUnknown">
            Make Draft for {{ peopleLabel(resendPeople.length) }}
          </AppButton>
        </template>
      </AppBottomSheet>

      <AppBottomSheet
        v-model:open="timelineOpen"
        :title="timelineRow?.recipient_name || timelineRow?.recipient_email || 'Recipient'"
        :description="
          timelineRow?.recipient_email && timelineRow?.recipient_email !== timelineRow?.recipient_name
            ? timelineRow.recipient_email
            : undefined
        "
        :detents="['medium', 'large']"
        :confirm-discard="false"
        size="sm"
      >
        <div class="space-y-2" data-testid="recipient-timeline">
          <p v-if="timelineRow" class="text-sm t-text-secondary">Status: {{ chipFor(timelineRow).label }}</p>
          <p v-if="timelineFailed" class="text-sm text-destructive" role="alert">Couldn't load this person's activity just now.</p>
          <p v-else-if="timelineLoading" class="text-sm t-text-muted">Loading...</p>
          <p v-else-if="!timelineEvents.length" class="text-sm t-text-muted">Nothing has been reported for this person yet.</p>
          <div v-for="item in timelineEvents" :key="item.id" class="flex items-start gap-2 p-2 rounded t-bg-subtle">
            <div :class="['p-1 rounded-full flex-shrink-0', getActivityEventInfo(item.event).color]">
              <Icon :name="getActivityEventInfo(item.event).icon" class="w-3 h-3" />
            </div>
            <div class="flex-1 min-w-0 text-sm">
              <span class="font-medium">{{ getActivityEventInfo(item.event).label }}</span>
              <span v-if="item.event === 'open'" class="t-text-muted text-xs"> (estimate)</span>
              <div v-if="item.clickedUrl" class="text-xs text-primary truncate">{{ item.clickedUrl }}</div>
              <div v-if="item.reason" class="text-xs t-text-muted">{{ item.reason }}</div>
            </div>
            <div class="text-xs t-text-muted flex-shrink-0">{{ formatShortDate(item.timestamp) }}</div>
          </div>
        </div>
      </AppBottomSheet>

      <!-- Delete Confirmation Dialog -->
      <Dialog :open="showDeleteDialog" @update:open="(v) => deleting.active.value || (showDeleteDialog = v)">
        <AppDialogContent>
          <DialogHeader>
            <DialogTitle>{{ email?.status === "draft" ? "Delete Draft" : "Remove Failed Email" }}</DialogTitle>
            <DialogDescription>
              <template v-if="email?.status === 'draft'">
                Are you sure you want to delete this email draft? This action cannot be undone.
              </template>
              <template v-else>
                This email reached nobody. Removing it takes it off the list for good, along with its failed recipient rows. This action
                cannot be undone.
              </template>
            </DialogDescription>
          </DialogHeader>
          <DialogFooter :ref="deleting.root">
            <AppButton variant="outline" @click="showDeleteDialog = false"> Cancel </AppButton>
            <AppButton
              variant="destructive"
              :saving="deleting.is()"
              :saving-label="email?.status === 'draft' ? 'Deleting…' : 'Removing…'"
              @click="handleDelete"
            >
              {{ email?.status === "draft" ? "Delete" : "Remove" }}
            </AppButton>
          </DialogFooter>
        </AppDialogContent>
      </Dialog>
    </PageContainer>
  </div>
</template>
