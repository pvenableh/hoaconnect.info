<!--
  IdeasIdeaReportsSection — "Reported ideas" on the Moderation page
  (docs/spec-ideas.md, "Moderation"), beside the comment reports. Open reports
  first. Dismiss keeps the idea up; Hide takes it down with a reason the author
  is told, and closes every open report on it as acted on.

  Read through `GET /api/org/ideas/reports`, which only whoever runs ideas may
  call: anyone else sees nothing here.

  `variant="board"`: the strip at the top of the Ideas board (Decided 12), for
  whoever runs ideas, the Moderation page being admin-only. Open reports only,
  and nothing at all when there are none; emits `changed` after a Dismiss or a
  Hide so the board can reload.
-->
<script setup lang="ts">
import { toast } from "vue-sonner";
import type { IdeaReport } from "#core/app/composables/useIdeas";
import type { SwipeAction } from "#core/app/composables/useSwipeRow";
import { MAX_HIDDEN_REASON_LENGTH, MAX_RESOLUTION_NOTE_LENGTH } from "#core/shared/ideas/records";
import { approvalAge } from "#core/shared/money/approval-order";

const props = withDefaults(defineProps<{ variant?: "moderation" | "board" }>(), { variant: "moderation" });
const emit = defineEmits<{ changed: [] }>();
const onBoard = computed(() => props.variant === "board");

const ideas = useIdeas();
const { prompt } = useConfirm();
const { buildOrgPath } = useOrgNavigation();

const filter = ref<"open" | "all">("open");
const filterItems = [
  { value: "open", label: "Open" },
  { value: "all", label: "All" },
];
const reports = ref<IdeaReport[]>([]);
const loading = ref(true);
const allowed = ref(true);
const busyId = ref<string | null>(null);

async function load() {
  loading.value = true;
  try {
    reports.value = (await ideas.reports({ openOnly: onBoard.value || filter.value === "open" })).reports;
    allowed.value = true;
  } catch (e: any) {
    reports.value = [];
    if (e?.statusCode === 403) allowed.value = false;
  } finally {
    loading.value = false;
  }
}
watch(filter, load);
onMounted(load);

const when = (iso: string | null) =>
  iso ? new Date(iso).toLocaleDateString("en-US", { month: "short", day: "numeric", hour: "numeric", minute: "2-digit" }) : "";
const STATUS_WORDS: Record<string, string> = { open: "Open", dismissed: "Dismissed", actioned: "Acted on" };

async function onDismiss(r: IdeaReport) {
  const note = await prompt({
    title: "Dismiss this report?",
    body: "The idea stays up. The member who reported it is not told.",
    label: "Note (optional)",
    maxLength: MAX_RESOLUTION_NOTE_LENGTH,
    confirmLabel: "Dismiss",
  });
  if (note === null) return;
  busyId.value = r.id;
  try {
    await ideas.dismissReport(r.id, note || null);
    toast.success("Report dismissed");
    await load();
    emit("changed");
  } catch (e: any) {
    toast.error(e?.data?.statusMessage || "Couldn't dismiss it.");
  } finally {
    busyId.value = null;
  }
}

async function onHide(r: IdeaReport) {
  const reason = await prompt({
    title: "Hide this idea from members?",
    body: "Its author is told, with your reason. Every open report on it is closed as acted on.",
    label: "Reason",
    multiline: true,
    required: true,
    maxLength: MAX_HIDDEN_REASON_LENGTH,
    confirmLabel: "Hide idea",
    destructive: true,
  });
  if (!reason) return;
  busyId.value = r.id;
  try {
    if (r.idea) await ideas.hide(r.idea.id, reason);
    toast.success("Idea hidden from members");
    await load();
    emit("changed");
  } catch (e: any) {
    toast.error(e?.data?.statusMessage || "Couldn't hide it.");
  } finally {
    busyId.value = null;
  }
}

