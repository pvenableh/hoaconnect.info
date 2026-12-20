<script setup lang="ts">
import { toast } from "vue-sonner";
import { agendaItems, meetingPlainText } from "#core/shared/meetings/agenda-order";
import type { MeetingAttachment } from "#core/shared/meetings/files";
import { formatBytes } from "#core/shared/support/attachments";
import { groupByMonth } from "#core/shared/month-groups";
import type { MeetingPaperMemberResponse, MeetingPaperWorkResponse } from "#core/shared/meetings/paper/api";
import { failureReason } from "#core/shared/failure-reason";
import { postedPaperOf, type PostedPaper } from "#core/shared/meetings/paper/member-view";
import { recordsForMeeting } from "#core/shared/meetings/room";

type MeetingFile = Omit<MeetingAttachment, "linkId">;

// Wired before the await below, which loses the Nuxt context for composables.
const { buildOrgPath } = useOrgNavigation();
const presentationsBase = usePresentationsBase();
// The Meetings hub (docs/plan-community-simple.md §2.1): Upcoming · Past and minutes, `?tab=`.
const meetingsTabs = useMeetingsTabs({ member: true });
const activeTab = meetingsTabs.active;
// A seated board member starts and joins a meeting's live room here, and plans with the assistant (spec §7
// point 2): `/admin/meetings` stays an admin's. Nobody else sees the controls or asks for the rooms.
const roomOrgId = useState<string | null>("selectedOrgId", () => null);
const rooms = useMeetingRooms(roomOrgId);
const decisionRecords = useBoardroomMinutes(roomOrgId);
watch([roomOrgId, rooms.canRun], ([id, run]) => id && run && decisionRecords.refresh(40), { immediate: true });

const { currentOrg, selectedOrgId } = await useSelectedOrg();
const organization = computed(() => currentOrg.value?.organization || null);
const orgId = computed(() => selectedOrgId.value);

const TYPE_ICONS: Record<string, string> = {
  board: "users",
  annual: "calendar-days",
  special: "star",
  committee: "users-round",
};

const { data: meetings, status } = await useAsyncData(
  `hoa-meetings-member-${orgId.value}`,
  async () => {
    if (!orgId.value) return [];
    try {
      // The published meetings whose audience reaches this member
      // (docs/spec-meeting-audience.md): the server decides, Directus cannot.
      // `with=presentations` adds each meeting's decks this member may open
      // (docs/spec-meeting-presentations.md), and `attachments` its files,
      // each through the asset proxy, all in the same read.
      const res = await $fetch<{ meetings: any[] }>("/api/org/meetings/mine", { query: { orgId: orgId.value, with: "presentations,attachments" } });
      return res.meetings || [];
    } catch (e) {
      console.error("Error fetching meetings:", e);
      return [];
    }
  },
  { watch: [orgId], server: false }
);

// server: false renders "idle" first: count it as loading, or the empty
// state shows before the list has been asked for.
const pending = computed(() => status.value === "idle" || status.value === "pending");

const now = computed(() => new Date());
const upcoming = computed(() =>
  (meetings.value || [])
    .filter((m: any) => m.meeting_date && new Date(m.meeting_date) >= now.value && m.status !== "completed")
    .sort((a: any, b: any) => +new Date(a.meeting_date) - +new Date(b.meeting_date))
);
const past = computed(() =>
  (meetings.value || []).filter(
    (m: any) => !(m.meeting_date && new Date(m.meeting_date) >= now.value && m.status !== "completed")
  )
);

// Phones and desk alike: one grouped list per month (docs/plan-ux-rollout.md
// W1.6), soonest first for what is coming, latest first for what is past.
const thisYear = new Date().getFullYear();
const upcomingMonths = computed(() => groupByMonth(upcoming.value, (m: any) => m.meeting_date, { currentYear: thisYear, undatedLabel: "No date set" }));
const pastSorted = computed(() =>
  [...past.value].sort((a: any, b: any) => (Date.parse(b.meeting_date ?? "") || 0) - (Date.parse(a.meeting_date ?? "") || 0))
);
const pastMonths = computed(() => groupByMonth(pastSorted.value, (m: any) => m.meeting_date, { currentYear: thisYear, undatedLabel: "No date set" }));

