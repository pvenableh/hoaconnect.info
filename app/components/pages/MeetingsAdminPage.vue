<script setup lang="ts">
import { askDate } from "#core/shared/ai/ask";
import { toast } from "vue-sonner";
import { meetingInputsToTimestamp, meetingTimestampToInputs } from "#core/shared/meetings/date-fields";
import { meetingDecksOf } from "#core/shared/presentations/meeting-decks";
import { MAX_DECKS_PER_MEETING } from "#core/shared/presentations/slides";
import { newMeetingAudience } from "#core/shared/meetings/default-audience";
import { MAX_MEETING_ATTACHMENTS, meetingAttachmentOut, type MeetingAttachment } from "#core/shared/meetings/files";
import {
  MEETING_FILE_KINDS,
  MEETING_FILE_KIND_LABELS,
  hasPaper,
  isPaperUnavailable,
  missingPapers,
  missingPapersLabel,
  type MeetingFileKind,
  type MeetingPaper,
} from "#core/shared/meetings/missing-papers";
import { PREPARING_PHOTO, WEB_PHOTO_TYPES, fitForUpload } from "#core/app/utils/photo-upload";
import { formatBytes } from "#core/shared/support/attachments";
import { nextMeeting } from "#core/shared/meetings/reminder";
import { failureReason } from "#core/shared/failure-reason";
import { recordsForMeeting } from "#core/shared/meetings/room";

const { confirm } = useConfirm();

// Every read and write goes through /api/org/meetings (docs/spec-delegation.md),
// behind the `meetings` area with the app's token, so an admin, a manager with
// the grant and a helper or committee holding it work this page the same way.
const { announce } = useNotifyEvent();
// The Board Room's decision records are an admin's; a manager or helper does
// not see the strip (its routes and the minutes pages are admin-only).
const { isAdminOfCurrentDomain, canWorkArea } = useCurrentDomainAccess();
// Phone-first (docs/plan-ux-rollout.md W11.1): the next meeting leads; the rest
// are grouped rows that open the edit sheet. The minutes are written at a
// computer (2.8): the phone's sheet shows them read-only.
const phone = usePhoneLayout();
// Send Reminder: whoever works Meetings (POST /api/org/meetings/:id/remind checks the same).
const mayRemind = computed(() => canWorkArea("meetings"));
// Who a new board meeting starts open to (Setup › Features, Meetings).
const { modules: orgModules } = useModules();

// Board Room decision records live HERE, not only inside the Board Room: an
// HOA already keeps its record of itself under Meetings, and minutes you had to
// know about an AI feature to find would not be a governance record at all.
// Wired before the await below — a composable called after one has lost the
// Nuxt context by the time it runs.
const { buildOrgPath } = useOrgNavigation();
const boardroomOrgId = useScreenOrgId();
const boardroomMinutes = useBoardroomMinutes(boardroomOrgId);
const boardroomRecordsHref = computed(() => buildOrgPath("/admin/meetings/minutes"));
watch(boardroomOrgId, (id) => id && isAdminOfCurrentDomain.value && boardroomMinutes.refresh(40), { immediate: true });

// The Meetings hub (docs/plan-community-simple.md §2.1): Upcoming · Past and minutes · Presentations, from the
// registry. The tab is `?tab=`; the deck editor's Back returns to `?tab=presentations`.
const meetingsTabs = useMeetingsTabs();
const activeTab = meetingsTabs.active;
const tabPanels = computed(() => meetingsTabs.tabs.value.map((t) => ({ value: t.key })));
// The live room inside a meeting: Start and Join for an admin or a seat (`?live=`), and Plan with the
// assistant for the whole association (`?plan=1`, where the old Board Room path lands).
const rooms = useMeetingRooms(boardroomOrgId);
const recordsOf = (meetingId: string | number | null | undefined) => recordsForMeeting(boardroomMinutes.list.value, meetingId);
const presentationsList = ref<{ openNew: () => void; openImport: () => void } | null>(null);
const presentationsBase = usePresentationsBase();

const { currentOrg, selectedOrgId } = await useSelectedOrg();
const organization = computed(() => currentOrg.value?.organization || null);
const orgId = computed(() => selectedOrgId.value);

const TYPE_OPTIONS = [
  { value: "board", label: "Board Meeting", icon: "users" },
  { value: "annual", label: "Annual Meeting", icon: "calendar-days" },
  { value: "special", label: "Special Meeting", icon: "star" },
  { value: "committee", label: "Committee Meeting", icon: "users-round" },
];
const STATUS_OPTIONS = [
  { value: "scheduled", label: "Scheduled" },
  { value: "in_progress", label: "In Progress" },
  { value: "completed", label: "Completed" },
  { value: "canceled", label: "Canceled" },
];
const AUDIENCE_OPTIONS = [
  { value: "all", label: "Everyone" },
  { value: "owners", label: "Owners" },
  { value: "tenants", label: "Tenants" },
  { value: "board_members", label: "Board Members" },
];
const BOARD_TITLE_LABELS: Record<string, string> = {
  president: "President",
  vice_president: "Vice President",
  secretary: "Secretary",
  treasurer: "Treasurer",
  director: "Director",
};

const typeInfo = (t?: string | null) =>
  TYPE_OPTIONS.find((o) => o.value === t) || TYPE_OPTIONS[0];

// ---- Data ----
interface MeetingsPage {
  meetings: any[];
  members: any[];
  boardTerms: any[];
}
const { data: page, refresh: refreshMeetings } = await useAsyncData<MeetingsPage>(
  `hoa-meetings-admin-${orgId.value}`,
  async () => {
    if (!orgId.value) return { meetings: [], members: [], boardTerms: [] };
    try {
      return await $fetch<MeetingsPage>("/api/org/meetings", { query: { orgId: orgId.value } });
    } catch (e) {
      console.error("Error fetching meetings:", e);
      return { meetings: [], members: [], boardTerms: [] };
    }
  },
  { watch: [orgId], server: false }
);
const meetings = computed(() => page.value?.meetings ?? []);
const members = computed(() => page.value?.members ?? []);
const boardTerms = computed(() => page.value?.boardTerms ?? []);

// ---- Grouping ----
const now = computed(() => new Date());
// The page leads with the next meeting; Upcoming and Past are the rest.
const next = computed<any | null>(() => nextMeeting((meetings.value || []) as any[], now.value));
const upcoming = computed(() =>
  (meetings.value || [])
    .filter((m: any) => m.id !== next.value?.id)
    .filter((m: any) => m.meeting_date && new Date(m.meeting_date) >= now.value && m.status !== "completed")
    .sort((a: any, b: any) => +new Date(a.meeting_date) - +new Date(b.meeting_date))
);
const past = computed(() =>
  (meetings.value || [])
    .filter((m: any) => m.id !== next.value?.id)
    .filter((m: any) => !(m.meeting_date && new Date(m.meeting_date) >= now.value && m.status !== "completed"))
);

