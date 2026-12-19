<script setup lang="ts">
/**
 * Write a meeting's agenda (docs/plan-meeting-papers.md §3, §5), mounted under
 * /admin/meetings/[id]/agenda and /manage/meetings/[id]/agenda. When and where
 * come from the meeting and are only shown. Save is the draft (guarded by the
 * row's date_updated; a 409 offers a way through that keeps what was typed);
 * Post and Post changes freeze it for members. The load, save, 409, leave
 * warning and post are useMeetingPaper's, shared with the minutes page.
 */
import { toast } from "vue-sonner";
import type { MeetingPaperWorkResponse } from "#core/shared/meetings/paper/api";
import { plannedMinutes } from "#core/shared/meetings/paper/blocks";
import { withFreshIds } from "#core/shared/meetings/paper/edit";
import { standardAgendaBlocks } from "#core/shared/meetings/paper/from-text";
import { failureReason } from "#core/shared/failure-reason";

const props = defineProps<{ meetingId: string }>();

const { confirm } = useConfirm();
const { buildOrgPath } = useOrgNavigation();
const base = usePresentationsBase();
const { selectedOrgId } = await useSelectedOrg();

const TYPE_WORD: Record<string, string> = { board: "Board", annual: "Annual", special: "Special", committee: "Committee" };

const {
  saving, posting, loaded, loadError, meeting, paper, blocks, origin, conflict, dirty, earlier, save, keepMine, useTheirs, copyMine,
  showPost, sendNotice, notice, revising, published, empty, canPost, startPost, confirmPost, statusLine,
} = useMeetingPaper({
  meetingId: props.meetingId,
  kind: "agenda",
  orgId: selectedOrgId,
  fresh: (m) => (m?.type === "board" ? { blocks: standardAgendaBlocks(), origin: "standard" } : { blocks: [], origin: "blank" }),
});

// Presence: announced only once the agenda has changes, never for reading it.
const { others } = useEditingPresence("hoa_meeting_papers", `${props.meetingId}:agenda`, dirty, selectedOrgId);

const lastOfType = computed(() => earlier.value.find((x) => x.type === meeting.value?.type) ?? null);
const shortDate = (d: string) => new Date(d).toLocaleDateString("en-US", { month: "short", day: "numeric" });
const pastMinutes = computed(() => {
  const m = earlier.value.find((x) => (x.minutes ?? "").trim());
  return m ? { id: String(m.id), label: `Minutes of ${shortDate(m.meeting_date)}` } : null;
});

// ---- Start from ----
async function startFrom(choice: "standard" | "last" | "blank") {
  if (dirty.value && !(await confirm({ title: "Replace what you have?", body: "This starts the agenda over from the choice you picked.", confirmLabel: "Replace" }))) return;
  if (choice === "standard") blocks.value = standardAgendaBlocks();
  else if (choice === "blank") blocks.value = [];
  else if (lastOfType.value) {
    try {
      const res = await $fetch<MeetingPaperWorkResponse>(`/api/org/meetings/${lastOfType.value.id}/papers/agenda`, { query: { orgId: selectedOrgId.value } });
      const from = res.paper ? (res.paper.posted_blocks ?? res.paper.blocks) : res.seed;
      if (!from?.length) return void toast.info("That meeting has no agenda to copy.");
      blocks.value = withFreshIds(from);
    } catch (e) {
      return void toast.error(failureReason(e, "Couldn't copy that agenda."));
    }
  }
  origin.value = choice === "last" ? "last" : choice;
}

const formatDateTime = (d: string) =>
  new Date(d).toLocaleString("en-US", { weekday: "short", month: "short", day: "numeric", year: "numeric", hour: "numeric", minute: "2-digit" });
const whenWhere = computed(() => {
  const m = meeting.value;
  if (!m) return "";
  return [m.meeting_date ? formatDateTime(m.meeting_date) : "", m.location].filter(Boolean).join(" · ");
});
const title = computed(() => (meeting.value ? `${meeting.value.title} · Agenda` : "Agenda"));
const startedWithText = computed(() => origin.value === "old-text" && !paper.value);
const unsavedNew = computed(() => !paper.value);
const planned = computed(() => plannedMinutes(blocks.value));
</script>