// One line under a meeting's title: when, where, and what it carries.
const metaOf = (m: any, isPast: boolean) => {
  const bits = [formatDateTime(m.meeting_date)];
  if (!isPast && m.location) bits.push(m.location);
  if (isPast && m.minutes) bits.push("Minutes");
  if (isPast && m.recording_url) bits.push("Recording");
  const files = filesOf(m).length;
  if (files) bits.push(`${files} ${files === 1 ? "file" : "files"}`);
  const decks = decksOf(m).length;
  if (decks) bits.push(decks === 1 ? "Presentation" : `${decks} presentations`);
  return bits.join(" · ");
};

// RSVP: the home's sheet ("Are you coming?" around HomeRsvp), opened from a row.
// HomeRsvp reads the meeting's RSVPs when it mounts, so nothing is read until asked.
const rsvpId = ref<string | null>(null);

const formatDateTime = (d?: string | null) => {
  if (!d) return "No date set";
  return new Date(d).toLocaleString("en-US", {
    weekday: "short",
    month: "short",
    day: "numeric",
    year: "numeric",
    hour: "numeric",
    minute: "2-digit",
  });
};
const memberName = (m: any) =>
  m ? `${m.first_name || ""} ${m.last_name || ""}`.trim() || "Member" : "Member";

const selected = ref<any | null>(null);
// The agenda is written one item per line (MeetingsAdminPage's textarea), so it
// shows as a numbered list; as v-html its lines ran together into one sentence.
const selectedAgenda = computed(() => agendaItems(meetingPlainText(selected.value?.agenda)));
const selectedMinutes = computed(() => meetingPlainText(selected.value?.minutes));
interface MeetingDeck {
  id: string;
  title: string;
  status: "draft" | "published";
  slideCount: number;
}
const decksOf = (m: any): MeetingDeck[] => (Array.isArray(m?.presentations) ? m.presentations : []);
const selectedDecks = computed(() => decksOf(selected.value));
// The meeting's files: images as thumbnails, PDFs as links, all through the
// asset proxy, which opens them only to the people the meeting reaches.
const filesOf = (m: any): MeetingFile[] => (Array.isArray(m?.attachments) ? m.attachments : []);
const selectedImages = computed(() => filesOf(selected.value).filter((f) => f.isImage));
const selectedDocs = computed(() => filesOf(selected.value).filter((f) => !f.isImage));
const viewerPath = (id: string, present = false) => buildOrgPath(presentationsBase.viewer(id, { present }));

