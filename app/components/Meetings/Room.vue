<script setup lang="ts">
/**
 * The live room, inside a meeting (docs/plan-community-simple.md §2.1, package 2.5). What was the Board Room page:
 * its header, plan, steps and decision records, now opened over the Meetings page.
 *
 * Two ways in:
 *   - **A meeting's room** (`sessionId` of a room tied to a `hoa_meetings` row by `entityType: "meeting"`). Anyone
 *     at the table follows its slides. With a plan on the table the slides are the plan's takeaways; without one
 *     they are the meeting's own agenda paper (spec §7 point 5), so a meeting without the assistant still has
 *     something on the table. "Draft with the assistant" plans that meeting.
 *   - **Plan with the assistant** (no `sessionId`, no `meeting`): the whole association or one of seven subjects,
 *     as the Board Room's agenda was. Convening from here opens a room that belongs to no meeting.
 *
 * Only Draft needs the Director. When it is off, Draft says why (1.2's wording); the room, its slides and the
 * agenda paper do not need it.
 *
 * ── Carried over from the Board Room ────────────────────────────────────────
 * 1. **Reopening is free.** Without `refresh`, the plan endpoint serves the briefing it saved for this exact
 *    scope for six hours and charges nothing, while re-reading its steps live. `redraft()` is the only path that
 *    bills, and joining a room reopens its plan only when the room already HAS one (so it is cached).
 * 2. **`drafting` is not `layer.planning`.** The re-sync after a decision goes through the same composable.
 * 3. **Multiplayer is a poll** (see `useBoardroomSession`).
 * 4. **A phone leads with the room, then the record**: the plan, the decision records, and drafting last.
 */
// allow-ai-mark: the Draft and Redraft buttons are in Boardroom/Agenda.vue, which wears the mark; what this page calls after a decision is the saved copy, which costs nothing.
import { toast } from "vue-sonner";
import type { DirectorPlanStep } from "#core/app/composables/useDirectorLayer";
import type { BoardroomSession } from "#core/app/composables/useBoardroomSession";
import { failureReason } from "#core/shared/failure-reason";
import { MEETING_ENTITY, agendaBlocksOf, meetingIdOfRoom, recordsForMeeting, roomSlides } from "#core/shared/meetings/room";

const props = defineProps<{
  /** The meeting this room is for; null for Plan with the assistant (or read from the room once joined). */
  meeting?: { id: string | number; title?: string | null } | null;
  /** A room to join (the URL's `?live=`). */
  sessionId?: string | null;
}>();
const emit = defineEmits<{
  /** A room was convened from here: the page puts it in the URL. */
  (e: "started", id: string | number): void;
  /** Left or ended: the page closes the room and refreshes its Live badges. */
  (e: "closed"): void;
}>();

const selectedOrgId = useState<string | null>("selectedOrgId", () => null);
const orgId = computed(() => selectedOrgId.value || "");

const { buildOrgPath } = useOrgNavigation();
const { user } = useDirectusAuth();
const layer = useDirectorLayer();
// Convening needs only an admin or a seat; the assistant is for Draft alone.
const { isAdminOfCurrentDomain, isBoardMemberOfCurrentDomain, canWorkArea } = useCurrentDomainAccess();
const canConvene = computed(() => !!(isAdminOfCurrentDomain.value || isBoardMemberOfCurrentDomain.value));
const draftOff = computed(() =>
  layer.enabled.value
    ? undefined
    : {
        reason: "Drafting with the assistant is off for you.",
        // Only an admin can open Setup.
        href: isAdminOfCurrentDomain.value ? buildOrgPath("/admin/settings/features") : null,
      }
);
const room = useBoardroomSession(orgId);
const minutes = useBoardroomMinutes(orgId);

const SUBJECT_LABEL: Record<string, string> = {
  requests: "Requests",
  money: "Money",
  projects: "Projects",
  community: "Community",
  vendors: "Vendors",
  meetings: "Meetings",
  operations: "Operations",
};

// The whole-layout branch waits for mount, so the server's desk HTML hydrates.
const phoneLayout = usePhoneLayout();

type Part = "agenda" | "plan" | "minutes";
const DESK_ORDER: Part[] = ["agenda", "plan", "minutes"];
const PHONE_ORDER: Part[] = ["plan", "minutes", "agenda"];
const parts = computed(() => (phoneLayout.value ? PHONE_ORDER : DESK_ORDER));

/** On a phone the plan sits above the agenda, so a draft brings it into view. */
async function showPlan() {
  if (!phoneLayout.value) return;
  await nextTick();
  document.querySelector("[data-boardroom-part=plan]")?.scrollIntoView({ block: "start" });
}