// Past meetings with no agenda or minutes (core/shared/meetings/missing-papers.ts): a tag, and a view of only those.
const missingTag = (m: any) => missingPapersLabel(missingPapers(m, now.value));
const missingCount = computed(() => past.value.filter((m: any) => missingTag(m)).length);
const pastView = ref<string>("all");
const pastViews = computed(() => [
  { value: "all", label: "All" },
  { value: "missing", label: "Missing papers", count: missingCount.value },
]);
// The last one fixed puts the whole list back: the switch is gone by then.
watch(missingCount, (n) => {
  if (!n) pastView.value = "all";
});
const pastShown = computed(() => (pastView.value === "missing" ? past.value.filter((m: any) => missingTag(m)) : past.value));

// A phone row: the date and place as one meta line, status as a dot.
const rowMeta = (m: any) => [missingTag(m), formatDateTime(m.meeting_date), m.location].filter(Boolean).join(" · ");
const rowStatus = (m: any): { status: "ok" | "warn" | "bad" | "neutral"; label: string } =>
  m.status === "canceled"
    ? { status: "bad", label: "Canceled" }
    : !m.is_published
      ? { status: "neutral", label: "Draft" }
      : missingTag(m)
        ? { status: "warn", label: missingTag(m)! }
      : m.status === "completed"
        ? { status: "ok", label: "Completed" }
        : { status: "ok", label: "Published" };

// ---- Send a reminder (the next meeting) ----
const remindOpen = ref(false);

// ---- Helpers ----
const memberName = (m: any) => {
  if (!m) return "Unknown";
  const id = typeof m === "object" ? m.id : m;
  const rec = (members.value || []).find((x: any) => x.id === id) || (typeof m === "object" ? m : null);
  return rec ? `${rec.first_name || ""} ${rec.last_name || ""}`.trim() || "Unnamed" : "Unknown";
};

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

// Find the active board term for a member as of a date (snapshot source)
const activeTermFor = (memberId: string, dateISO: string) => {
  const d = dateISO ? new Date(dateISO) : new Date();
  return (boardTerms.value || []).find((t: any) => {
    const tid = typeof t.hoa_member === "object" ? t.hoa_member?.id : t.hoa_member;
    if (tid !== memberId) return false;
    const start = t.term_start ? new Date(t.term_start) : null;
    const end = t.term_end ? new Date(t.term_end) : null;
    return (!start || start <= d) && (!end || end >= d);
  });
};

// ---- Form ----
const DEFAULT_TIME = "18:00";
const showModal = ref(false);
const editingId = ref<string | null>(null);
const saving = useSaving();

interface AttendeeRow {
  id?: string; // existing attendee record id
  hoa_member: string;
  role_at_meeting: string;
  board_term: string | null;
  is_board_member: boolean;
  attendance: string;
}

const form = reactive({
  title: "",
  type: "board" as string,
  status: "scheduled" as string,
  meeting_date_date: "",
  meeting_date_time: DEFAULT_TIME,
  location: "",
  virtual_url: "",
  agenda: "",
  minutes: "",
  recording_url: "",
  is_published: false,
  target_audience: "all" as string,
});
const formAttendees = ref<AttendeeRow[]>([]);
// The meeting's decks, in order (docs/spec-meeting-presentations.md). Saved
// with PUT /api/org/meetings/:id/presentations after the meeting itself.
interface DeckPick {
  id: string;
  title: string;
  status: "draft" | "published";
}
const formDecks = ref<DeckPick[]>([]);
const originalDeckIds = ref<string[]>([]);
const deckPick = ref<string>("");
// Every deck of the community, for the picker: read when the form opens.
const allDecks = ref<DeckPick[] | null>(null);
const decksLoading = ref(false);
async function loadDecks() {
  if (decksLoading.value || !orgId.value) return;
  decksLoading.value = true;
  try {
    const res = await $fetch<{ presentations: DeckPick[] }>("/api/org/presentations", { query: { orgId: orgId.value } });
    allDecks.value = res.presentations.map((d) => ({ id: d.id, title: d.title, status: d.status }));
  } catch (e) {
    console.error("Error fetching presentations:", e);
    allDecks.value = [];
  } finally {
    decksLoading.value = false;
  }
}
const deckChoices = computed(() => (allDecks.value ?? []).filter((d) => !formDecks.value.some((f) => f.id === d.id)));
const decksFull = computed(() => formDecks.value.length >= MAX_DECKS_PER_MEETING);
const addDeck = () => {
  const deck = deckChoices.value.find((d) => d.id === deckPick.value);
  if (!deck || decksFull.value) return;
  formDecks.value = [...formDecks.value, deck];
  deckPick.value = "";
};
const removeDeck = (id: string) => {
  formDecks.value = formDecks.value.filter((d) => d.id !== id);
};
const decksChanged = computed(() => formDecks.value.map((d) => d.id).join() !== originalDeckIds.value.join());

// Attachments (hoa_meetings_files): a PDF or an image, stored as the meeting's
// record file and served only to whoever the meeting reaches, through the
// asset proxy. On a saved meeting each file uploads as soon as it is picked;
// on a new one they wait and upload right after Create.
const formAttachments = ref<MeetingAttachment[]>([]);
const pendingFiles = ref<File[]>([]);
const attachmentInput = ref<HTMLInputElement | null>(null);
const ATTACHMENT_ACCEPT = "application/pdf,image/jpeg,image/png,image/webp";
const attachmentCount = computed(() => formAttachments.value.length + pendingFiles.value.length);
const attachmentsFull = computed(() => attachmentCount.value >= MAX_MEETING_ATTACHMENTS);

async function uploadAttachment(meetingId: string, file: File): Promise<MeetingAttachment | null> {
  const body = new FormData();
  body.append("orgId", orgId.value ?? "");
  body.append("file", file, file.name);
  const res = await $fetch<{ attachment: MeetingAttachment | null }>(`/api/org/meetings/${meetingId}/attachments`, { method: "POST", body });
  return res.attachment;
}

/** A photo being redrawn to fit the 4 MB upload cap (fitForUpload). */
const preparingAttachment = ref(false);
async function onAttachmentsPicked(e: Event) {
  const input = e.target as HTMLInputElement;
  const room = MAX_MEETING_ATTACHMENTS - attachmentCount.value;
  const picked = Array.from(input.files ?? []).slice(0, Math.max(0, room));
  input.value = "";
  // One upload is one Vercel request: a photo over 4 MB is redrawn to fit, a PDF over it is refused here.
  const files: File[] = [];
  for (const f of picked) {
    const out = await fitForUpload(f, { types: WEB_PHOTO_TYPES, preparing: preparingAttachment });
    if (out.error) toast.error(`${f.name}: ${out.error}`);
    else files.push(out.file);
  }
  if (!files.length) return;
  if (!editingId.value) {
    pendingFiles.value = [...pendingFiles.value, ...files];
    return;
  }
  await saving.run("attach", async () => {
    let added = 0;
    try {
      for (const f of files) {
        const a = await uploadAttachment(editingId.value, f);
        if (a) formAttachments.value = [...formAttachments.value, a];
        added++;
      }
      toast.success(`${added} file${added === 1 ? "" : "s"} attached`);
    } catch (err: any) {
      toast.error(failureReason(err, "Couldn't attach the file"));
    } finally {
      if (added) void refreshMeetings();
    }
  });
}