// The meeting's papers (docs/plan-meeting-papers.md): read when a meeting is
// opened, not for the list. Agenda always; minutes only once the meeting is
// not still ahead. The route answers someone with meetings work in a different
// shape (draft and posted); postedPaperOf shows them the posted one only.
const papers = ref<{ agenda: PostedPaper | null; minutes: PostedPaper | null }>({ agenda: null, minutes: null });
/** The server says this person may approve minutes (an admin or a board seat). */
const mayApprove = ref(false);
/** Signing, from the minutes read: the server says whether this person may sign now, with the token for what they are shown. */
const sign = ref<{ may: boolean; seen: string | null; planMessage: string | null }>({ may: false, seen: null, planMessage: null });
let paperRead = 0;
async function loadPapers(m: any) {
  const token = ++paperRead;
  papers.value = { agenda: null, minutes: null };
  mayApprove.value = false;
  sign.value = { may: false, seen: null, planMessage: null };
  if (!orgId.value || !m?.id) return;
  const read = async (kind: "agenda" | "minutes") => {
    try {
      const res = await $fetch<MeetingPaperMemberResponse | MeetingPaperWorkResponse>(`/api/org/meetings/${m.id}/papers/${kind}`, { query: { orgId: orgId.value } });
      if (kind === "minutes" && token === paperRead) {
        mayApprove.value = res.may_approve === true;
        sign.value = { may: res.may_sign === true, seen: res.sign_seen ?? null, planMessage: res.sign_plan_message ?? null };
      }
      return postedPaperOf(res);
    } catch {
      // No paper (or the read failed): the meeting's old text still shows.
      return null;
    }
  };
  const ahead = upcoming.value.some((u: any) => u.id === m.id);
  const [agenda, minutes] = await Promise.all([read("agenda"), ahead ? Promise.resolve(null) : read("minutes")]);
  if (token !== paperRead) return;
  papers.value = { agenda, minutes };
}
// An agenda line that points to earlier minutes links there only when the viewer can open that
// meeting (it is in their list) and its minutes are posted (the posted paper's mirror is on it).
const minutesLinks = computed(() => {
  const out: Record<string, string> = {};
  const walk = (items: any[]) => {
    for (const i of items) {
      const target = i.minutesMeeting ? (meetings.value || []).find((x: any) => String(x.id) === i.minutesMeeting) : null;
      if (target && String(target.minutes ?? "").trim()) {
        out[i.minutesMeeting] = `Minutes of ${target.meeting_date ? new Date(target.meeting_date).toLocaleDateString("en-US", { month: "short", day: "numeric" }) : "that meeting"}`;
      }
      walk(i.children ?? []);
    }
  };
  walk((papers.value.agenda?.blocks ?? []).filter((b: any) => b.type === "item"));
  return out;
});
const openMinutesOf = (id: string) => {
  const target = (meetings.value || []).find((x: any) => String(x.id) === id);
  if (target) openDetail(target);
};
// The PDF link: the route serves the posted paper (the stored file, or one drawn from the posted blocks),
// so any posted paper has one; null before posting.
const paperPdfHref = (kind: "agenda" | "minutes"): string | null =>
  selected.value?.id && orgId.value && papers.value[kind] ? `/api/org/meetings/${selected.value.id}/papers/${kind}/pdf?orgId=${encodeURIComponent(orgId.value)}` : null;

// Approving, where the minutes are read (docs/spec-meeting-papers.md): a board member who is not an
// admin reaches no /admin or /manage page, so this is their only way to it.
const approving = useSaving();
const showApprove = ref(false);
const canApprove = computed(() => mayApprove.value && papers.value.minutes?.status === "posted");
const approveChoices = computed(() =>
  [...(meetings.value || [])]
    .filter((m: any) => m.id !== selected.value?.id)
    .sort((a: any, b: any) => (Date.parse(b.meeting_date ?? "") || 0) - (Date.parse(a.meeting_date ?? "") || 0))
    .map((m: any) => ({ id: String(m.id), label: m.meeting_date ? `${m.title} · ${new Date(m.meeting_date).toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric" })}` : String(m.title) }))
);
async function approveMinutes(date: string, atMeeting: string | null) {
  const meeting = selected.value;
  const read = papers.value.minutes;
  if (!meeting || !read) return;
  const ok = await approving.run("approve", async () => {
    try {
      await $fetch(`/api/org/meetings/${meeting.id}/papers/minutes/approve`, {
        method: "POST",
        body: { orgId: orgId.value, date, atMeeting, seen: read.revisedAt ?? read.postedAt },
      });
      return true;
    } catch (e) {
      toast.error(failureReason(e, "Couldn't mark the minutes approved. Try again."));
      return false;
    }
  });
  if (!ok) return;
  showApprove.value = false;
  toast.success("Minutes marked approved");
  if (selected.value?.id === meeting.id) await loadPapers(meeting);
}