<template>
  <div class="min-h-screen t-bg">
    <PageContainer class="space-y-5">
      <AppPageHeader :title="title" :description="whenWhere || undefined" :back-to="buildOrgPath(base.meetings())" back-label="Meetings" />

      <AppEmptyState v-if="loaded && loadError" title="This agenda didn't open" :description="loadError" />
      <p v-else-if="!loaded" class="type-meta" role="status">Opening the agenda…</p>

      <div v-else class="space-y-5" data-testid="meeting-agenda-page">
        <!-- When and where are the meeting's; they are shown here, never typed twice. -->
        <p class="type-meta">
          The date, time, place and video link come from the meeting.
          <NuxtLink class="underline" :to="buildOrgPath(base.meetings())">Change them there.</NuxtLink>
          <template v-if="meeting?.virtual_url"> Video: {{ meeting.virtual_url }}</template>
        </p>

        <div v-if="conflict" class="space-y-2 rounded-xl p-4 t-bg-subtle" role="alert" data-testid="paper-conflict">
          <p class="text-sm font-medium t-text">Someone else saved this agenda while you were writing.</p>
          <p class="type-meta">Your changes are still here and nothing is lost. Choose what to do with them.</p>
          <div class="flex flex-wrap gap-2">
            <AppButton type="button" size="sm" :saving="saving.is('save')" data-testid="paper-keep-mine" @click="keepMine">Keep mine and save</AppButton>
            <AppButton type="button" size="sm" variant="outline" data-testid="paper-use-theirs" @click="useTheirs">Use theirs</AppButton>
            <AppButton type="button" size="sm" variant="ghost" @click="copyMine">Copy mine</AppButton>
          </div>
        </div>

        <div v-if="unsavedNew || empty" class="flex flex-wrap items-center gap-2" data-testid="paper-start-from">
          <span class="type-meta">Start from</span>
          <AppButton type="button" size="sm" :variant="origin === 'standard' ? 'default' : 'outline'" :aria-pressed="origin === 'standard'" @click="startFrom('standard')">Standard board agenda</AppButton>
          <AppButton type="button" size="sm" :variant="origin === 'last' ? 'default' : 'outline'" :aria-pressed="origin === 'last'" :disabled="!lastOfType" @click="startFrom('last')">
            {{ lastOfType ? `Last ${(TYPE_WORD[meeting?.type] ?? 'meeting').toLowerCase()} meeting (${shortDate(lastOfType.meeting_date)})` : "No earlier meeting of this type" }}
          </AppButton>
          <AppButton type="button" size="sm" :variant="origin === 'blank' ? 'default' : 'outline'" :aria-pressed="origin === 'blank'" @click="startFrom('blank')">Blank</AppButton>
        </div>
        <p v-if="startedWithText" class="type-meta">Made from the agenda text this meeting had. It is saved when you save.</p>

        <div :ref="saving.root" class="space-y-3">
          <MeetingPaperEditor v-model="blocks" kind="agenda" :past-minutes="pastMinutes" />
        </div>

        <div class="flex flex-wrap items-center gap-2 border-t pt-4 t-border" data-testid="paper-actions">
          <p class="type-meta mr-auto" role="status" data-testid="paper-status">
            {{ statusLine }}<template v-if="dirty"> · unsaved changes</template>
          </p>
          <a
            v-if="paper"
            :href="`/api/org/meetings/${meetingId}/papers/agenda/pdf?orgId=${encodeURIComponent(selectedOrgId ?? '')}&draft=1`"
            target="_blank"
            rel="noopener"
            class="app-hit t-accent-app underline text-sm"
            data-testid="paper-pdf-slot"
          >Preview PDF</a>
          <AppEditingPresence :others="others" data-testid="paper-editing-presence" />
          <AppButton type="button" variant="outline" :saving="saving.is('save')" :disabled="(!dirty && !unsavedNew) || !!conflict" data-testid="paper-save" @click="save">Save</AppButton>
          <AppButton type="button" :disabled="!canPost" data-testid="paper-post" @click="startPost">{{ revising ? "Post changes" : "Post agenda" }}</AppButton>
        </div>
        <p v-if="!published" class="type-meta" data-testid="paper-unpublished">
          This meeting isn't published yet, so its agenda can't be posted.
          <NuxtLink class="underline" :to="buildOrgPath(base.meetings())">Publish it from the meeting.</NuxtLink>
        </p>
        <p v-else-if="empty" class="type-meta">Add a line to the agenda before posting it.</p>
        <p v-if="planned > 0" class="sr-only">{{ planned }} minutes planned</p>
      </div>
    </PageContainer>

    <MeetingPaperPostSheet v-model:open="showPost" v-model:send="sendNotice" :notice="notice" :revising="revising" word="agenda" :saving="posting.is('post')" :root="posting.root" @confirm="confirmPost" />
  </div>
</template>