/** The meeting this room is about: the prop, else the room's own tie. */
const meetingId = computed<string | null>(() =>
  props.meeting?.id != null ? String(props.meeting.id) : meetingIdOfRoom(room.session.value as BoardroomSession | null)
);
const meetingTitle = computed(() => props.meeting?.title || (meetingId.value ? room.session.value?.title : null) || null);

const subject = ref("");
const topic = ref("");
const drafting = ref(false);
const recorded = ref<string | number | null>(null);

const plan = layer.plan;
const steps = computed<DirectorPlanStep[]>(() => plan.value?.steps || []);
const minutesHref = computed(() => buildOrgPath("/admin/meetings/minutes"));
// The decision-record page is an admin's; a seat is told it was recorded.
const recordsHrefBase = computed(() => (isAdminOfCurrentDomain.value ? minutesHref.value : undefined));
/** The meeting's own papers (the association's agenda and minutes), for whoever works meetings. */
const paperHref = (kind: "agenda" | "minutes") =>
  meetingId.value && canWorkArea("meetings")
    ? buildOrgPath(`${isAdminOfCurrentDomain.value ? "/admin" : "/manage"}/meetings/${meetingId.value}/${kind}`)
    : null;
const records = computed(() => (meetingId.value ? recordsForMeeting(minutes.list.value, meetingId.value) : minutes.list.value));

/** What this session would be called, in a list of meetings. */
const sessionTitle = computed(
  () => meetingTitle.value || topic.value.trim() || SUBJECT_LABEL[subject.value] || "The whole association"
);

/** The scope a plan is drawn for: this meeting, or the subject picked. */
const planScope = () =>
  meetingId.value
    ? { entityType: MEETING_ENTITY, entityId: meetingId.value, topic: topic.value.trim() || null }
    : { subject: subject.value || null, topic: topic.value.trim() || null };

/** Only the host may close the room; everyone else leaves it. */
const isHost = computed(() => {
  const s = room.session.value;
  return !!s && !!user.value?.id && String(s.hostId) === String(user.value.id);
});

// ── The meeting's agenda, as slides when no plan is on the table (spec §7 point 5) ──
const agenda = ref<string[]>([]);
/** Each agenda slide's board motion (its approval id), or null: presenting one puts the motion on screen. */
const agendaMotions = ref<Array<string | null>>([]);
const approvals = useBoardApprovals();
/** The agenda has been asked for and answered, so "no agenda" is the truth, not a read still on its way. */
const agendaLoaded = ref(false);
let agendaRead = 0;
watch(
  [meetingId, orgId],
  async ([id, org]) => {
    const token = ++agendaRead;
    agenda.value = [];
    agendaMotions.value = [];
    agendaLoaded.value = false;
    if (!id || !org) return;
    try {
      // The meeting's motions ride along, so one added after the agenda was posted can still be put on screen.
      const [res, motions] = await Promise.all([
        $fetch<any>(`/api/org/meetings/${id}/papers/agenda`, { query: { orgId: org } }),
        approvals.motionsFor(id).catch(() => null),
      ]);
      if (token === agendaRead) {
        const slides = roomSlides(agendaBlocksOf(res), motions?.motions ?? []);
        agenda.value = slides.points;
        agendaMotions.value = slides.approvals;
      }
    } catch {
      // No agenda the viewer may read: the room still runs.
    } finally {
      if (token === agendaRead) agendaLoaded.value = true;
    }
  },
  { immediate: true }
);

async function draft(refresh = false) {
  if (drafting.value) return;
  drafting.value = true;
  recorded.value = null;
  void showPlan();
  try {
    const res = await layer.planThis({ ...planScope(), refresh });
    // A plan drawn while the room is open goes ON the table, so the people
    // watching get the same one rather than a briefing only the host can see.
    if (res?.planId && room.session.value) {
      await room.attachPlan(res.planId, sessionTitle.value);
    }
  } finally {
    drafting.value = false;
  }
}

/** Re-read the plan after a decision. Cached and free. */
async function syncPlan() {
  await layer.planThis(planScope());
}

// Held until the plan is reread: the step still reads as pending before that.
const deciding = useSaving({ rows: true });

/** A refused decision says so and answers false; the step stays, ready to try again. */
const act = (work: () => Promise<unknown>, id: string, report = true) =>
  deciding.run(id, async () => {
    try {
      await work();
    } catch (e: any) {
      toast.error(failureReason(e, "That didn't go through. Try again."));
      return false;
    }
    await syncPlan();
    // Tell the room. The server reads the step back before it writes the line.
    if (report && room.session.value) await room.reportDecision(id);
    return true;
  });

const decide = (id: string, decision: "approve" | "reject") => act(() => layer.actions[decision](id), id);
const undo = (id: string) => act(() => layer.actions.undo(id), id);
const editStep = (id: string, payload: Record<string, any>) => act(() => layer.actions.edit(id, payload), id, false);