// Signing approved minutes with a typed name, in the same two places as approving.
const signing = useSaving();
const showSign = ref(false);
const canSign = computed(() => sign.value.may && papers.value.minutes?.status === "approved" && !papers.value.minutes?.signature);
async function signMinutes(signedName: string) {
  const meeting = selected.value;
  if (!meeting) return;
  const ok = await signing.run("sign", async () => {
    try {
      await $fetch(`/api/org/meetings/${meeting.id}/papers/minutes/sign`, { method: "POST", body: { orgId: orgId.value, signedName, seen: sign.value.seen } });
      return true;
    } catch (e) {
      toast.error(failureReason(e, "Couldn't sign the minutes. Try again."));
      return false;
    }
  });
  showSign.value = false;
  if (ok) toast.success("Minutes signed");
  // Whatever happened, read the minutes again: a refused signature has a new version to read first.
  if (selected.value?.id === meeting.id) await loadPapers(meeting);
}

const showDetail = ref(false);
// The room opens over the page; a meeting's sheet gives way to it.
watch(rooms.roomOpen, (open) => {
  if (open) showDetail.value = false;
});
const openDetail = (m: any) => {
  selected.value = m;
  showDetail.value = true;
  void loadPapers(m);
};

// A meeting has no detail PAGE — `notificationTargetPath` sends a meeting
// notification to this list, not to a deep link — so the detail DIALOG is the
// moment the member has actually opened the thing they were told about. The
// getter returns null while the dialog is shut, so merely scrolling past a
// meeting in the list never clears its badge.
useMarkItemRead("hoa_meetings", () =>
  showDetail.value ? (selected.value?.id ? String(selected.value.id) : null) : null,
);
</script>

