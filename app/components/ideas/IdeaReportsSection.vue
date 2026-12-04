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
import { MAX_HIDDEN_REASON_LENGTH, MAX_RESOLUTION_NOTE_LENGTH } from "#core/shared/ideas/records";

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
          <span class="inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-xs font-medium bg-destructive/15 text-destructive">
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
      <AppSegmentedControl v-model="filter" :items="filterItems" size="sm" label="Which reports" />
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

    <div v-else class="space-y-3">
      <article v-for="r in reports" :key="r.id" class="ios-card p-4 sm:p-5 space-y-2" :data-idea-report="r.id">
        <div class="flex flex-wrap items-center gap-2">
          <span class="inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-xs font-medium bg-destructive/15 text-destructive">
            <Icon name="lucide:flag" class="size-3" aria-hidden="true" />{{ r.reasonLabel }}
          </span>
          <span class="text-xs t-text-muted">{{ STATUS_WORDS[r.status] ?? r.status }}</span>
          <span v-if="r.idea?.isHidden" class="inline-flex items-center gap-1 text-xs t-text-muted">
            <Icon name="lucide:eye-off" class="size-3" aria-hidden="true" />Idea hidden
          </span>
          <span class="text-xs t-text-muted ml-auto">{{ when(r.createdAt) }}</span>
        </div>
        <p class="text-sm t-text">
          <NuxtLink v-if="r.idea" :to="buildOrgPath(`/ideas/${r.idea.id}`)" class="font-medium hover:underline">{{ r.idea.title }}</NuxtLink>
          <span v-else class="t-text-muted">An idea since deleted</span>
        </p>
        <p class="text-sm t-text-muted">
          Reported by <span class="t-text-secondary">{{ r.reporter?.name || "A member" }}</span>
        </p>
        <p v-if="r.details" class="text-sm t-text-secondary whitespace-pre-line">{{ r.details }}</p>
        <p v-if="r.resolution" class="text-xs t-text-muted">
          {{ r.status === "dismissed" ? "Dismissed" : "Acted on" }}<template v-if="r.resolution.by"> by {{ r.resolution.by.name }}</template
          ><template v-if="r.resolution.at"> · {{ when(r.resolution.at) }}</template><template v-if="r.resolution.note">: {{ r.resolution.note }}</template>
        </p>
        <div v-if="r.status === 'open'" class="flex justify-end gap-2 pt-1">
          <AppButton v-if="r.canDismiss" variant="ghost" size="sm" :disabled="busyId === r.id" @click="onDismiss(r)">Dismiss</AppButton>
          <AppButton v-if="r.idea && !r.idea.isHidden" variant="destructive" size="sm" :disabled="busyId === r.id" @click="onHide(r)">Hide idea</AppButton>
        </div>
      </article>
    </div>
  </section>
</template>