// The Moderation page's rows (docs/plan-ux-rollout.md W6.3): the row opens a
// preview sheet; Keep (dismiss) and Hide each open their own sheet first (a
// note; the reason the author is told), so on phones the swipes open those
// sheets rather than acting at once, and the ⋯ and the desk's buttons do the same.
const rowMeta = (r: IdeaReport) => [r.reasonLabel, r.reporter?.name || "A member", approvalAge(r.createdAt)].filter(Boolean).join(" · ");
const rowStatus = (r: IdeaReport) => {
  if (r.status !== "open") return STATUS_WORDS[r.status] ?? r.status;
  return r.idea?.isHidden ? "Idea hidden" : undefined;
};
const canKeep = (r: IdeaReport) => r.status === "open" && r.canDismiss;
const canHide = (r: IdeaReport) => r.status === "open" && !!r.idea && !r.idea.isHidden;
const leading = (r: IdeaReport): SwipeAction[] =>
  canKeep(r) ? [{ label: "Keep", icon: "lucide:check", tone: "neutral", opensSheet: true, run: () => onDismiss(r) }] : [];
const trailing = (r: IdeaReport): SwipeAction[] =>
  canHide(r) ? [{ label: "Hide", icon: "lucide:eye-off", tone: "danger", opensSheet: true, run: () => onHide(r) }] : [];
const buttons = (r: IdeaReport) => [
  ...(canKeep(r) ? [{ label: "Keep", variant: "ghost" as const, run: () => void onDismiss(r), testid: "idea-report-keep" }] : []),
  ...(canHide(r) ? [{ label: "Hide idea", variant: "destructive" as const, run: () => void onHide(r), testid: "idea-report-hide" }] : []),
];

const previewId = ref<string | null>(null);
const previewing = computed(() => (previewId.value ? reports.value.find((r) => r.id === previewId.value) ?? null : null));
function sheetVerb(verb: "hide" | "keep") {
  const r = previewing.value;
  if (!r) return;
  previewId.value = null;
  void (verb === "hide" ? onHide(r) : onDismiss(r));
}
</script>

