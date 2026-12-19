<script setup lang="ts">
/**
 * Write a meeting's minutes (docs/plan-meeting-papers.md §4, §5, §11), mounted
 * under /admin/meetings/[id]/minutes and /manage/meetings/[id]/minutes. Written
 * at a desk (AppDeskOnly); a phone reads them, and approves. The load, save,
 * 409, leave warning and post are useMeetingPaper's, shared with the agenda page.
 *
 * Start from the agenda (each item a section), blank, or the meeting's old
 * minutes text. Status runs Draft → Posted → Approved; approving takes a date and
 * optionally the meeting that approved them, and the button shows only to someone the
 * server says may approve (`may_approve`: an admin or a board seat). Reposting approved minutes
 * withdraws the approval, and the page says so before it happens.
 */
import { toast } from "vue-sonner";
import type { MeetingPaperWorkResponse } from "#core/shared/meetings/paper/api";
import type { PaperBlock } from "#core/shared/meetings/paper/blocks";
import { failureReason } from "#core/shared/failure-reason";
import { minutesFromAgenda } from "#core/shared/meetings/paper/from-agenda";
import { quorumText } from "#core/shared/meetings/paper/quorum";

const props = defineProps<{ meetingId: string }>();

const { confirm } = useConfirm();
const { buildOrgPath } = useOrgNavigation();
const base = usePresentationsBase();
const { selectedOrgId } = await useSelectedOrg();
const phone = usePhoneLayout();

const {
  saving, posting, approving, signature, maySign, signPlanMessage, signing, sign, reloadSigning, loaded, loadError, meeting, members, allMeetings, paper, mayApprove, blocks, origin, conflict, dirty, save, keepMine, useTheirs,
  copyMine, showPost, sendNotice, notice, revising, published, hasUnposted, empty, canPost, startPost, confirmPost, approve, statusLine,
} = useMeetingPaper({
  meetingId: props.meetingId,
  kind: "minutes",
  orgId: selectedOrgId,
  fresh: () => ({ blocks: [], origin: "blank" }),
  // Posting changes to approved minutes withdraws the approval: say so, once, before the sheet opens.
  beforePost: async () => {
    if (paper.value?.status !== "approved") return true;
    return await confirm({
      title: signature.value ? "Posting withdraws the approval and the signature" : "Posting withdraws the approval",
      body: signature.value
        ? `These minutes are approved and signed. Posting changes puts them back to Draft minutes and withdraws the signature of ${signature.value.name}. Nobody is told.`
        : "These minutes are approved. Posting changes puts them back to Draft minutes until they are approved again.",
      confirmLabel: "Continue",
    });
  },
});

// Presence: announced only once the minutes have changes, never for reading them.
const { others } = useEditingPresence("hoa_meeting_papers", `${props.meetingId}:minutes`, dirty, selectedOrgId);

// ---- The agenda, to start from ----
const agendaBlocks = ref<PaperBlock[]>([]);
const agendaLoaded = ref(false);
async function loadAgenda() {
  try {
    const res = await $fetch<MeetingPaperWorkResponse>(`/api/org/meetings/${props.meetingId}/papers/agenda`, { query: { orgId: selectedOrgId.value } });
    const from = res.paper ? (res.paper.posted_blocks ?? res.paper.blocks) : res.seed;
    agendaBlocks.value = from ?? [];
  } catch {
    agendaBlocks.value = [];
  } finally {
    agendaLoaded.value = true;
  }
}
onMounted(loadAgenda);

async function startFrom(choice: "agenda" | "blank") {
  if (dirty.value && !(await confirm({ title: "Replace what you have?", body: "This starts the minutes over from the choice you picked.", confirmLabel: "Replace" }))) return;
  if (choice === "agenda") {
    if (!agendaBlocks.value.length) return void toast.info("This meeting has no agenda to start from.");
    blocks.value = minutesFromAgenda(agendaBlocks.value);
  } else blocks.value = [];
  origin.value = choice;
}

