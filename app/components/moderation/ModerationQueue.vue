<!--
  ModerationQueue — "Reported comments" on the Moderation page
  (docs/plan-ux-rollout.md 2.9 Queues, W6.3). A grouped list, open reports
  first; a row opens the report's preview in a sheet (a centred dialog at the
  desk). Hide and Keep are instant with a 6 s Undo and written after it
  (./quick-actions.ts): on phones a swipe (Keep right, Hide left), at every
  width the row's ⋯ and the sheet's buttons, and from 768 px the row's own
  buttons as before.
-->
<script setup lang="ts">
import type { CommentReport } from "#core/app/composables/useModeration";
import type { SwipeAction } from "#core/app/composables/useSwipeRow";
import { approvalAge } from "#core/shared/money/approval-order";
import { useModerationQuickActions } from "./quick-actions";

const { listReports, dismiss, actionHide } = useModeration();

const reports = ref<CommentReport[]>([]);
const loading = ref(true);
const filter = ref<"open" | "all">("open");
const filterItems = [
  { value: "open", label: "Open" },
  { value: "all", label: "All" },
];

const REASON_LABELS: Record<string, string> = {
  vulgar: "Vulgar / offensive",
  harassment: "Harassment",
  spam: "Spam",
  off_topic: "Off-topic",
  other: "Other",
};
const STATUS_TONE: Record<string, "warn" | "info" | "neutral" | "good"> = { open: "warn", reviewed: "info", dismissed: "neutral", actioned: "good" };
const STATUS_WORDS: Record<string, string> = { open: "Open", reviewed: "Reviewed", dismissed: "Kept", actioned: "Acted on" };

const load = async () => {
  loading.value = true;
  try {
    reports.value = (await listReports(filter.value)) as CommentReport[];
  } catch (e) {
    console.error("Failed to load reports:", e);
    reports.value = [];
  } finally {
    loading.value = false;
  }
};

watch(filter, load);
onMounted(load);

const quick = useModerationQuickActions({ hide: (r) => actionHide(r), keep: (r) => dismiss(r), onCommitted: load });
const shown = computed(() => quick.view(reports.value, filter.value));

const stripHtml = (html?: string | null) => (html ? html.replace(/<[^>]*>/g, "").trim() : "");

// Other people by the community's name for them, not their login's
// (core/shared/members/display-name.ts).
const { nameOf } = useMemberNames();
const reporterName = (r: CommentReport) => {
  const p = r.reporter;
  if (!p || typeof p === "string") return "A member";
  return nameOf(p as any, "A member");
};
const authorName = (r: CommentReport) => {
  const c = typeof r.comment === "object" ? r.comment : null;
  const a = c?.user_created;
  if (!a || typeof a === "string") return "Unknown";
  return nameOf(a as any, "Unknown");
};
const commentBody = (r: CommentReport) => (typeof r.comment === "object" ? stripHtml(r.comment?.body) : "");
const isHidden = (r: CommentReport) => (typeof r.comment === "object" ? !!r.comment?.is_hidden : false);
const reasonLabel = (r: CommentReport) => REASON_LABELS[r.reason] || r.reason;

const formatDate = (s?: string | null) =>
  s ? new Date(s).toLocaleDateString("en-US", { month: "short", day: "numeric", hour: "numeric", minute: "2-digit" }) : "";

const rowTitle = (r: CommentReport) => commentBody(r) || "(no text)";
const rowMeta = (r: CommentReport) => [reasonLabel(r), authorName(r), approvalAge(r.date_created)].filter(Boolean).join(" · ");
const rowStatus = (r: CommentReport) => {
  if (r.status !== "open") return STATUS_WORDS[r.status] ?? r.status;
  return isHidden(r) ? "Comment hidden" : undefined;
};

// The verbs. An open report whose comment is already hidden (another report
// hid it) has only "Mark handled", which closes it as kept.
const onHide = (r: CommentReport) => quick.hide(r);
const onKeep = (r: CommentReport) => (isHidden(r) ? quick.keep(r, "Report marked handled") : quick.keep(r));

const leading = (r: CommentReport): SwipeAction[] =>
  r.status === "open"
    ? [{ label: isHidden(r) ? "Mark handled" : "Keep", icon: "lucide:check", tone: "neutral", run: () => onKeep(r) }]
    : [];
const trailing = (r: CommentReport): SwipeAction[] =>
  r.status === "open" && !isHidden(r) ? [{ label: "Hide", icon: "lucide:eye-off", tone: "danger", run: () => onHide(r) }] : [];
