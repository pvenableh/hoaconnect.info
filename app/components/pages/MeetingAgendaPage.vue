<script setup lang="ts">
/**
 * Write a meeting's agenda (docs/plan-meeting-papers.md §3, §5), mounted under
 * /admin/meetings/[id]/agenda and /manage/meetings/[id]/agenda. When and where
 * come from the meeting and are only shown. Save is the draft (guarded by the
 * row's date_updated; a 409 offers a way through that keeps what was typed);
 * Post and Post changes freeze it for members. Reads and writes go through
 * /api/org/meetings, which checks the meetings area.
 */
import { toast } from "vue-sonner";
import type { MeetingPaperWork, MeetingPaperWorkResponse } from "#core/shared/meetings/paper/api";
import { paperIsEmpty, plannedMinutes, type PaperBlock } from "#core/shared/meetings/paper/blocks";
import { withFreshIds } from "#core/shared/meetings/paper/edit";
import { standardAgendaBlocks } from "#core/shared/meetings/paper/from-text";
import { paperToPlainText } from "#core/shared/meetings/paper/plain-text";
import { failureReason } from "#core/shared/failure-reason";

const props = defineProps<{ meetingId: string }>();

const { confirm } = useConfirm();
const { buildOrgPath } = useOrgNavigation();
const base = usePresentationsBase();
const { selectedOrgId } = await useSelectedOrg();
const { guardUnsaved } = useUnsavedWork();
const saving = useSaving();
const posting = useSaving();

const TYPE_WORD: Record<string, string> = { board: "Board", annual: "Annual", special: "Special", committee: "Committee" };
const papersUrl = (suffix = "") => `/api/org/meetings/${props.meetingId}/papers/agenda${suffix}`;

const loaded = ref(false);
const loadError = ref("");
const meeting = ref<any | null>(null);
const allMeetings = ref<any[]>([]);
const paper = ref<MeetingPaperWork | null>(null);
const blocks = ref<PaperBlock[]>([]);
const savedJson = ref("[]");
const stamp = ref<string | null>(null);
/** Where the blocks on screen came from, until the first save. */
const origin = ref<"paper" | "old-text" | "standard" | "blank" | "last" >("blank");
const conflict = ref<{ stamp: string | null } | null>(null);

const dirty = computed(() => JSON.stringify(blocks.value) !== savedJson.value);
guardUnsaved(dirty);

const earlier = computed(() => {
  const m = meeting.value;
  if (!m?.meeting_date) return [];
  return allMeetings.value
    .filter((x) => x.id !== m.id && x.meeting_date && new Date(x.meeting_date) < new Date(m.meeting_date))
    .sort((a, b) => +new Date(b.meeting_date) - +new Date(a.meeting_date));
});
const lastOfType = computed(() => earlier.value.find((x) => x.type === meeting.value?.type) ?? null);
const shortDate = (d: string) => new Date(d).toLocaleDateString("en-US", { month: "short", day: "numeric" });
const pastMinutes = computed(() => {
  const m = earlier.value.find((x) => (x.minutes ?? "").trim());
  return m ? { id: String(m.id), label: `Minutes of ${shortDate(m.meeting_date)}` } : null;
});

function adopt(next: MeetingPaperWork | null, seed: PaperBlock[]) {
  paper.value = next;
  stamp.value = next?.date_updated ?? null;
  if (next) {
    blocks.value = next.blocks;
    origin.value = "paper";
  } else if (seed.length) {
    blocks.value = seed;
    origin.value = "old-text";
  } else if (meeting.value?.type === "board") {
    blocks.value = standardAgendaBlocks();
    origin.value = "standard";
  } else {
    blocks.value = [];
    origin.value = "blank";
  }
  savedJson.value = JSON.stringify(blocks.value);
}

async function load() {
  loadError.value = "";
  try {
    const orgId = selectedOrgId.value;
    const list = await $fetch<{ meetings: any[] }>("/api/org/meetings", { query: { orgId } });
    allMeetings.value = list.meetings ?? [];
    meeting.value = allMeetings.value.find((m) => String(m.id) === props.meetingId) ?? null;
    if (!meeting.value) {
      loadError.value = "That meeting was not found.";
      return;
    }
    const res = await $fetch<MeetingPaperWorkResponse>(papersUrl(), { query: { orgId } });
    adopt(res.paper, res.seed ?? []);
    conflict.value = null;
  } catch (e) {
    loadError.value = failureReason(e, "Couldn't open this agenda. Try again.");
  } finally {
    loaded.value = true;
  }
}
onMounted(load);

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

// ---- Save ----
async function save(): Promise<boolean> {
  const sent = JSON.stringify(blocks.value);
  const done = await saving.run("save", async () => {
    try {
      const res = await $fetch<{ paper: MeetingPaperWork }>(papersUrl(), {
        method: "PUT",
        body: { orgId: selectedOrgId.value, blocks: JSON.parse(sent), date_updated: stamp.value },
      });
      paper.value = res.paper;
      stamp.value = res.paper.date_updated;
      savedJson.value = sent;
      conflict.value = null;
      return true;
    } catch (e: any) {
      if ((e?.statusCode ?? e?.response?.status) === 409) {
        conflict.value = { stamp: e?.data?.data?.date_updated ?? null };
        return false;
      }
      toast.error(failureReason(e, "Couldn't save the agenda. Try again."));
      return false;
    }
  });
  if (done) toast.success("Agenda saved");
  return !!done;
}

// The banner sits above the editor; the writer is usually at the foot of the page.
watch(conflict, async (c) => {
  if (!c) return;
  await nextTick();
  document.querySelector("[data-testid=paper-conflict]")?.scrollIntoView({ block: "center", behavior: "smooth" });
});