<template>
  <!-- The board's strip: open reports only, and nothing while there are none -->
  <section
    v-if="onBoard && allowed && !loading && reports.length"
    class="space-y-3"
    aria-labelledby="ideas-reported"
    data-testid="ideas-reported"
  >
    <div class="flex items-center gap-2">
      <Icon name="lucide:flag" class="size-4 text-destructive" aria-hidden="true" />
      <h2 id="ideas-reported" class="type-section t-text">Reported ideas</h2>
      <span class="text-sm t-text-muted">{{ reports.length }}</span>
    </div>
    <div class="space-y-2">
      <article v-for="r in reports" :key="r.id" class="ios-card p-3 sm:p-4 space-y-1.5" :data-idea-report="r.id">
        <div class="flex flex-wrap items-center gap-x-2 gap-y-1">
          <span class="inline-flex items-center gap-1 rounded-md px-2 py-0.5 text-xs font-medium bg-destructive/15 text-destructive">
            {{ r.reasonLabel }}
          </span>
          <NuxtLink v-if="r.idea" :to="buildOrgPath(`/ideas/${r.idea.id}`)" class="text-sm font-medium t-text hover:underline min-w-0 break-words">{{
            r.idea.title
          }}</NuxtLink>
          <span v-else class="text-sm t-text-muted">An idea since deleted</span>
        </div>
        <p class="text-xs t-text-muted">
          Reported by {{ r.reporter?.name || "a member" }} · {{ when(r.createdAt) }}<template v-if="r.details"> · </template
          ><span v-if="r.details" class="t-text-secondary whitespace-pre-line">{{ r.details }}</span>
        </p>
        <div class="flex justify-end gap-2">
          <AppButton v-if="r.canDismiss" variant="ghost" size="sm" :disabled="busyId === r.id" @click="onDismiss(r)">Dismiss</AppButton>
          <AppButton v-if="r.idea && !r.idea.isHidden" variant="destructive" size="sm" :disabled="busyId === r.id" @click="onHide(r)">Hide idea</AppButton>
        </div>
      </article>
    </div>
  </section>

  <section v-else-if="!onBoard && allowed" class="space-y-4" aria-labelledby="moderation-ideas" data-testid="moderation-ideas">
    <div class="flex flex-wrap items-center justify-between gap-3">
      <h2 id="moderation-ideas" class="type-section t-text">Reported ideas</h2>
      <AppTabLine v-model="filter" :items="filterItems" label="Which reports" />
    </div>

    <div v-if="loading" class="py-10 flex justify-center"><span class="spinner-ios" role="status" aria-label="Loading reported ideas" /></div>

    <div v-else-if="!reports.length" class="ios-card">
      <AppEmptyState
        icon="lucide:shield-check"
        :title="filter === 'open' ? 'No reported ideas' : 'No idea has been reported'"
        :description="filter === 'open' ? 'When a member reports an idea, it waits here for you.' : 'Reports on ideas, open and resolved, show here.'"
        size="sm"
      />
    </div>

    <AppSwipeList v-else class="ios-card overflow-hidden divide-y" data-testid="moderation-ideas-list">
      <ModerationReportRow
        v-for="r in reports"
        :key="r.id"
        :title="r.idea?.title || 'An idea since deleted'"
        :meta="rowMeta(r)"
        :status="rowStatus(r)"
        :quote="r.details || undefined"
        :leading="leading(r)"
        :trailing="trailing(r)"
        :buttons="buttons(r)"
        :data-idea-report="r.id"
        @preview="previewId = r.id"
      />
    </AppSwipeList>

    <AppBottomSheet
      :open="!!previewing"
      title="Reported idea"
      :description="previewing ? `${previewing.reasonLabel} · ${when(previewing.createdAt)}` : undefined"
      :confirm-discard="false"
      size="md"
      @update:open="(v: boolean) => { if (!v) previewId = null; }"
    >
      <div v-if="previewing" class="space-y-4" data-testid="idea-report-preview">
        <div class="flex flex-wrap items-center gap-2">
          <span class="type-meta">{{ STATUS_WORDS[previewing.status] ?? previewing.status }}</span>
          <span v-if="previewing.idea?.isHidden" class="type-meta inline-flex items-center gap-1">
            <Icon name="lucide:eye-off" class="size-3" aria-hidden="true" />Idea hidden
          </span>
        </div>
        <div class="rounded-xl t-bg-subtle p-3">
          <p class="type-card t-text break-words">{{ previewing.idea?.title || "An idea since deleted" }}</p>
          <NuxtLink v-if="previewing.idea" :to="buildOrgPath(`/ideas/${previewing.idea.id}`)" class="type-meta t-text-accent hover:underline">Open the idea</NuxtLink>
        </div>
        <div class="space-y-1">
          <p class="type-meta">Reported by <span class="t-text-secondary">{{ previewing.reporter?.name || "A member" }}</span></p>
          <p v-if="previewing.details" class="text-sm t-text-secondary whitespace-pre-line">{{ previewing.details }}</p>
          <p v-if="previewing.resolution" class="type-meta">
            {{ previewing.status === "dismissed" ? "Dismissed" : "Acted on" }}<template v-if="previewing.resolution.by"> by {{ previewing.resolution.by.name }}</template
            ><template v-if="previewing.resolution.at"> · {{ when(previewing.resolution.at) }}</template><template v-if="previewing.resolution.note">: {{ previewing.resolution.note }}</template>
          </p>
        </div>
      </div>
      <template #footer>
        <template v-if="previewing?.status === 'open' && (previewing.canDismiss || (previewing.idea && !previewing.idea.isHidden))">
          <AppButton v-if="previewing.canDismiss" variant="outline" :disabled="busyId === previewing.id" data-testid="idea-preview-keep" @click="sheetVerb('keep')">Keep</AppButton>
          <AppButton
            v-if="previewing.idea && !previewing.idea.isHidden"
            variant="destructive"
            :disabled="busyId === previewing.id"
            data-testid="idea-preview-hide"
            @click="sheetVerb('hide')"
          >Hide idea</AppButton>
        </template>
        <AppButton v-else variant="outline" @click="previewId = null">Close</AppButton>
      </template>
    </AppBottomSheet>
  </section>
</template>