async function convene() {
  const s = await room.convene({
    title: sessionTitle.value,
    subject: meetingId.value ? "meetings" : subject.value || null,
    topic: topic.value.trim() || null,
    planId: plan.value?.planId || null,
    ...(meetingId.value ? { entityType: MEETING_ENTITY, entityId: meetingId.value } : {}),
  });
  if (s) emit("started", s.id);
}

/**
 * Take a seat at a room. Its briefing is reopened only when it already has a plan on the table, which is the
 * cached copy: joining never drafts, so it never bills.
 */
async function joinRoom(id: string) {
  if (String(room.session.value?.id ?? "") === id) return;
  const s = await room.join(id);
  if (!s) return;
  if (!meetingIdOfRoom(s)) {
    subject.value = s.subject || "";
    topic.value = s.topic || "";
  }
  if (s.planId && layer.enabled.value) await syncPlan();
}

// The host may draw a plan after you sat down: reopen it (cached) when one lands on the table.
watch(
  () => room.session.value?.planId,
  (planId, before) => {
    if (planId && planId !== before && !plan.value?.planId && layer.enabled.value && !drafting.value) void syncPlan();
  }
);

async function endMeeting() {
  if (await room.end()) emit("closed");
}

async function leaveMeeting() {
  if (await room.leave()) emit("closed");
}

async function recordMinutes() {
  const p = plan.value;
  if (!p?.planId) return;
  const id = await minutes.record({
    planId: p.planId,
    sessionId: room.session.value?.id ?? null,
    title: sessionTitle.value,
    subject: meetingId.value ? "meetings" : subject.value || null,
    topic: topic.value.trim() || null,
    ...(meetingId.value ? { entityType: MEETING_ENTITY, entityId: meetingId.value } : {}),
    intro: p.intro,
    points: p.points,
    money: p.money,
  });
  recorded.value = id;
}

// Somebody else decided something: the poll brought the steps back.
watch(room.remoteSteps, (next) => {
  if (next && plan.value) plan.value = { ...plan.value, steps: next };
});

watch(
  [orgId, () => props.sessionId],
  ([id, sessionId]) => {
    if (id && sessionId) void joinRoom(String(sessionId));
  },
  { immediate: true }
);
// The decision records need the assistant (their routes do); the room does not.
watch(
  [orgId, () => layer.enabled.value],
  ([id, enabled]) => {
    if (id && enabled) void minutes.refresh();
  },
  { immediate: true }
);

const headerDescription = computed(() =>
  meetingId.value
    ? "Everyone at the table follows the same slides. Draft with the assistant to put a plan on the table, or run the meeting from its agenda."
    : undefined
);
// A plan on the table leads; without one, a meeting's agenda is the slides.
const slides = computed(() => (plan.value?.points?.length ? plan.value.points : agenda.value));
const slidesHeading = computed(() => (plan.value?.points?.length ? "The short version" : "On the agenda"));
/** The board motion on everyone's screen: the agenda slide being presented is a motion's (spec-decision-track, "In the meeting"). */
const motionOnScreen = computed<string | null>(() => {
  if (!meetingId.value || plan.value?.points?.length || !room.isLive.value) return null;
  const at = room.session.value?.currentSlide;
  return typeof at === "number" ? (agendaMotions.value[at] ?? null) : null;
});
</script>