async function removeAttachment(a: MeetingAttachment) {
  if (!editingId.value) return;
  await saving.run(`file-${a.id}`, async () => {
    try {
      await $fetch(`/api/org/meetings/${editingId.value}/attachments/${a.id}`, { method: "DELETE", query: { orgId: orgId.value } });
      formAttachments.value = formAttachments.value.filter((x) => x.id !== a.id);
      void refreshMeetings();
    } catch (err: any) {
      toast.error(failureReason(err, "Couldn't remove the file"));
    }
  });
}

// What a file is: suggested from its name on upload, changed here.
async function setAttachmentKind(a: MeetingAttachment, kind: MeetingFileKind) {
  if (!editingId.value || a.kind === kind) return;
  const meetingId = editingId.value;
  await saving.run(`kind-${a.id}`, async () => {
    try {
      await $fetch(`/api/org/meetings/${meetingId}/attachments/${a.id}`, { method: "PATCH", body: { orgId: orgId.value, kind } });
      formAttachments.value = formAttachments.value.map((x) => (x.id === a.id ? { ...x, kind } : x));
      await refreshMeetings();
    } catch (err: any) {
      // A new array, so the select goes back to what is stored.
      formAttachments.value = formAttachments.value.map((x) => ({ ...x }));
      toast.error(failureReason(err, "Couldn't change what the file is"));
    }
  }, { choice: kind });
}

// The open meeting as stored: which papers it lacks, and which someone said will not turn up.
const editingMeeting = computed<any | null>(() => (meetings.value as any[]).find((m) => m.id === editingId.value) ?? null);
const paperState = (paper: MeetingPaper): "missing" | "unavailable" | null => {
  const m = editingMeeting.value;
  if (!m) return null;
  if (isPaperUnavailable(m, paper) && !hasPaper(m, paper)) return "unavailable";
  return missingPapers(m, now.value).includes(paper) ? "missing" : null;
};
async function setPaperUnavailable(paper: MeetingPaper, unavailable: boolean) {
  const meetingId = editingId.value;
  if (!meetingId) return;
  await saving.run(`paper-${paper}`, async () => {
    try {
      await $fetch(`/api/org/meetings/${meetingId}/papers-unavailable`, { method: "PUT", body: { orgId: orgId.value, paper, unavailable } });
      await refreshMeetings();
    } catch (err: any) {
      toast.error(failureReason(err, "Couldn't save that"));
    }
  });
}

const removePending = (idx: number) => {
  pendingFiles.value = pendingFiles.value.filter((_, i) => i !== idx);
};

const attachmentsOf = (m: any): MeetingAttachment[] =>
  ((m?.attachments ?? []) as any[]).map(meetingAttachmentOut).filter((a): a is MeetingAttachment => !!a);
// The attendee rows as last saved, by row id: what a save compares against to
// send only the rows removed or changed. Kept up to date step by step, so a
// retry after a partial failure never sends a finished step again.
type SavedAttendee = Pick<AttendeeRow, "attendance" | "role_at_meeting">;
const savedAttendees = ref<Record<string, SavedAttendee>>({});
const savedOf = (a: AttendeeRow): SavedAttendee => ({ attendance: a.attendance, role_at_meeting: a.role_at_meeting });
const attendeePick = ref<string>("");

const meetingDateISO = computed(() =>
  meetingInputsToTimestamp(form.meeting_date_date, form.meeting_date_time || DEFAULT_TIME)
);

const resetForm = () => {
  form.title = "";
  form.type = "board";
  form.status = "scheduled";
  form.meeting_date_date = "";
  form.meeting_date_time = DEFAULT_TIME;
  form.location = "";
  form.virtual_url = "";
  form.agenda = "";
  form.minutes = "";
  form.recording_url = "";
  form.is_published = false;
  form.target_audience = "all";
  formAttendees.value = [];
  savedAttendees.value = {};
  attendeePick.value = "";
  formDecks.value = [];
  originalDeckIds.value = [];
  deckPick.value = "";
  formAttachments.value = [];
  pendingFiles.value = [];
  editingId.value = null;
};

// A new meeting starts with the community's default for its type, and follows
// the type until someone picks an audience for this meeting.
const audienceTouched = ref(false);
const applyDefaultAudience = () => {
  if (!editingId.value && !audienceTouched.value) form.target_audience = newMeetingAudience(form.type, orgModules.value);
};
watch(() => form.type, applyDefaultAudience);

const handleAdd = () => {
  resetForm();
  audienceTouched.value = false;
  applyDefaultAudience();
  showModal.value = true;
};
// "+ New → New Meeting" and Spotlight land here with ?new=meeting.
useCreateIntent("meeting", () => {
  void meetingsTabs.go("upcoming");
  handleAdd();
});

const handleEdit = (m: any) => {
  resetForm();
  form.title = m.title || "";
  form.type = m.type || "board";
  form.status = m.status || "scheduled";
  const p = meetingTimestampToInputs(m.meeting_date, DEFAULT_TIME);
  form.meeting_date_date = p.date;
  form.meeting_date_time = p.time;
  form.location = m.location || "";
  form.virtual_url = m.virtual_url || "";
  form.agenda = m.agenda || "";
  form.minutes = m.minutes || "";
  form.recording_url = m.recording_url || "";
  form.is_published = !!m.is_published;
  form.target_audience = m.target_audience || "all";
  formAttendees.value = (m.attendees || []).map((a: any) => ({
    id: a.id,
    hoa_member: typeof a.hoa_member === "object" ? a.hoa_member?.id : a.hoa_member,
    role_at_meeting: a.role_at_meeting || "",
    board_term: typeof a.board_term === "object" ? a.board_term?.id : a.board_term || null,
    is_board_member: !!a.is_board_member,
    attendance: a.attendance || "present",
  }));
  savedAttendees.value = Object.fromEntries(formAttendees.value.filter((a) => a.id).map((a) => [a.id!, savedOf(a)]));
  formDecks.value = meetingDecksOf(m);
  originalDeckIds.value = formDecks.value.map((d) => d.id);
  formAttachments.value = attachmentsOf(m);
  editingId.value = m.id;
  showModal.value = true;
};

// Anchor the AI assistant to the meeting being viewed/edited while the modal is
// open, so the assistant answers about THIS meeting (and keeps its own thread).
const { setContext: setAiFocus, clearContext: clearAiFocus } = useAiContext();
watch(showModal, (open) => {
  if (open) void loadDecks();
  if (open && editingId.value) {
    setAiFocus({
      entityType: "meeting",
      entityId: editingId.value,
      label: form.title || "Meeting",
      record: {
        when: form.meeting_date_date ? `${askDate(form.meeting_date_date)}${form.meeting_date_time ? ` at ${form.meeting_date_time}` : ""}` : null,
        location: form.location || null,
        agenda: form.agenda || null,
      },
    });
  } else {
    clearAiFocus();
  }
});

// Add an attendee, snapshotting their board role as of the meeting date
const addAttendee = () => {
  const memberId = attendeePick.value;
  if (!memberId) return;
  if (formAttendees.value.some((a) => a.hoa_member === memberId)) {
    toast.info("That person is already an attendee");
    return;
  }
  const term = activeTermFor(memberId, meetingDateISO.value || "");
  formAttendees.value.push({
    hoa_member: memberId,
    board_term: term?.id || null,
    role_at_meeting: term ? BOARD_TITLE_LABELS[term.title as string] || "Board Member" : "Attendee",
    is_board_member: !!term,
    attendance: "present",
  });
  attendeePick.value = "";
};