// ---- Approve ----
const showApprove = ref(false);
const posted = computed(() => !!paper.value?.posted_blocks && paper.value.status !== "draft");
const approved = computed(() => paper.value?.status === "approved");
const shortDate = (d: string) => new Date(d).toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric" });
const dayOnly = (v?: string | null) => (v ? new Date(`${v.slice(0, 10)}T00:00:00Z`).toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric", timeZone: "UTC" }) : "");

const otherMeetings = computed(() =>
  allMeetings.value
    .filter((m) => String(m.id) !== props.meetingId)
    .sort((a, b) => +new Date(b.meeting_date ?? 0) - +new Date(a.meeting_date ?? 0))
    .map((m) => ({ id: String(m.id), label: `${m.title}${m.meeting_date ? ` · ${shortDate(m.meeting_date)}` : ""}` }))
);
const approvingAt = computed(() => {
  const id = paper.value?.approved_at_meeting;
  return id ? otherMeetings.value.find((m) => m.id === id)?.label ?? "" : "";
});

const showSign = ref(false);
async function confirmSign(name: string) {
  await sign(name);
  showSign.value = false;
}

async function confirmApprove(date: string, atMeeting: string | null) {
  if (await approve(date, atMeeting)) showApprove.value = false;
}

const statusWord = computed(() => {
  const p = paper.value;
  if (!p || !p.posted_blocks) return { tone: "neutral" as const, label: "Draft" };
  if (p.status === "approved") return { tone: "good" as const, label: `Approved ${dayOnly(p.approved_at)}`.trim() };
  return { tone: "info" as const, label: "Posted · draft minutes, not yet approved" };
});

// ---- The page ----
const roster = computed(() =>
  members.value.map((m) => `${m.first_name ?? ""} ${m.last_name ?? ""}`.trim()).filter(Boolean)
);
const attendees = computed(() => (Array.isArray(meeting.value?.attendees) ? meeting.value.attendees : []));
// The quorum is the meeting's, not the paper's: its own write, which touches only that field, leaves the
// minutes unchanged and an approval standing. Posted PDFs are redrawn by the route; nobody is told.
async function setQuorum(value: "met" | "not_met" | null) {
  const before = meeting.value?.quorum ?? null;
  meeting.value = { ...meeting.value, quorum: value };
  const ok = await saving.run("quorum", async () => {
    try {
      await $fetch(`/api/org/meetings/${props.meetingId}/quorum`, { method: "PUT", body: { orgId: selectedOrgId.value, quorum: value } });
      return true;
    } catch (e) {
      toast.error(failureReason(e, "Couldn't save the quorum. Try again."));
      return false;
    }
  });
  if (!ok) meeting.value = { ...meeting.value, quorum: before };
  // The change withdraws a signature, or makes what an approver was about to sign out of date: read it again.
  else if (approved.value) await reloadSigning();
}
const formatDateTime = (d: string) =>
  new Date(d).toLocaleString("en-US", { weekday: "short", month: "short", day: "numeric", year: "numeric", hour: "numeric", minute: "2-digit" });
const whenWhere = computed(() => {
  const m = meeting.value;
  if (!m) return "";
  return [m.meeting_date ? formatDateTime(m.meeting_date) : "", m.location].filter(Boolean).join(" · ");
});
const title = computed(() => (meeting.value ? `${meeting.value.title} · Minutes` : "Minutes"));
const startedWithText = computed(() => origin.value === "old-text" && !paper.value);
const unsavedNew = computed(() => !paper.value);
const meetingsHref = computed(() => buildOrgPath(base.meetings()));
</script>

<template>
  <div class="min-h-screen t-bg">
    <PageContainer class="space-y-5">
      <AppPageHeader :title="title" :description="whenWhere || undefined" :back-to="meetingsHref" back-label="Meetings" />

      <AppEmptyState v-if="loaded && loadError" title="These minutes didn't open" :description="loadError" />
      <p v-else-if="!loaded" class="type-meta" role="status">Opening the minutes…</p>

      <div v-else class="space-y-5" data-testid="meeting-minutes-page">
        <div class="flex flex-wrap items-center gap-x-4 gap-y-2" data-testid="minutes-status">
          <AppStatusDot :tone="statusWord.tone" :label="statusWord.label" />
          <span v-if="approved && approvingAt" class="type-meta">Approved at {{ approvingAt }}</span>
          <p v-if="paper?.posted_blocks || dirty || !paper" class="type-meta" role="status" data-testid="paper-status">{{ statusLine }}<template v-if="dirty"> · unsaved changes</template></p>
          <AppButton v-if="mayApprove && posted && !approved" type="button" variant="outline" size="sm" class="ml-auto" data-testid="minutes-approve" @click="showApprove = true">
            <Icon name="lucide:badge-check" class="size-4" aria-hidden="true" />Mark approved
          </AppButton>
          <AppButton v-if="maySign && approved && !signature && !hasUnposted" type="button" variant="outline" size="sm" class="ml-auto" data-testid="minutes-sign" @click="showSign = true">
            <Icon name="lucide:pen-line" class="size-4" aria-hidden="true" />Sign minutes
          </AppButton>
        </div>
        <p v-if="signature" class="text-sm font-semibold t-text [overflow-wrap:anywhere]" data-testid="minutes-signature">{{ signature.line }}</p>
        <!-- This page shows the working copy, and a signature covers the posted one: they must be the same to sign here. -->
        <p v-else-if="maySign && approved && hasUnposted" class="type-meta" data-testid="minutes-sign-unposted">These minutes have changes that aren't posted. To sign the approved version, open it from Meetings.</p>
        <p v-else-if="signPlanMessage && approved" class="type-meta" data-testid="minutes-sign-plan">{{ signPlanMessage }}</p>

        <!-- A phone reads the minutes; writing them is a desk job. -->
        <AppDeskOnly v-if="phone" label="Write the minutes on a computer" hint="Open it on a computer to write the minutes.">
          <!-- allow-bare-empty: a one-line note inside the desk-only phone notice, not a page's collection -->
          <p v-if="!blocks.length" class="type-meta">No minutes yet.</p>
          <MeetingPaperView
            v-else
            kind="minutes"
            :blocks="blocks"
            :status="paper?.status ?? 'draft'"
            :revised-at="paper?.revised_at"
            :approved-at="paper?.approved_at"
            :quorum="quorumText(meeting?.quorum)"
            :signed-line="signature?.line"
          />
        </AppDeskOnly>

        <template v-else>
          <p class="type-meta">
            The date, time, place and attendance come from the meeting.
            <NuxtLink class="underline" :to="meetingsHref">Change them there.</NuxtLink>
          </p>

          <div v-if="conflict" class="space-y-2 rounded-xl p-4 t-bg-subtle" role="alert" data-testid="paper-conflict">
            <p class="text-sm font-medium t-text">Someone else saved these minutes while you were writing.</p>
            <p class="type-meta">Your changes are still here and nothing is lost. Choose what to do with them.</p>
            <div class="flex flex-wrap gap-2">
              <AppButton type="button" size="sm" :saving="saving.is('save')" data-testid="paper-keep-mine" @click="keepMine">Keep mine and save</AppButton>
              <AppButton type="button" size="sm" variant="outline" data-testid="paper-use-theirs" @click="useTheirs">Use theirs</AppButton>
              <AppButton type="button" size="sm" variant="ghost" @click="copyMine">Copy mine</AppButton>
            </div>
          </div>

          <div v-if="unsavedNew || empty" class="flex flex-wrap items-center gap-2" data-testid="paper-start-from">
            <span class="type-meta">Start from</span>
            <AppButton type="button" size="sm" :variant="origin === 'agenda' ? 'default' : 'outline'" :aria-pressed="origin === 'agenda'" :disabled="agendaLoaded && !agendaBlocks.length" data-testid="minutes-from-agenda" @click="startFrom('agenda')">
              {{ agendaLoaded && !agendaBlocks.length ? "No agenda for this meeting" : "The agenda" }}
            </AppButton>
            <AppButton type="button" size="sm" :variant="origin === 'blank' ? 'default' : 'outline'" :aria-pressed="origin === 'blank'" @click="startFrom('blank')">Blank</AppButton>
          </div>
          <p v-if="startedWithText" class="type-meta">Made from the minutes text this meeting had. It is saved when you save.</p>

          <div :ref="saving.root" class="space-y-3">
            <MeetingPaperEditor v-model="blocks" kind="minutes" :attendees="attendees" :quorum="meeting?.quorum ?? null" :saving-quorum="saving.is('quorum')" :signed="!!signature" @set-quorum="setQuorum" :roster="roster" :meeting-href="meetingsHref" />
          </div>

          <div class="flex flex-wrap items-center gap-2 border-t pt-4 t-border" data-testid="paper-actions">
            <p v-if="approved" class="type-meta mr-auto" data-testid="minutes-withdraw-note">
              Posting changes to approved minutes withdraws the approval, and they go back to Draft minutes until you approve them again.
            </p>
            <span v-else class="mr-auto" />
            <a
              v-if="paper"
              :href="`/api/org/meetings/${meetingId}/papers/minutes/pdf?orgId=${encodeURIComponent(selectedOrgId ?? '')}&draft=1`"
              target="_blank"
              rel="noopener"
              class="app-hit t-accent-app underline text-sm"
              data-testid="paper-pdf-slot"
            >Preview PDF</a>
            <AppEditingPresence :others="others" data-testid="paper-editing-presence" />
            <AppButton type="button" variant="outline" :saving="saving.is('save')" :disabled="(!dirty && !unsavedNew) || !!conflict" data-testid="paper-save" @click="save">Save</AppButton>
            <AppButton type="button" :disabled="!canPost" data-testid="paper-post" @click="startPost">{{ revising ? "Post changes" : "Post minutes" }}</AppButton>
          </div>
          <p v-if="!published" class="type-meta" data-testid="paper-unpublished">
            This meeting isn't published yet, so its minutes can't be posted.
            <NuxtLink class="underline" :to="meetingsHref">Publish it from the meeting.</NuxtLink>
          </p>
          <p v-else-if="empty" class="type-meta">Add something to the minutes before posting them.</p>
        </template>
      </div>
    </PageContainer>

    <MeetingPaperPostSheet v-model:open="showPost" v-model:send="sendNotice" :notice="notice" :revising="revising" word="minutes" :saving="posting.is('post')" :root="posting.root" @confirm="confirmPost" />

    <MeetingPaperApproveSheet v-model:open="showApprove" :meetings="otherMeetings" :saving="approving.is('approve')" :root="approving.root" @confirm="confirmApprove" />
    <MeetingPaperSignSheet v-model:open="showSign" :saving="signing.is('sign')" :root="signing.root" @confirm="confirmSign" />
  </div>
</template>