<template>
  <div class="space-y-5" data-testid="meeting-room">
    <BoardroomHeader
      :live="room.isLive.value"
      :is-host="isHost"
      :attendees="room.attendees.value"
      :last-activity="room.lastActivity.value"
      :busy="room.busy.value"
      :title="room.session.value ? room.session.value.title : meetingTitle || 'Plan with the assistant'"
      :description="headerDescription"
      :can-convene="canConvene && !sessionId"
      :convene-label="meetingId ? 'Start meeting' : undefined"
      @convene="convene"
      @leave="leaveMeeting"
      @end="endMeeting"
    />

    <p v-if="room.error.value" class="text-xs text-red-600 dark:text-red-400">
      {{ room.error.value }}
    </p>

    <!-- The association's minutes are the meeting's paper; the assistant's decision record is separate (spec §7 point 7). -->
    <p v-if="paperHref('minutes')" class="flex flex-wrap gap-x-4 gap-y-1 text-sm" data-testid="meeting-room-papers">
      <NuxtLink :to="paperHref('agenda')!" class="app-hit t-accent-app underline">Agenda</NuxtLink>
      <NuxtLink :to="paperHref('minutes')!" class="app-hit t-accent-app underline" data-testid="meeting-room-write-minutes">Write the minutes</NuxtLink>
    </p>

    <!-- A meeting's agenda on the table when no plan is (spec §7 point 5). -->
    <BoardroomSlides
      v-if="meetingId && !plan?.points?.length && slides.length"
      :points="slides"
      :heading="slidesHeading"
      :current="room.session.value?.currentSlide"
      :interactive="room.isLive.value"
      :marks="agendaMotions.map((a) => (a ? 'Motion' : null))"
      data-testid="meeting-room-agenda-slides"
      @select="room.present($event)"
    />
    <MeetingsRoomMotion v-if="motionOnScreen" :key="motionOnScreen" :approval-id="motionOnScreen" />
    <p v-else-if="meetingId && !plan && agendaLoaded && !agenda.length" class="text-sm t-text-muted" data-testid="meeting-room-no-agenda">
      This meeting has no agenda yet. Write one from the meeting, or draft a plan with the assistant.
    </p>

    <template v-for="part in parts" :key="part">
      <template v-if="part === 'agenda'">
        <BoardroomAgenda
          v-model:subject="subject"
          v-model:topic="topic"
          :busy="drafting"
          :has-plan="!!plan"
          :cached="plan?.cached"
          :draft-off="draftOff"
          :scope-label="meetingId ? meetingTitle || 'This meeting' : undefined"
          @draft="draft(false)"
          @redraft="draft(true)"
        />

        <p v-if="layer.planError.value" class="text-xs text-red-600 dark:text-red-400">
          {{ layer.planError.value }}
        </p>
      </template>

      <div
        v-else-if="part === 'plan' && layer.enabled.value && (drafting || plan || (!phoneLayout && !meetingId))"
        class="space-y-5 scroll-mt-4"
        data-boardroom-part="plan"
      >
        <div v-if="drafting && !plan" class="flex items-center gap-2 text-sm t-text-muted py-8 justify-center">
          <span class="spinner-ios" />
          Reading what this association is actually carrying…
        </div>

        <template v-else-if="plan">
          <BoardroomSlides
            :points="plan.points"
            :current="room.session.value?.currentSlide"
            :interactive="room.isLive.value"
            @select="room.present($event)"
          />

          <BoardroomBriefing
            :intro="plan.intro"
            :money="plan.money"
            :cached="plan.cached"
            :saved-at="plan.savedAt"
          />

          <BoardroomSteps
            v-if="steps.length"
            :steps="steps"
            :is-busy="deciding.is"
            :skipped="(plan as any).skipped"
            @approve="decide($event, 'approve')"
            @reject="decide($event, 'reject')"
            @undo="undo"
            @edit="editStep"
          />

          <p v-else class="text-sm t-text-muted">
            No steps were drafted for this — nothing here needs an action right now.
          </p>

          <!-- Recording is the meeting's full stop: the server reads the steps back
               itself, so the record's tally cannot come from this screen. -->
          <div class="flex items-center gap-3 flex-wrap">
            <AppButton
              type="button"
              variant="outline"
              :saving="minutes.saving.value"
              :disabled="!plan.planId"
              data-testid="meeting-room-record"
              @click="recordMinutes"
            >
              <Icon name="i-lucide-gavel" class="w-4 h-4" />
              Record the decisions
            </AppButton>
            <NuxtLink
              v-if="recorded && recordsHrefBase"
              :to="`${recordsHrefBase}/${recorded}`"
              class="text-xs t-text-accent underline underline-offset-2"
            >
              Recorded — open the decision record
            </NuxtLink>
            <span v-else-if="recorded" class="text-xs t-text-muted">Recorded with this meeting.</span>
            <span v-else-if="minutes.error.value" class="text-xs text-red-600 dark:text-red-400">
              {{ minutes.error.value }}
            </span>
          </div>
        </template>

        <div v-else-if="!phoneLayout" class="ios-card p-8 text-center">
          <span
            class="mx-auto mb-3 w-12 h-12 rounded-2xl t-bg-subtle flex items-center justify-center"
            aria-hidden="true"
          >
            <Icon name="i-lucide-gavel" class="w-6 h-6 t-text-muted" />
          </span>
          <p class="text-sm font-medium t-text">Nothing on the table yet</p>
          <p class="text-xs t-text-muted mt-1 max-w-sm mx-auto">
            Pick what this session is about and draft a plan. The assistant reads your association's
            own records first — it proposes steps, it never takes them.
          </p>
        </div>
      </div>

      <template v-else-if="part === 'minutes' && layer.enabled.value">
        <BoardroomMinutesList
          v-if="phoneLayout"
          :minutes="records"
          :loading="minutes.loading.value"
          :href-base="minutesHref"
        />
        <BoardroomMinutesStrip
          v-else
          :minutes="records"
          :loading="minutes.loading.value"
          :href-base="minutesHref"
          hide-when-empty
        />
      </template>
    </template>
  </div>
</template>