<template>
  <div class="min-h-screen t-bg">
    <PageContainer class="space-y-6">
        <AppPageHeader
          title="Meetings"
          description="Notices, agendas, minutes and recordings for your community."
          :more="rooms.canRun.value ? [{ label: 'Plan with the assistant', icon: 'lucide:list-checks', testid: 'meetings-plan-with-assistant', onSelect: () => rooms.openPlan() }] : undefined"
        />

        <AppTabStrip :items="meetingsTabs.tabs.value" label="Meetings views" />

        <MeetingsLiveRooms v-if="activeTab === 'upcoming'" :rooms="rooms" />

        <section v-if="activeTab === 'upcoming' && upcoming.length" class="space-y-3" data-testid="meetings-upcoming">
          <h2 class="type-section">Upcoming</h2>
          <div v-for="g in upcomingMonths" :key="`up-${g.key}`" class="space-y-1.5">
            <h3 class="type-meta px-4" data-testid="meetings-month">{{ g.label }}</h3>
            <AppGroupedList as="ul">
              <li v-for="m in g.items" :key="m.id" class="meeting-row" data-record-row>
                <!-- allow-raw-button: a meeting row -->
                <button type="button" class="meeting-row__open ios-press" @click="openDetail(m)">
                  <Icon :name="'i-lucide-' + (TYPE_ICONS[m.type] || 'users')" class="size-4 shrink-0 t-accent-app" aria-hidden="true" />
                  <span class="min-w-0 flex-1">
                    <span class="type-card block truncate">{{ m.title }}</span>
                    <span class="type-meta block truncate">{{ metaOf(m, false) }}</span>
                  </span>
                </button>
                <MeetingsRoomControl :rooms="rooms" :meeting="m" startable class="shrink-0" />
                <AppButton size="sm" variant="outline" class="shrink-0" :aria-label="`RSVP to ${m.title}`" data-testid="meeting-rsvp" @click="rsvpId = String(m.id)">
                  RSVP
                </AppButton>
              </li>
            </AppGroupedList>
          </div>
        </section>

        <section v-if="activeTab === 'past' && past.length" class="space-y-3" data-testid="meetings-past">
          <h2 class="type-section">Past</h2>
          <div v-for="g in pastMonths" :key="`past-${g.key}`" class="space-y-1.5">
            <h3 class="type-meta px-4" data-testid="meetings-month">{{ g.label }}</h3>
            <AppGroupedList as="ul">
              <li v-for="m in g.items" :key="m.id" class="meeting-row" data-record-row>
                <!-- allow-raw-button: a meeting row -->
                <button type="button" class="meeting-row__open ios-press" @click="openDetail(m)">
                  <Icon :name="'i-lucide-' + (TYPE_ICONS[m.type] || 'users')" class="size-4 shrink-0 t-text-muted" aria-hidden="true" />
                  <span class="min-w-0 flex-1">
                    <span class="type-card block truncate">{{ m.title }}</span>
                    <span class="type-meta block truncate">{{ metaOf(m, true) }}</span>
                  </span>
                  <Icon name="lucide:chevron-right" class="size-4 shrink-0 t-text-muted" aria-hidden="true" />
                </button>
              </li>
            </AppGroupedList>
          </div>
        </section>

        <!-- The empty state is a sibling of both sections, not a child of Past.
             It used to live inside it, which meant a community with upcoming
             meetings and no past ones still rendered a bare "PAST" heading with
             nothing under it. -->
        <div v-if="pending" class="py-16 flex justify-center"><span class="spinner-ios" role="status" aria-label="Loading meetings" /></div>
        <p v-else-if="activeTab === 'upcoming' && !upcoming.length && past.length" class="type-meta" data-testid="meetings-upcoming-empty">
          Nothing scheduled. Past meetings and their minutes are under Past and minutes.
        </p>
        <p v-else-if="activeTab === 'past' && !past.length && upcoming.length" class="type-meta" data-testid="meetings-past-empty">
          No past meetings yet. Their minutes and recordings collect here.
        </p>
        <div v-else-if="!upcoming.length && !past.length" class="ios-card">
          <AppEmptyState
            icon="lucide:calendar-off"
            title="No meetings published yet"
            description="Notices, agendas and minutes appear here once your board publishes them."
          />
        </div>
      </PageContainer>

    <!-- The meeting, as a sheet (a centred dialog at the desk). -->
    <AppBottomSheet
      v-model:open="showDetail"
      :title="selected?.title ?? 'Meeting'"
      :description="selected ? formatDateTime(selected.meeting_date) : undefined"
      size="lg"
      :confirm-discard="false"
    >
        <div v-if="selected" class="space-y-5 py-2" data-testid="meeting-detail">
          <MeetingsRoomControl :rooms="rooms" :meeting="selected" :startable="upcoming.some((m: any) => m.id === selected.id)" size="default" />

          <div v-if="upcoming.some((m: any) => m.id === selected.id)" data-testid="meeting-detail-rsvp">
            <h4 class="type-micro t-text-secondary">Are you coming?</h4>
            <HomeRsvp :meeting-id="String(selected.id)" />
          </div>

          <div v-if="selected.location || selected.virtual_url" class="text-sm t-text-secondary space-y-1">
            <p v-if="selected.location"><Icon name="i-lucide-map-pin" class="size-4 inline align-[-0.2em] mr-1" />{{ selected.location }}</p>
            <p v-if="selected.virtual_url">
              <Icon name="i-lucide-video" class="size-4 inline align-[-0.2em] mr-1" />
              <a :href="selected.virtual_url" target="_blank" class="app-hit t-accent-app underline">Join virtually</a>
            </p>
          </div>

          <!-- A posted paper draws from its blocks; a meeting with old text and no
               paper keeps showing that text. -->
          <div v-if="papers.agenda || selectedAgenda.length" data-testid="meeting-agenda">
            <h4 class="type-micro t-text-secondary mb-1">Agenda</h4>
            <MeetingPaperView
              v-if="papers.agenda"
              kind="agenda"
              :blocks="papers.agenda.blocks"
              :status="papers.agenda.status"
              :revised-at="papers.agenda.revisedAt"
              :minutes-links="minutesLinks"
              @open-minutes="openMinutesOf"
            >
              <template v-if="paperPdfHref('agenda')" #actions>
                <a :href="paperPdfHref('agenda')!" class="app-hit t-accent-app underline text-sm" data-testid="paper-pdf">Agenda (PDF)</a>
              </template>
            </MeetingPaperView>
            <template v-else>
              <ol v-if="selectedAgenda.length > 1" class="list-decimal space-y-1 pl-5 text-sm t-text-secondary">
                <li v-for="item in selectedAgenda" :key="item.key">{{ item.text.replace(/^\s*(\d+[.)]|[-*•])\s+/, "") }}</li>
              </ol>
              <p v-else class="text-sm t-text-secondary">{{ selectedAgenda[0]?.text }}</p>
            </template>
          </div>

          <div v-if="papers.minutes || selectedMinutes" data-testid="meeting-minutes">
            <h4 class="type-micro t-text-secondary mb-1">Minutes</h4>
            <MeetingPaperView
              v-if="papers.minutes"
              kind="minutes"
              :blocks="papers.minutes.blocks"
              :status="papers.minutes.status"
              :revised-at="papers.minutes.revisedAt"
              :approved-at="papers.minutes.approvedAt"
              :quorum="papers.minutes.quorum"
              :signed-line="papers.minutes.signature?.line"
            >
              <template v-if="paperPdfHref('minutes')" #actions>
                <a :href="paperPdfHref('minutes')!" class="app-hit t-accent-app underline text-sm" data-testid="paper-pdf">Minutes (PDF)</a>
                <AppButton v-if="canApprove" type="button" variant="outline" size="sm" class="ml-4" data-testid="minutes-approve" @click="showApprove = true">
                  <Icon name="lucide:badge-check" class="size-4" aria-hidden="true" />Mark approved
                </AppButton>
                <AppButton v-if="canSign" type="button" variant="outline" size="sm" class="ml-4" data-testid="minutes-sign" @click="showSign = true">
                  <Icon name="lucide:pen-line" class="size-4" aria-hidden="true" />Sign minutes
                </AppButton>
                <p v-if="sign.planMessage && papers.minutes.status === 'approved' && !papers.minutes.signature" class="type-meta mt-2" data-testid="minutes-sign-plan">{{ sign.planMessage }}</p>
              </template>
            </MeetingPaperView>
            <p v-else class="whitespace-pre-line text-sm t-text-secondary">{{ selectedMinutes }}</p>
          </div>

          <!-- Beside the minutes, never merged with them (spec-community-simple §7 point 7). -->
          <MeetingsDecisionRecords v-if="rooms.canRun.value" :records="recordsForMeeting(decisionRecords.list.value, selected.id)" />
          <MeetingsMotions v-if="rooms.canRun.value" :meeting-id="selected.id" />

          <div v-if="selected.recording_url">
            <h4 class="type-micro t-text-secondary mb-1">Recording</h4>
            <a :href="selected.recording_url" target="_blank" class="app-hit t-accent-app underline text-sm">
              <Icon name="i-lucide-play-circle" class="size-4 inline align-[-0.2em] mr-1" />Watch recording
            </a>
          </div>

          <div v-if="selectedDecks.length" data-testid="meeting-presentations">
            <h4 class="type-micro t-text-secondary mb-2">Presentations</h4>
            <ul class="space-y-2">
              <li v-for="d in selectedDecks" :key="d.id" class="flex items-center justify-between gap-3 text-sm">
                <NuxtLink :to="viewerPath(d.id)" class="min-w-0 flex items-center gap-2 t-accent-app underline">
                  <Icon name="lucide:presentation" class="size-4 shrink-0" aria-hidden="true" />
                  <span class="truncate">{{ d.title }}</span>
                </NuxtLink>
                <span class="flex shrink-0 items-center gap-2">
                  <span class="text-xs t-text-muted tabular-nums">
                    {{ d.slideCount }} slide{{ d.slideCount === 1 ? "" : "s" }}<span v-if="d.status === 'draft'"> · Draft</span>
                  </span>
                  <AppButton v-if="d.slideCount" as-child size="sm" variant="outline">
                    <NuxtLink :to="viewerPath(d.id, true)" :aria-label="`Present ${d.title}`">
                      <Icon name="lucide:play" class="size-3.5 mr-1" aria-hidden="true" />
                      Present
                    </NuxtLink>
                  </AppButton>
                </span>
              </li>
            </ul>
          </div>

          <div v-if="selectedImages.length || selectedDocs.length" data-testid="meeting-attachments">
            <h4 class="type-micro t-text-secondary mb-2">Attachments</h4>
            <ul v-if="selectedImages.length" class="mb-2 grid grid-cols-3 gap-2 sm:grid-cols-4">
              <li v-for="f in selectedImages" :key="f.id">
                <a :href="f.url" target="_blank" rel="noopener" class="block overflow-hidden rounded-lg border t-border" :aria-label="`Open ${f.filename || 'image'}`">
                  <img :src="`${f.url}?width=240&height=240&fit=cover`" :alt="f.filename || ''" loading="lazy" class="aspect-square w-full object-cover" />
                </a>
              </li>
            </ul>
            <ul v-if="selectedDocs.length" class="space-y-1.5">
              <li v-for="f in selectedDocs" :key="f.id" class="flex items-center justify-between gap-3 text-sm">
                <a :href="f.url" target="_blank" rel="noopener" class="app-hit min-w-0 flex items-center gap-2 t-accent-app underline">
                  <Icon name="lucide:file-text" class="size-4 shrink-0" aria-hidden="true" />
                  <span class="truncate">{{ f.filename || "Document" }}</span>
                </a>
                <span v-if="f.filesize" class="shrink-0 text-xs t-text-muted tabular-nums">{{ formatBytes(f.filesize) }}</span>
              </li>
            </ul>
          </div>

          <div v-if="selected.attendees?.length">
            <h4 class="type-micro t-text-secondary mb-2">Attendees</h4>
            <ul class="space-y-1.5">
              <li v-for="a in selected.attendees" :key="a.id" class="flex items-center justify-between text-sm">
                <span class="t-text">{{ memberName(a.hoa_member) }}</span>
                <span class="flex items-center gap-2">
                  <span v-if="a.is_board_member" class="type-micro t-text-accent">
                    {{ a.role_at_meeting || "Board" }}
                  </span>
                  <span class="text-xs t-text-muted capitalize">{{ a.attendance }}</span>
                </span>
              </li>
            </ul>
          </div>
        </div>
    </AppBottomSheet>

    <!-- The live room, over the page (`?live=` / `?plan=1`). -->
    <MeetingsRoomSheet :rooms="rooms" />

    <MeetingPaperApproveSheet v-model:open="showApprove" :meetings="approveChoices" :saving="approving.is('approve')" :root="approving.root" @confirm="approveMinutes" />
    <MeetingPaperSignSheet v-model:open="showSign" :saving="signing.is('sign')" :root="signing.root" @confirm="signMinutes" />

    <AppBottomSheet :open="!!rsvpId" title="Are you coming?" :confirm-discard="false" @update:open="(v: boolean) => !v && (rsvpId = null)">
      <HomeRsvp v-if="rsvpId" :meeting-id="rsvpId" />
    </AppBottomSheet>
  </div>
</template>

<style scoped>
/* A row: the meeting opens from its title; RSVP sits beside it, not inside it. */
.meeting-row {
  display: flex;
  align-items: center;
  gap: 0.5rem;
  padding-right: calc(var(--card-inset) + 0.375rem);
}
.meeting-row__open {
  display: flex;
  flex: 1;
  min-width: 0;
  align-items: center;
  gap: 0.75rem;
  padding: 0.75rem 0 0.75rem calc(var(--card-inset) + 0.375rem);
  text-align: left;
  color: inherit;
}
</style>