const removeAttendeeRow = (idx: number) => {
  formAttendees.value.splice(idx, 1);
};

const handleSubmit = async () => {
  if (!organization.value?.id) return toast.error("No organization selected");
  if (!form.title.trim()) return toast.error("Title is required");

  const orgIdNow = organization.value.id;
  await saving.run(async () => {
    let createdId: string | null = null;
    try {
      const data = {
        title: form.title,
        type: form.type,
        status: form.status,
        meeting_date: meetingDateISO.value,
        location: form.location || null,
        virtual_url: form.virtual_url || null,
        recording_url: form.recording_url || null,
        is_published: form.is_published,
        target_audience: form.target_audience,
      };

      let meetingId = editingId.value;
      if (meetingId) {
        await $fetch(`/api/org/meetings/${meetingId}`, { method: "PATCH", body: { orgId: orgIdNow, ...data } });
      } else {
        const created = await $fetch<{ meeting: { id: string } }>("/api/org/meetings", { method: "POST", body: { orgId: orgIdNow, ...data } });
        meetingId = createdId = created.meeting.id;
      }

      if (meetingId) {
        // Delete removed attendees
        const keptIds = formAttendees.value.map((a) => a.id).filter(Boolean) as string[];
        const toDelete = Object.keys(savedAttendees.value).filter((id) => !keptIds.includes(id));
        for (const id of toDelete) {
          await $fetch(`/api/org/meetings/${meetingId}/attendees/${id}`, { method: "DELETE", query: { orgId: orgIdNow } });
          const { [id]: _gone, ...rest } = savedAttendees.value;
          savedAttendees.value = rest;
        }
        // Send the people already listed whose attendance or role changed, and
        // only what changed.
        const changed = formAttendees.value.flatMap((a) => {
          const was = a.id ? savedAttendees.value[a.id] : undefined;
          if (!a.id || !was) return [];
          const now = savedOf(a);
          const patch = {
            ...(now.attendance !== was.attendance && { attendance: now.attendance }),
            ...(now.role_at_meeting !== was.role_at_meeting && { role_at_meeting: now.role_at_meeting || null }),
          };
          return Object.keys(patch).length ? [{ id: a.id, patch, now }] : [];
        });
        if (changed.length) {
          await $fetch(`/api/org/meetings/${meetingId}/attendees`, {
            method: "PATCH",
            body: { orgId: orgIdNow, attendees: changed.map(({ id, patch }) => ({ id, ...patch })) },
          });
          savedAttendees.value = { ...savedAttendees.value, ...Object.fromEntries(changed.map((c) => [c.id, c.now])) };
        }
        // Add new attendees through the server, which checks each person and
        // board term is this community's (Directus cannot check the meeting a
        // new attendee row names).
        const added = formAttendees.value.filter((x) => !x.id);
        if (added.length) {
          const sent = added.map(savedOf);
          const res = await $fetch<{ created: string[] }>(`/api/org/meetings/${meetingId}/attendees`, {
            method: "POST",
            body: {
              attendees: added.map((a) => ({
                hoa_member: a.hoa_member,
                board_term: a.board_term,
                role_at_meeting: a.role_at_meeting,
                is_board_member: a.is_board_member,
                attendance: a.attendance,
              })),
            },
          });
          // Known from here on, so a second try (or a removal) finds them.
          if (res?.created?.length === added.length) {
            added.forEach((a, i) => (a.id = res.created[i]));
            savedAttendees.value = { ...savedAttendees.value, ...Object.fromEntries(res.created.map((id, i) => [id, sent[i]!])) };
          }
        }
        if (decksChanged.value) {
          await $fetch(`/api/org/meetings/${meetingId}/presentations`, {
            method: "PUT",
            body: { orgId: orgIdNow, ids: formDecks.value.map((d) => d.id) },
          });
          // The Presentations tab lists each deck's meetings.
          void refreshNuxtData(`hoa-presentations-${orgIdNow}`);
        }
        // Files picked before the new meeting existed. One that fails stays picked.
        const failed: File[] = [];
        for (const f of pendingFiles.value) {
          try {
            const a = await uploadAttachment(meetingId, f);
            if (a) formAttachments.value = [...formAttachments.value, a];
          } catch (err: any) {
            failed.push(f);
            toast.error(`${f.name}: ${failureReason(err, "couldn't attach")}`);
          }
        }
        pendingFiles.value = failed;
      }

      // A published meeting is news to the audience it targets. The server
      // re-reads the row, so an unpublished save says nothing and a republish
      // stays quiet (`once`) rather than pinging the community twice.
      if (form.is_published) announce("hoa_meetings", meetingId, editingId.value ? "update" : "create");

      toast.success(editingId.value ? "Meeting updated" : "Meeting created");
      await refreshMeetings();
      if (pendingFiles.value.length) {
        editingId.value = meetingId;
        return;
      }
      showModal.value = false;
      resetForm();
    } catch (e: any) {
      console.error("Save meeting error:", e);
      toast.error(failureReason(e, "Failed to save meeting"));
      // The meeting was made and a later step failed: go on as an edit, so
      // pressing Save again never makes a second one.
      if (createdId) {
        editingId.value = createdId;
        await refreshMeetings();
      }
    }
  });
};

const rows = useSaving({ rows: true });
const handleDelete = async (id: string) => {
  if (!(await confirm({ title: "Delete this meeting?", body: "This cannot be undone.", confirmLabel: "Delete", destructive: true }))) return;
  await rows.run(id, async () => {
    try {
      await $fetch(`/api/org/meetings/${id}`, { method: "DELETE", query: { orgId: orgId.value } });
      toast.success("Meeting deleted");
      await refreshMeetings();
    } catch (e: any) {
      toast.error(failureReason(e, "Failed to delete meeting"));
    }
  });
};

// On a phone, Delete lives in the meeting's sheet (rows carry no buttons).
const deleteFromSheet = async () => {
  const id = editingId.value;
  if (!id) return;
  showModal.value = false;
  await handleDelete(id);
};

// The agenda is written on its own page (docs/plan-meeting-papers.md §3). The
// meeting's `agenda` field is the posted paper's plain-text mirror, so this sheet
// reads it (for the assistant's focus) and never writes it.
const agendaHref = computed(() => (editingId.value ? buildOrgPath(`${presentationsBase.meetings()}/${editingId.value}/agenda`) : null));
const minutesHref = computed(() => (editingId.value ? buildOrgPath(`${presentationsBase.meetings()}/${editingId.value}/minutes`) : null));
</script>