const buttons = (r: CommentReport) => {
  if (r.status !== "open") return [];
  if (isHidden(r)) return [{ label: "Mark handled", variant: "outline" as const, run: () => onKeep(r), testid: "moderation-keep" }];
  return [
    { label: "Keep", variant: "ghost" as const, run: () => onKeep(r), testid: "moderation-keep" },
    { label: "Hide comment", variant: "destructive" as const, run: () => onHide(r), testid: "moderation-hide" },
  ];
};

// The preview sheet.
const previewId = ref<string | null>(null);
const previewing = computed(() => (previewId.value ? shown.value.find((r) => r.id === previewId.value) ?? null : null));
const closePreview = () => (previewId.value = null);
const sheetVerb = (verb: "hide" | "keep") => {
  const r = previewing.value;
  if (!r) return;
  closePreview();
  if (verb === "hide") onHide(r);
  else onKeep(r);
};
</script>

<template>
  <div class="space-y-4">
    <AppTabLine v-model="filter" :items="filterItems" label="Which reports" />

    <div v-if="loading" class="py-16 flex justify-center"><span class="spinner-ios" role="status" aria-label="Loading reported comments" /></div>

    <div v-else-if="!shown.length" class="ios-card">
      <AppEmptyState
        icon="lucide:shield-check"
        :title="filter === 'open' ? 'No open reports' : 'No reports'"
        :description="filter === 'open' ? 'All clear. When a member reports a comment, it waits here for you.' : 'Reports on comments, open and resolved, show here.'"
        size="sm"
      />
    </div>

    <AppSwipeList v-else class="ios-card overflow-hidden divide-y" data-testid="moderation-comments-list">
      <ModerationReportRow
        v-for="r in shown"
        :key="r.id"
        :title="rowTitle(r)"
        :meta="rowMeta(r)"
        :status="rowStatus(r)"
        :quote="r.details ? `Reported by ${reporterName(r)}: “${r.details}”` : `Reported by ${reporterName(r)}`"
        :leading="leading(r)"
        :trailing="trailing(r)"
        :buttons="buttons(r)"
        :data-report="r.id"
        @preview="previewId = r.id"
      />
    </AppSwipeList>

    <AppBottomSheet
      :open="!!previewing"
      title="Reported comment"
      :description="previewing ? `${reasonLabel(previewing)} · ${formatDate(previewing.date_created)}` : undefined"
      :confirm-discard="false"
      size="md"
      @update:open="(v: boolean) => { if (!v) closePreview(); }"
    >
      <div v-if="previewing" class="space-y-4" data-testid="moderation-preview">
        <div class="flex flex-wrap items-center gap-2">
          <AppStatusDot :tone="STATUS_TONE[previewing.status] || 'neutral'" :label="STATUS_WORDS[previewing.status] ?? previewing.status" />
          <span v-if="isHidden(previewing)" class="type-meta inline-flex items-center gap-1">
            <Icon name="lucide:eye-off" class="size-3" aria-hidden="true" />Comment hidden
          </span>
        </div>
        <div class="rounded-xl t-bg-subtle p-3">
          <p class="type-meta mb-1">Comment by <span class="t-text-secondary">{{ authorName(previewing) }}</span></p>
          <p class="text-sm t-text whitespace-pre-line break-words">{{ commentBody(previewing) || "(no text)" }}</p>
        </div>
        <div class="space-y-1">
          <p class="type-meta">Reported by <span class="t-text-secondary">{{ reporterName(previewing) }}</span></p>
          <p v-if="previewing.details" class="text-sm t-text-secondary whitespace-pre-line">“{{ previewing.details }}”</p>
          <p v-if="previewing.resolution_note" class="type-meta">Note: {{ previewing.resolution_note }}</p>
        </div>
      </div>
      <template #footer>
        <template v-if="previewing?.status === 'open'">
          <AppButton variant="outline" data-testid="moderation-preview-keep" @click="sheetVerb('keep')">
            {{ isHidden(previewing) ? "Mark handled" : "Keep" }}
          </AppButton>
          <AppButton v-if="!isHidden(previewing)" variant="destructive" data-testid="moderation-preview-hide" @click="sheetVerb('hide')">
            Hide comment
          </AppButton>
        </template>
        <AppButton v-else variant="outline" @click="closePreview">Close</AppButton>
      </template>
    </AppBottomSheet>
  </div>
</template>