/** After a 409: keep what was typed and save it over the newer version. */
async function keepMine() {
  if (!conflict.value) return;
  let next = conflict.value.stamp;
  if (!next) {
    try {
      const res = await $fetch<MeetingPaperWorkResponse>(papersUrl(), { query: { orgId: selectedOrgId.value } });
      next = res.paper?.date_updated ?? null;
    } catch (e) {
      return void toast.error(failureReason(e, "Couldn't check the saved agenda."));
    }
  }
  stamp.value = next;
  conflict.value = null;
  await save();
}
async function useTheirs() {
  if (!(await confirm({ title: "Replace your changes with theirs?", body: "What you typed here will be lost.", confirmLabel: "Use theirs", destructive: true }))) return;
  await load();
}
async function copyMine() {
  try {
    await navigator.clipboard.writeText(paperToPlainText(blocks.value));
    toast.success("Your agenda is copied");
  } catch {
    toast.error("Couldn't copy. Select the text and copy it instead.");
  }
}

// ---- Post ----
const showPost = ref(false);
const revising = computed(() => !!paper.value?.posted_blocks);
const hasUnposted = computed(() => dirty.value || !!paper.value?.has_changes || !paper.value);
const published = computed(() => meeting.value?.is_published === true);
const empty = computed(() => paperIsEmpty(blocks.value));
const canPost = computed(() => published.value && !empty.value && !conflict.value && (!revising.value || hasUnposted.value));

// The send choice (docs/plan-meeting-papers.md §5): on for a first post, off for a repost and for an agenda whose meeting has passed.
const sendEmail = ref(false);
const notice = ref<{ recipients: number | null; audience: string; demo: boolean; emailBlocked: string | null; alreadyTold: number; notified: number } | null>(null);
const meetingPassed = computed(() => !!meeting.value?.meeting_date && new Date(meeting.value.meeting_date).getTime() < Date.now());

async function startPost() {
  if ((dirty.value || !paper.value) && !(await save())) return;
  sendEmail.value = !revising.value && !meetingPassed.value;
  notice.value = null;
  showPost.value = true;
  try {
    const plan = await $fetch<any>(papersUrl("/post"), { method: "POST", body: { orgId: selectedOrgId.value, dryRun: true, date_updated: stamp.value } });
    notice.value = { recipients: plan.recipients ?? 0, audience: plan.audience ?? "all", demo: plan.demo === true, emailBlocked: plan.emailBlocked ?? null, alreadyTold: plan.alreadyTold ?? 0, notified: plan.notified ?? 0 };
  } catch {
    // No count, no email: the post itself still works.
    notice.value = { recipients: 0, audience: "all", demo: false, emailBlocked: "unavailable", alreadyTold: 0, notified: 0 };
  }
}
async function confirmPost() {
  await posting.run("post", async () => {
    try {
      const res = await $fetch<{ paper: MeetingPaperWork; notice?: any }>(papersUrl("/post"), {
        method: "POST",
        body: { orgId: selectedOrgId.value, date_updated: stamp.value, send: sendEmail.value && ((notice.value?.recipients ?? 0) > 0 || (notice.value?.notified ?? 0) > 0) },
      });
      const wasRevising = revising.value;
      paper.value = res.paper;
      stamp.value = res.paper.date_updated;
      showPost.value = false;
      const n = res.notice;
      const base = wasRevising ? "Changes posted" : "Agenda posted";
      if (!n) toast.success(base);
      else if (n.error || n.skipped === "no-log") toast.warning(`${base}, but nobody was notified.`);
      else if (n.skipped === "already-sent") toast.success(`${base}. Everyone already had this version, so nobody was notified again.`);
      else if (n.emailFailed > 0) toast.warning(`${base}. Emailed ${n.email} of ${n.email + n.emailFailed}; ${n.emailFailed} didn't go.`);
      else if (n.email > 0) toast.success(`${base} and emailed ${n.email}`);
      else if (n.bell > 0) toast.success(`${base} and notified ${n.bell} ${n.bell === 1 ? "member" : "members"} in the app`);
      else toast.warning(`${base}, but nobody was reached.`);
    } catch (e: any) {
      if ((e?.statusCode ?? e?.response?.status) === 409 && e?.data?.data) {
        showPost.value = false;
        conflict.value = { stamp: e.data.data.date_updated ?? null };
        return;
      }
      toast.error(failureReason(e, "Couldn't post the agenda. Try again."));
    }
  });
}

const dayFmt = (d: string | null) => (d ? new Date(d).toLocaleDateString("en-US", { month: "short", day: "numeric" }) : "");
const statusLine = computed(() => {
  const p = paper.value;
  if (!p) return "Not saved yet";
  if (!p.posted_blocks) return "Draft · not posted";
  const when = p.revised_at ? `Revised ${dayFmt(p.revised_at)}` : `Posted ${dayFmt(p.posted_at)}`;
  return hasUnposted.value ? `${when} · changes not posted` : when;
});

// ---- Leaving ----
onBeforeRouteLeave(async () => {
  if (!dirty.value) return true;
  return await confirm({ title: "Leave without saving?", body: "Your changes to the agenda are not saved.", confirmLabel: "Leave" });
});
function warnUnload(e: BeforeUnloadEvent) {
  if (dirty.value) e.preventDefault();
}
onMounted(() => window.addEventListener("beforeunload", warnUnload));
onBeforeUnmount(() => window.removeEventListener("beforeunload", warnUnload));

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

    <MeetingPaperPostSheet v-model:open="showPost" v-model:send="sendEmail" :notice="notice" :revising="revising" word="agenda" :saving="posting.is('post')" :root="posting.root" @confirm="confirmPost" />
  </div>
</template>
