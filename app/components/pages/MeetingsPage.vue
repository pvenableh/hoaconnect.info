<script setup lang="ts">
import {
  Dialog,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { agendaItems, meetingPlainText } from "#core/shared/meetings/agenda-order";
import type { MeetingAttachment } from "#core/shared/meetings/files";
import { formatBytes } from "#core/shared/support/attachments";

type MeetingFile = Omit<MeetingAttachment, "linkId">;

// Wired before the await below, which loses the Nuxt context for composables.
const { buildOrgPath } = useOrgNavigation();
const presentationsBase = usePresentationsBase();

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

const showDetail = ref(false);
const openDetail = (m: any) => {
  selected.value = m;
  showDetail.value = true;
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
        />

        <section v-if="upcoming.length" class="space-y-3">
          <h2 class="type-micro t-text-secondary">Upcoming</h2>
          <!-- The cards get their own container so `.stagger-item`'s :nth-child
               counts cards and starts the first one at 0ms; as direct children of
               the section the <h2> would have taken the first slot. -->
          <div class="grid gap-3">
          <button
            v-for="m in upcoming"
            :key="m.id"
            class="stagger-item ios-card p-4 w-full text-left ios-press"
            @click="openDetail(m)"
          >
            <div class="flex items-center gap-2">
              <Icon :name="'i-lucide-' + (TYPE_ICONS[m.type] || 'users')" class="size-4 t-accent-app" />
              <h3 class="font-semibold t-text">{{ m.title }}</h3>
            </div>
            <p class="text-sm t-text-muted mt-1">
              <Icon name="i-lucide-calendar" class="size-3.5 inline align-[-0.2em] mr-1" />
              {{ formatDateTime(m.meeting_date) }}
              <span v-if="m.location"> · {{ m.location }}</span>
            </p>
            <p v-if="filesOf(m).length" class="mt-1 text-xs t-text-muted">
              <Icon name="i-lucide-paperclip" class="size-3.5 inline align-[-0.2em] mr-0.5" />{{ filesOf(m).length }} {{ filesOf(m).length === 1 ? "file" : "files" }}
            </p>
            <p v-if="decksOf(m).length" class="mt-1 text-xs t-text-muted">
              <Icon name="lucide:presentation" class="size-3.5 inline align-[-0.2em] mr-0.5" />{{ decksOf(m).length === 1 ? "Presentation" : `${decksOf(m).length} presentations` }}
            </p>
          </button>
          </div>
        </section>

        <section v-if="past.length" class="space-y-3">
          <h2 class="type-micro t-text-secondary">Past</h2>
          <div class="grid gap-3">
          <button
            v-for="m in past"
            :key="m.id"
            class="stagger-item ios-card p-4 w-full text-left ios-press"
            @click="openDetail(m)"
          >
            <div class="flex items-center gap-2">
              <Icon :name="'i-lucide-' + (TYPE_ICONS[m.type] || 'users')" class="size-4 t-text-muted" />
              <h3 class="font-semibold t-text">{{ m.title }}</h3>
            </div>
            <p class="text-sm t-text-muted mt-1">
              <Icon name="i-lucide-calendar" class="size-3.5 inline align-[-0.2em] mr-1" />
              {{ formatDateTime(m.meeting_date) }}
            </p>
            <div class="flex items-center gap-3 mt-1 text-xs t-text-muted">
              <span v-if="m.minutes"><Icon name="i-lucide-file-text" class="size-3.5 inline align-[-0.2em] mr-0.5" />Minutes</span>
              <span v-if="m.recording_url"><Icon name="i-lucide-video" class="size-3.5 inline align-[-0.2em] mr-0.5" />Recording</span>
              <span v-if="filesOf(m).length"><Icon name="i-lucide-paperclip" class="size-3.5 inline align-[-0.2em] mr-0.5" />{{ filesOf(m).length }} {{ filesOf(m).length === 1 ? "file" : "files" }}</span>
              <span v-if="decksOf(m).length"><Icon name="lucide:presentation" class="size-3.5 inline align-[-0.2em] mr-0.5" />{{ decksOf(m).length === 1 ? "Presentation" : `${decksOf(m).length} presentations` }}</span>
            </div>
          </button>
          </div>
        </section>

        <!-- The empty state is a sibling of both sections, not a child of Past.
             It used to live inside it, which meant a community with upcoming
             meetings and no past ones still rendered a bare "PAST" heading with
             nothing under it. -->
        <div v-if="pending" class="py-16 flex justify-center"><span class="spinner-ios" role="status" aria-label="Loading meetings" /></div>
        <div v-else-if="!upcoming.length && !past.length" class="ios-card">
          <AppEmptyState
            icon="lucide:calendar-off"
            title="No meetings published yet"
            description="Notices, agendas and minutes appear here once your board publishes them."
          />
        </div>
      </PageContainer>

    <Dialog v-model:open="showDetail">
      <AppDialogContent v-if="selected" class="ui-kit max-w-2xl max-h-[90vh] overflow-y-auto">
        <DialogHeader>
          <DialogTitle>{{ selected.title }}</DialogTitle>
          <DialogDescription>{{ formatDateTime(selected.meeting_date) }}</DialogDescription>
        </DialogHeader>

        <div class="space-y-5 py-2">
          <div v-if="selected.location || selected.virtual_url" class="text-sm t-text-secondary space-y-1">
            <p v-if="selected.location"><Icon name="i-lucide-map-pin" class="size-4 inline align-[-0.2em] mr-1" />{{ selected.location }}</p>
            <p v-if="selected.virtual_url">
              <Icon name="i-lucide-video" class="size-4 inline align-[-0.2em] mr-1" />
              <a :href="selected.virtual_url" target="_blank" class="app-hit t-accent-app underline">Join virtually</a>
            </p>
          </div>

          <div v-if="selectedAgenda.length" data-testid="meeting-agenda">
            <h4 class="type-micro t-text-secondary mb-1">Agenda</h4>
            <ol v-if="selectedAgenda.length > 1" class="list-decimal space-y-1 pl-5 text-sm t-text-secondary">
              <li v-for="item in selectedAgenda" :key="item.key">{{ item.text.replace(/^\s*(\d+[.)]|[-*•])\s+/, "") }}</li>
            </ol>
            <p v-else class="text-sm t-text-secondary">{{ selectedAgenda[0]?.text }}</p>
          </div>

          <div v-if="selectedMinutes">
            <h4 class="type-micro t-text-secondary mb-1">Minutes</h4>
            <p class="whitespace-pre-line text-sm t-text-secondary">{{ selectedMinutes }}</p>
          </div>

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
                  <span v-if="a.is_board_member" class="rounded-md px-2 py-0.5 text-[10px] font-medium t-bg-accent/20 t-text-accent">
                    {{ a.role_at_meeting || "Board" }}
                  </span>
                  <span class="text-xs t-text-muted capitalize">{{ a.attendance }}</span>
                </span>
              </li>
            </ul>
          </div>
        </div>
      </AppDialogContent>
    </Dialog>
  </div>
</template>
