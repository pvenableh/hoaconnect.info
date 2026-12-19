<!--
  MeetingsNextMeeting — what the meetings page leads with (docs/plan-ux-rollout.md
  W11.1, 2.9): the next meeting's title, when and where, its RSVP count, its
  agenda (the first five items), and its verbs: Send reminder (a sheet the page
  opens, with a confirm that names the count), Edit, Delete. A draft says
  residents can't see it yet, and has no reminder.

  Phone-first: one grouped card, full-width verbs on a phone; the same card at
  the desk.
-->
<script setup lang="ts">
import { agendaItems } from "#core/shared/meetings/agenda-order";
import { canRemind, meetingWhen, type MeetingLike } from "#core/shared/meetings/reminder";

const props = defineProps<{
  meeting: MeetingLike & { agenda?: string | null; attendees?: unknown[] | null };
  /** Show Send reminder (the caller may send: the page knows the area). */
  remind?: boolean;
}>();
const emit = defineEmits<{ edit: []; delete: []; remind: [] }>();

const AGENDA_SHOWN = 5;
const agenda = computed(() => agendaItems(props.meeting.agenda ?? "").map((a) => a.text));
const shown = computed(() => agenda.value.slice(0, AGENDA_SHOWN));
const more = computed(() => Math.max(0, agenda.value.length - AGENDA_SHOWN));
const where = computed(() => [props.meeting.location, props.meeting.virtual_url ? "Online" : null].filter(Boolean).join(" · "));
const status = computed(() =>
  props.meeting.status === "in_progress"
    ? { tone: "good" as const, label: "In progress" }
    : props.meeting.is_published
      ? { tone: "info" as const, label: "Published" }
      : { tone: "neutral" as const, label: "Draft" },
);
const remindable = computed(() => props.remind && canRemind(props.meeting));
</script>

<template>
  <section class="space-y-2" aria-labelledby="next-meeting-label" data-testid="next-meeting">
    <h2 id="next-meeting-label" class="type-micro t-text-secondary">Next meeting</h2>
    <div class="ios-card p-4 space-y-3">
      <div class="flex items-start justify-between gap-3">
        <div class="min-w-0">
          <h3 class="type-card t-text">{{ meeting.title || "Meeting" }}</h3>
          <p class="type-meta mt-0.5">{{ meetingWhen(meeting.meeting_date) }}</p>
          <p v-if="where" class="type-meta">{{ where }}</p>
          <AppStatusDot class="mt-1" :tone="status.tone" :label="status.label" data-testid="next-meeting-status" />
          <MeetingsRsvpCount v-if="meeting.is_published && meeting.status === 'scheduled'" :meeting-id="meeting.id" />
        </div>
        <div class="flex items-center gap-1 shrink-0">
          <AppButton variant="ghost" size="icon" class="size-9" :aria-label="`Edit ${meeting.title}`" data-testid="next-meeting-edit" @click="emit('edit')">
            <Icon name="i-lucide-pencil" class="size-4" aria-hidden="true" />
          </AppButton>
          <AppButton variant="ghost" size="icon" class="size-9" :aria-label="`Delete ${meeting.title}`" @click="emit('delete')">
            <Icon name="i-lucide-trash-2" class="size-4 text-destructive" aria-hidden="true" />
          </AppButton>
        </div>
      </div>

      <div v-if="shown.length" data-testid="next-meeting-agenda">
        <p class="type-micro t-text-secondary mb-1">Agenda</p>
        <ol class="list-decimal pl-5 space-y-0.5 text-sm t-text">
          <li v-for="(item, i) in shown" :key="i" class="break-words">{{ item }}</li>
        </ol>
        <p v-if="more" class="type-meta mt-1">and {{ more }} more</p>
      </div>
      <p v-else class="type-meta">No agenda yet.</p>

      <p v-if="!meeting.is_published" class="type-meta" data-testid="next-meeting-draft">
        Residents can't see this meeting until it is published.
      </p>

      <!-- Start or Join the meeting's live room, for an admin or a seat (MeetingsRoomControl). -->
      <div v-if="$slots.room" class="flex flex-wrap items-center gap-2 empty:hidden" data-testid="next-meeting-room"><slot name="room" /></div>

      <div v-if="remindable" class="flex flex-col gap-2 sm:flex-row">
        <AppButton variant="outline" class="w-full sm:w-auto" data-testid="next-meeting-remind" @click="emit('remind')">
          <Icon name="lucide:bell-ring" class="size-4 mr-1.5" aria-hidden="true" />
          Send Reminder
        </AppButton>
      </div>
    </div>
  </section>
</template>