<template>
  <div class="min-h-screen t-bg">
    <PageContainer class="space-y-6">
        <AppPageHeader
          title="Meetings"
          description="Post notices, agendas, minutes & recordings for your community."
          :primary="
            activeTab === 'presentations'
              ? { label: 'New presentation', icon: 'lucide:plus', onSelect: () => presentationsList?.openNew() }
              : { label: 'New meeting', icon: 'lucide:plus', onSelect: handleAdd }
          "
          :more="
            activeTab === 'presentations'
              ? [{ label: 'Import PDF', icon: 'lucide:file-up', testid: 'presentations-import-pdf', onSelect: () => presentationsList?.openImport() }]
              : rooms.canRun.value
                ? [{ label: 'Plan with the assistant', icon: 'lucide:list-checks', testid: 'meetings-plan-with-assistant', onSelect: () => rooms.openPlan() }]
                : undefined
          "
        />

        <AppTabStrip :items="meetingsTabs.tabs.value" label="Meetings views" />

        <AppTabPanels :value="activeTab" :items="tabPanels">
        <PresentationsList v-if="activeTab === 'presentations'" ref="presentationsList" :org-id="orgId" />
        <div v-else class="space-y-6">

        <!--
          Records is where the dock now lands, so the first thing on it is the
          community's year rather than the next item on a list. The gaps in the
          strip are the point.
        -->
        <AppPhoneFold v-if="activeTab === 'upcoming'" label="The year in meetings">
          <AdminMeetingsGlance :meetings="(meetings as any[]) || []" :loading="!page" />
        </AppPhoneFold>

        <BoardroomMinutesStrip
          v-if="activeTab === 'past' && isAdminOfCurrentDomain"
          :minutes="boardroomMinutes.list.value.slice(0, 6)"
          :loading="boardroomMinutes.loading.value"
          :href-base="boardroomRecordsHref"
          hide-when-empty
        />

        <MeetingsLiveRooms v-if="activeTab === 'upcoming'" :rooms="rooms" />

        <MeetingsNextMeeting
          v-if="activeTab === 'upcoming' && next"
          :meeting="next"
          :remind="mayRemind"
          @edit="handleEdit(next)"
          @delete="handleDelete(next.id)"
          @remind="remindOpen = true"
        >
          <template #room><MeetingsRoomControl :rooms="rooms" :meeting="next" startable size="default" /></template>
        </MeetingsNextMeeting>

        <AppSegmentedControl
          v-if="activeTab === 'past' && missingCount"
          v-model="pastView"
          :items="pastViews"
          size="sm"
          label="Which past meetings"
          data-testid="meetings-past-view"
        />

        <!-- Phone: the rest as grouped rows; a row opens the edit sheet. -->
        <template v-if="phone">
          <section v-if="activeTab === 'upcoming' && upcoming.length" class="space-y-2" data-testid="meetings-upcoming-rows">
            <h2 class="type-micro t-text-secondary">Upcoming</h2>
            <AppGroupedList as="ul">
              <li v-for="m in upcoming" :key="m.id">
                <AppGroupedRow
                  button
                  :title="m.title || 'Meeting'"
                  :meta="rowMeta(m)"
                  :status="rowStatus(m).status"
                  :status-label="rowStatus(m).label"
                  data-testid="meeting-row"
                  @click="handleEdit(m)"
                />
              </li>
            </AppGroupedList>
          </section>
          <section v-if="activeTab === 'past' && past.length" class="space-y-2" data-testid="meetings-past-rows">
            <h2 class="type-micro t-text-secondary">Past &amp; other</h2>
            <AppGroupedList as="ul">
              <li v-for="m in pastShown" :key="m.id">
                <AppGroupedRow
                  button
                  :title="m.title || 'Meeting'"
                  :meta="rowMeta(m)"
                  :status="rowStatus(m).status"
                  :status-label="rowStatus(m).label"
                  data-testid="meeting-row"
                  @click="handleEdit(m)"
                />
              </li>
            </AppGroupedList>
          </section>
        </template>

        <!-- Upcoming -->
        <section v-if="activeTab === 'upcoming' && !phone && upcoming.length" class="space-y-3">
          <h2 class="type-micro t-text-secondary">Upcoming</h2>
          <div class="grid grid-cols-1 gap-3">
            <div v-for="m in upcoming" :key="m.id" class="stagger-item ios-card p-4">
              <div class="flex items-start justify-between gap-4">
                <div class="min-w-0">
                  <div class="flex items-center gap-2">
                    <Icon :name="'i-lucide-' + typeInfo(m.type).icon" class="size-4 t-accent-app" />
                    <h3 class="font-semibold t-text truncate">{{ m.title }}</h3>
                    <span
                      v-if="!m.is_published"
                      class="rounded-md px-2 py-0.5 text-[10px] font-medium t-bg-subtle t-text-muted uppercase tracking-wide"
                    >Draft</span>
                  </div>
                  <p class="text-sm t-text-muted mt-1">
                    <Icon name="i-lucide-calendar" class="size-3.5 inline -mt-0.5 mr-1" />
                    {{ formatDateTime(m.meeting_date) }}
                    <span v-if="m.location"> · {{ m.location }}</span>
                  </p>
                  <p v-if="m.attendees?.length || attachmentsOf(m).length" class="text-xs t-text-muted mt-1">
                    <span v-if="m.attendees?.length">{{ m.attendees.length }} attendee{{ m.attendees.length === 1 ? "" : "s" }}</span>
                    <span v-if="m.attendees?.length && attachmentsOf(m).length"> · </span>
                    <span v-if="attachmentsOf(m).length"><Icon name="i-lucide-paperclip" class="size-3.5 inline -mt-0.5 mr-0.5" />{{ attachmentsOf(m).length }} {{ attachmentsOf(m).length === 1 ? "file" : "files" }}</span>
                  </p>
                  <MeetingsRsvpCount v-if="m.is_published && m.status === 'scheduled'" :meeting-id="m.id" />
                  <ul v-if="meetingDecksOf(m).length" class="mt-2 flex flex-wrap gap-1.5" :aria-label="`Presentations for ${m.title}`">
                    <li v-for="d in meetingDecksOf(m)" :key="d.id" class="min-w-0 max-w-full">
                      <NuxtLink
                        :to="buildOrgPath(presentationsBase.editor(d.id))"
                        class="inline-flex max-w-full items-center gap-1 rounded-md border t-border px-2 py-0.5 text-xs t-text-secondary hover:t-text"
                      >
                        <Icon name="lucide:presentation" class="size-3.5 shrink-0" aria-hidden="true" />
                        <span class="truncate">{{ d.title }}</span>
                        <span v-if="d.status === 'draft'" class="shrink-0 t-text-muted">· Draft</span>
                      </NuxtLink>
                    </li>
                  </ul>
                </div>
                <div class="flex items-center gap-1 shrink-0">
                  <MeetingsRoomControl :rooms="rooms" :meeting="m" startable class="mr-1" />
                  <AppButton variant="ghost" size="icon" class="size-9" :aria-label="`Edit ${m.title}`" @click="handleEdit(m)">
                    <Icon name="i-lucide-pencil" class="size-4" aria-hidden="true" />
                  </AppButton>
                  <AppButton variant="ghost" size="icon" class="size-9" :aria-label="`Delete ${m.title}`" :disabled="rows.is(m.id)" @click="handleDelete(m.id)">
                    <Icon name="i-lucide-trash-2" class="size-4 text-destructive" aria-hidden="true" />
                  </AppButton>
                </div>
              </div>
            </div>
          </div>
        </section>

        <!-- Past / all others -->
        <section v-if="activeTab === 'past' && !phone && past.length" class="space-y-3">
          <h2 class="type-micro t-text-secondary">Past &amp; other</h2>
          <div class="grid grid-cols-1 gap-3">
            <div v-for="m in pastShown" :key="m.id" class="stagger-item ios-card p-4">
              <div class="flex items-start justify-between gap-4">
                <div class="min-w-0">
                  <div class="flex items-center gap-2">
                    <Icon :name="'i-lucide-' + typeInfo(m.type).icon" class="size-4 t-text-muted" />
                    <h3 class="font-semibold t-text truncate">{{ m.title }}</h3>
                    <span
                      v-if="missingTag(m)"
                      class="rounded-md px-2 py-0.5 text-[10px] font-medium bg-warning/15 t-text uppercase tracking-wide"
                      data-testid="meeting-missing-papers"
                    >{{ missingTag(m) }}</span>
                    <span
                      v-if="m.status === 'canceled'"
                      class="rounded-md px-2 py-0.5 text-[10px] font-medium bg-destructive/15 text-destructive uppercase tracking-wide"
                    >Canceled</span>
                    <span
                      v-if="!m.is_published"
                      class="rounded-md px-2 py-0.5 text-[10px] font-medium t-bg-subtle t-text-muted uppercase tracking-wide"
                    >Draft</span>
                  </div>
                  <p class="text-sm t-text-muted mt-1">
                    <Icon name="i-lucide-calendar" class="size-3.5 inline -mt-0.5 mr-1" />
                    {{ formatDateTime(m.meeting_date) }}
                  </p>
                  <div class="flex items-center gap-3 mt-1 text-xs t-text-muted">
                    <span v-if="hasPaper(m, 'minutes')"><Icon name="i-lucide-file-text" class="size-3.5 inline -mt-0.5 mr-0.5" />Minutes</span>
                    <span v-if="m.recording_url"><Icon name="i-lucide-video" class="size-3.5 inline -mt-0.5 mr-0.5" />Recording</span>
                    <span v-if="attachmentsOf(m).length"><Icon name="i-lucide-paperclip" class="size-3.5 inline -mt-0.5 mr-0.5" />{{ attachmentsOf(m).length }} {{ attachmentsOf(m).length === 1 ? "file" : "files" }}</span>
                    <span v-if="m.attendees?.length">{{ m.attendees.length }} attended</span>
                  </div>
                  <ul v-if="meetingDecksOf(m).length" class="mt-2 flex flex-wrap gap-1.5" :aria-label="`Presentations for ${m.title}`">
                    <li v-for="d in meetingDecksOf(m)" :key="d.id" class="min-w-0 max-w-full">
                      <NuxtLink
                        :to="buildOrgPath(presentationsBase.editor(d.id))"
                        class="inline-flex max-w-full items-center gap-1 rounded-md border t-border px-2 py-0.5 text-xs t-text-secondary hover:t-text"
                      >
                        <Icon name="lucide:presentation" class="size-3.5 shrink-0" aria-hidden="true" />
                        <span class="truncate">{{ d.title }}</span>
                        <span v-if="d.status === 'draft'" class="shrink-0 t-text-muted">· Draft</span>
                      </NuxtLink>
                    </li>
                  </ul>
                </div>
                <div class="flex items-center gap-1 shrink-0">
                  <AppButton variant="ghost" size="icon" class="size-9" :aria-label="`Edit ${m.title}`" @click="handleEdit(m)">
                    <Icon name="i-lucide-pencil" class="size-4" aria-hidden="true" />
                  </AppButton>
                  <AppButton variant="ghost" size="icon" class="size-9" :aria-label="`Delete ${m.title}`" :disabled="rows.is(m.id)" @click="handleDelete(m.id)">
                    <Icon name="i-lucide-trash-2" class="size-4 text-destructive" aria-hidden="true" />
                  </AppButton>
                </div>
              </div>
            </div>
          </div>
        </section>

        <!-- Sibling of both sections, not a child of "Past & other" — otherwise
             a board with only upcoming meetings saw that heading with nothing
             under it. Waits for the first answer: no data yet is not "none". -->
        <WidgetRowSkeleton v-if="!page" :rows="3" :avatar="false" />
        <p v-else-if="activeTab === 'past' && !past.length && (next || upcoming.length)" class="type-meta" data-testid="meetings-past-empty">
          No past meetings yet. Their minutes and recordings collect here.
        </p>
        <p v-else-if="activeTab === 'upcoming' && !next && !upcoming.length && past.length" class="type-meta" data-testid="meetings-upcoming-empty">
          Nothing scheduled. Past meetings and their minutes are under Past and minutes.
        </p>
        <div v-else-if="!next && !upcoming.length && !past.length" class="ios-card">
          <AppEmptyState
            icon="lucide:calendar-off"
            title="Keep your meeting records here"
            description="Post a notice with its agenda, then come back after to add minutes, a recording and who attended."
            :steps="[
              'Post a notice with its agenda',
              'Add the minutes and a recording after the meeting',
              'Record who attended',
            ]"
            footnote="Residents see what you publish."
            size="sm"
          >
            <template #actions>
              <AppButton @click="handleAdd">
                <Icon name="i-lucide-plus" class="size-4 mr-1.5" />
                New Meeting
              </AppButton>
            </template>
          </AppEmptyState>
        </div>
        </div>
        </AppTabPanels>
      </PageContainer>

    <!-- The live room, over the page (`?live=` / `?plan=1`). -->
    <MeetingsRoomSheet :rooms="rooms" />

    <!-- Create / edit dialog -->
    <AppBottomSheet
      v-model:open="showModal"
      :title="editingId ? 'Edit meeting' : 'New meeting'"
      description="Notice, agenda, minutes, recording and attendees."
      size="lg"
    >
      <form id="meeting-form" :ref="saving.root" class="space-y-4 py-2" @submit.prevent="handleSubmit">
        <div>
          <label class="text-sm font-medium t-text">Title</label>
          <input
            v-model="form.title"
            type="text"
            placeholder="e.g. March Board Meeting"
            class="glass-field mt-1 w-full rounded-lg px-3 py-2 text-sm t-text"
          />
        </div>

        <div class="grid grid-cols-2 gap-4">
          <div>
            <label class="text-sm font-medium t-text">Type</label>
            <select v-model="form.type" class="mt-1 w-full rounded-lg px-3 py-2 text-sm t-text">
              <option v-for="o in TYPE_OPTIONS" :key="o.value" :value="o.value">{{ o.label }}</option>
            </select>
          </div>
          <div>
            <label class="text-sm font-medium t-text">Status</label>
            <select v-model="form.status" class="mt-1 w-full rounded-lg px-3 py-2 text-sm t-text">
              <option v-for="o in STATUS_OPTIONS" :key="o.value" :value="o.value">{{ o.label }}</option>
            </select>
          </div>
        </div>

        <div class="grid grid-cols-2 gap-4">
          <div>
            <label class="text-sm font-medium t-text">Date</label>
            <DateInput v-model="form.meeting_date_date" class="mt-1 w-full" />
          </div>
          <div>
            <label class="text-sm font-medium t-text">Time</label>
            <input v-model="form.meeting_date_time" type="time" class="glass-field mt-1 w-full rounded-lg px-3 py-2 text-sm t-text" />
          </div>
        </div>

        <div class="grid grid-cols-2 gap-4">
          <div>
            <label class="text-sm font-medium t-text">Location</label>
            <input v-model="form.location" type="text" placeholder="Clubhouse / Zoom" class="glass-field mt-1 w-full rounded-lg px-3 py-2 text-sm t-text" />
          </div>
          <div>
            <label class="text-sm font-medium t-text">Virtual URL</label>
            <input v-model="form.virtual_url" type="url" placeholder="https://" class="glass-field mt-1 w-full rounded-lg px-3 py-2 text-sm t-text" />
          </div>
        </div>

        <div data-testid="meeting-agenda-link">
          <p class="text-sm font-medium t-text">Agenda</p>
          <p v-if="!agendaHref" class="mt-1 type-meta">Save the meeting, then write its agenda.</p>
          <template v-else>
            <p v-if="form.agenda" class="mt-1 text-sm t-text whitespace-pre-line line-clamp-3">{{ form.agenda }}</p>
            <AppButton as-child type="button" variant="outline" size="sm" class="mt-2">
              <NuxtLink :to="agendaHref" data-testid="meeting-write-agenda">
                <Icon name="lucide:list-checks" class="size-4 mr-1.5" aria-hidden="true" />{{ form.agenda ? "Edit the agenda" : "Write the agenda" }}
              </NuxtLink>
            </AppButton>
            <MeetingsPaperMissing paper="agenda" :state="paperState('agenda')" :saving="saving.is('paper-agenda')" @set="setPaperUnavailable('agenda', $event)" />
          </template>
        </div>

        <!-- Minutes are written on their own page, at a computer (2.8); a phone reads them there. The meeting's
             `minutes` field is the posted minutes' plain-text mirror, shown here and never written by this sheet. -->
        <div data-testid="meeting-minutes-link">
          <p class="text-sm font-medium t-text">Minutes</p>
          <p v-if="!minutesHref" class="mt-1 type-meta">Save the meeting, then write its minutes.</p>
          <template v-else>
            <p v-if="form.minutes" class="mt-1 text-sm t-text whitespace-pre-line line-clamp-3">{{ form.minutes }}</p>
            <!-- allow-bare-empty: one field of a meeting's sheet, not a page's collection -->
            <p v-else class="mt-1 type-meta">No minutes posted yet.</p>
            <AppButton as-child type="button" variant="outline" size="sm" class="mt-2">
              <NuxtLink :to="minutesHref" data-testid="meeting-write-minutes">
                <Icon name="lucide:file-pen-line" class="size-4 mr-1.5" aria-hidden="true" />{{ phone ? "Read the minutes" : form.minutes ? "Edit the minutes" : "Write the minutes" }}
              </NuxtLink>
            </AppButton>
            <MeetingsPaperMissing paper="minutes" :state="paperState('minutes')" :saving="saving.is('paper-minutes')" @set="setPaperUnavailable('minutes', $event)" />
          </template>
        </div>

        <!-- Beside the minutes, never merged with them (spec-community-simple §7 point 7). -->
        <MeetingsDecisionRecords
          v-if="editingId && isAdminOfCurrentDomain"
          :records="recordsOf(editingId)"
          :href-base="boardroomRecordsHref"
        />
        <MeetingsMotions v-if="editingId" :meeting-id="editingId" />

        <div class="grid grid-cols-2 gap-4">
          <div>
            <label class="text-sm font-medium t-text">Recording URL</label>
            <input v-model="form.recording_url" type="url" placeholder="https://" class="glass-field mt-1 w-full rounded-lg px-3 py-2 text-sm t-text" />
          </div>
          <div>
            <label class="text-sm font-medium t-text">Audience</label>
            <select
              v-model="form.target_audience"
              class="mt-1 w-full rounded-lg px-3 py-2 text-sm t-text"
              aria-label="Audience"
              aria-describedby="meeting-audience-help"
              data-testid="meeting-audience"
              @change="audienceTouched = true"
            >
              <option v-for="o in AUDIENCE_OPTIONS" :key="o.value" :value="o.value">{{ o.label }}</option>
            </select>
            <p id="meeting-audience-help" class="mt-1 text-xs t-text-muted">Who can see this meeting once it is published, with its agenda, minutes, recording and files. The board always can.</p>
          </div>
        </div>

        <!-- Attendees -->
        <div class="rounded-lg border t-border p-3">
          <p class="text-sm font-medium t-text mb-2">Attendees</p>
          <p class="text-xs t-text-muted mb-2">
            Board roles are captured as of the meeting date and frozen for the record.
          </p>
          <div class="flex gap-2">
            <select v-model="attendeePick" class="flex-1 rounded-lg px-3 py-2 text-sm t-text">
              <option value="">Add a person…</option>
              <option v-for="mem in members || []" :key="mem.id" :value="mem.id">
                {{ mem.first_name }} {{ mem.last_name }}
              </option>
            </select>
            <AppButton type="button" variant="outline" size="sm" @click="addAttendee">Add</AppButton>
          </div>
          <ul v-if="formAttendees.length" class="mt-3 space-y-2">
            <li v-for="(a, idx) in formAttendees" :key="a.hoa_member" class="flex items-center justify-between gap-2 text-sm">
              <span class="t-text">{{ memberName(a.hoa_member) }}</span>
              <span class="flex items-center gap-2">
                <span v-if="a.is_board_member" class="rounded-md px-2 py-0.5 text-[10px] font-medium t-bg-accent/20 t-text-accent">
                  {{ a.role_at_meeting || "Board" }}
                </span>
                <select v-model="a.attendance" class="rounded px-1.5 py-1 text-xs t-text">
                  <option value="present">Present</option>
                  <option value="absent">Absent</option>
                  <option value="excused">Excused</option>
                  <option value="proxy">Proxy</option>
                </select>
                <ActionButton size="xs" variant="destructive" :title="`Remove ${memberName(a.hoa_member)}`" @click="removeAttendeeRow(idx)">
                  <template #icon><Icon name="i-lucide-x" class="size-4" aria-hidden="true" /></template>
                </ActionButton>
              </span>
            </li>
          </ul>
        </div>

        <!-- Presentations (docs/spec-meeting-presentations.md) -->
        <div class="rounded-lg border t-border p-3" data-testid="meeting-presentations">
          <p id="meeting-decks-label" class="text-sm font-medium t-text mb-1">Presentations</p>
          <p class="text-xs t-text-muted mb-2">
            Members see a published presentation here once the meeting starts, or before if the presentation allows it.
          </p>
          <div class="flex gap-2">
            <select
              v-model="deckPick"
              class="min-w-0 flex-1 rounded-lg px-3 py-2 text-sm t-text"
              aria-labelledby="meeting-decks-label"
              :disabled="decksLoading || decksFull || !deckChoices.length"
              data-testid="meeting-deck-pick"
            >
              <option value="">
                {{ decksLoading ? "Loading presentations…" : decksFull ? `At most ${MAX_DECKS_PER_MEETING} presentations` : deckChoices.length ? "Add a presentation…" : allDecks?.length ? "Every presentation is on this meeting" : "No presentations yet" }}
              </option>
              <option v-for="d in deckChoices" :key="d.id" :value="d.id">{{ d.title }}{{ d.status === "draft" ? " (draft)" : "" }}</option>
            </select>
            <AppButton type="button" variant="outline" size="sm" :disabled="!deckPick" data-testid="meeting-deck-add" @click="addDeck">Add</AppButton>
          </div>
          <div v-if="formDecks.length" class="mt-3">
            <p v-if="formDecks.length > 1" class="mb-1 text-xs t-text-muted">Drag to reorder, or use the arrows. Save to keep the order.</p>
            <AppSortable v-model="formDecks" item-key="id" label="presentation" :item-name="(d: DeckPick) => d.title" handle=".deck-grip" orientation="vertical" class="space-y-1" data-testid="meeting-deck-list">
              <template #item="{ element, index, count, moveTo }">
                <div class="flex items-center gap-2 rounded-lg border px-2 py-1 text-sm t-text" :data-deck-id="element.id">
                  <span class="deck-grip cursor-grab t-text-muted" aria-hidden="true"><Icon name="lucide:grip-vertical" class="h-4 w-4" /></span>
                  <span class="min-w-0 flex-1 truncate">
                    {{ element.title }}<span v-if="element.status === 'draft'" class="t-text-muted"> · Draft</span>
                  </span>
                  <AppButton type="button" size="icon" variant="ghost" class="h-7 w-7" :disabled="index === 0" :aria-label="`Move ${element.title} up`" @click="moveTo(index - 1)">
                    <Icon name="lucide:chevron-up" class="h-4 w-4" aria-hidden="true" />
                  </AppButton>
                  <AppButton type="button" size="icon" variant="ghost" class="h-7 w-7" :disabled="index === count - 1" :aria-label="`Move ${element.title} down`" @click="moveTo(index + 1)">
                    <Icon name="lucide:chevron-down" class="h-4 w-4" aria-hidden="true" />
                  </AppButton>
                  <AppButton type="button" size="icon" variant="ghost" class="h-7 w-7" :aria-label="`Remove ${element.title} from this meeting`" @click="removeDeck(element.id)">
                    <Icon name="lucide:x" class="h-4 w-4" aria-hidden="true" />
                  </AppButton>
                </div>
              </template>
            </AppSortable>
          </div>
        </div>

        <!-- Attachments: the meeting's own files, private to its audience -->
        <div class="rounded-lg border t-border p-3" data-testid="meeting-attachments">
          <p id="meeting-attachments-label" class="text-sm font-medium t-text mb-1">Attachments</p>
          <p class="text-xs t-text-muted mb-2">
            PDFs and images for this meeting. Only the people this meeting reaches can open them. Label the agenda and the minutes so the meeting counts as having them.
          </p>
          <input
            ref="attachmentInput"
            type="file"
            multiple
            :accept="ATTACHMENT_ACCEPT"
            class="sr-only"
            tabindex="-1"
            aria-labelledby="meeting-attachments-label"
            data-testid="meeting-attachment-input"
            @change="onAttachmentsPicked"
          />
          <AppButton
            type="button"
            variant="outline"
            size="sm"
            :saving="saving.is('attach')"
            saving-label="Uploading…"
            :disabled="attachmentsFull"
            data-testid="meeting-attachment-add"
            @click="attachmentInput?.click()"
          >
            <Icon name="lucide:paperclip" class="mr-1.5 h-4 w-4" aria-hidden="true" />
            {{ preparingAttachment ? PREPARING_PHOTO : attachmentsFull ? `At most ${MAX_MEETING_ATTACHMENTS} files` : "Attach files" }}
          </AppButton>
          <ul v-if="formAttachments.length || pendingFiles.length" class="mt-3 space-y-1" data-testid="meeting-attachment-list">
            <li v-for="a in formAttachments" :key="a.id" class="flex items-center gap-2 rounded-lg border px-2 py-1 text-sm t-text" :data-file-id="a.id">
              <img v-if="a.isImage" :src="`${a.url}?key=thumb-sm`" alt="" class="h-8 w-8 shrink-0 rounded object-cover" />
              <Icon v-else name="lucide:file-text" class="h-5 w-5 shrink-0 t-text-muted" aria-hidden="true" />
              <a :href="a.url" target="_blank" rel="noopener" class="min-w-0 flex-1 truncate hover:underline">{{ a.filename || "File" }}</a>
              <select
                :value="saving.choice(`kind-${a.id}`, a.kind)"
                class="shrink-0 rounded px-1.5 py-1 text-xs t-text"
                :aria-label="`What ${a.filename || 'this file'} is`"
                :disabled="saving.is(`kind-${a.id}`)"
                data-testid="meeting-attachment-kind"
                @change="setAttachmentKind(a, ($event.target as HTMLSelectElement).value as MeetingFileKind)"
              >
                <option v-for="k in MEETING_FILE_KINDS" :key="k" :value="k">{{ MEETING_FILE_KIND_LABELS[k] }}</option>
              </select>
              <span v-if="a.filesize" class="shrink-0 text-xs t-text-muted">{{ formatBytes(a.filesize) }}</span>
              <AppButton
                type="button"
                size="icon"
                variant="ghost"
                class="h-7 w-7"
                :aria-label="`Remove ${a.filename || 'file'} from this meeting`"
                @click="removeAttachment(a)"
              >
                <Icon name="lucide:x" class="h-4 w-4" aria-hidden="true" />
              </AppButton>
            </li>
            <li v-for="(f, idx) in pendingFiles" :key="`pending-${idx}-${f.name}`" class="flex items-center gap-2 rounded-lg border border-dashed px-2 py-1 text-sm t-text">
              <Icon name="lucide:upload" class="h-5 w-5 shrink-0 t-text-muted" aria-hidden="true" />
              <span class="min-w-0 flex-1 truncate">{{ f.name }}</span>
              <span class="shrink-0 text-xs t-text-muted">{{ editingId ? "Attaches on Save" : "Attaches on Create" }}</span>
              <AppButton type="button" size="icon" variant="ghost" class="h-7 w-7" :aria-label="`Don't attach ${f.name}`" @click="removePending(idx)">
                <Icon name="lucide:x" class="h-4 w-4" aria-hidden="true" />
              </AppButton>
            </li>
          </ul>
        </div>

        <label class="flex items-center gap-2 text-sm t-text">
          <input v-model="form.is_published" type="checkbox" class="rounded" />
          Published (visible to members)
        </label>
      </form>
      <template #footer>
        <AppButton
          v-if="phone && editingId"
          type="button"
          variant="ghost"
          class="mr-auto text-destructive"
          data-testid="meeting-delete-phone"
          @click="deleteFromSheet"
        >
          Delete
        </AppButton>
        <AppButton type="button" variant="outline" @click="showModal = false">Cancel</AppButton>
        <AppButton type="submit" form="meeting-form" :saving="saving.is()">
          {{ editingId ? "Save changes" : "Create meeting" }}
        </AppButton>
      </template>
    </AppBottomSheet>

    <MeetingsReminderSheet
      v-model:open="remindOpen"
      :org-id="orgId"
      :meeting="next"
    />
  </div>
</template>
