<script setup lang="ts">
/**
 * HomeNextMeeting — the next meeting on Today for an admin, a manager or a seated board member
 * (docs/plan-community-simple.md §2.1, package 3.2). Its date, a link to its agenda, and Join while its room is
 * live. A manager's phone bar has no Community slot, so this is their way in. Shows nothing when no meeting is
 * coming up. One read (`/api/org/meetings/mine`); the live-room lookup is only made for someone who may join.
 */
import type { MeetingLike } from "#core/shared/meetings/reminder";
import { meetingWhen } from "#core/shared/meetings/reminder";
import { agendaRoute, joinRoute, mayJoinFromToday, nextMeetingForToday } from "#core/shared/home/next-meeting";
import type { HomeRole } from "#core/shared/home/roles";
import type { RoleContext } from "#core/shared/roles/role-context";
import type { MeetingRooms } from "#core/app/composables/useMeetingRooms";

const props = defineProps<{ roles: readonly HomeRole[]; organizationId: string | null | undefined; roleContext?: RoleContext | null }>();

const { buildOrgPath } = useOrgNavigation();
const { isEnabled } = useModules();
const orgId = computed(() => props.organizationId ?? null);
const isAdmin = computed(() => props.roles.includes("admin"));
const canJoin = computed(() => mayJoinFromToday(props.roles));

const { data: meetings } = useAsyncData(
  () => `home-next-meeting-${orgId.value}`,
  async () =>
    orgId.value
      ? await $fetch<{ meetings: MeetingLike[] }>("/api/org/meetings/mine", { query: { orgId: orgId.value } }).then((r) => r.meetings ?? []).catch(() => [])
      : [],
  { watch: [orgId], server: false },
);
const meeting = computed(() => (isEnabled("meetings") ? nextMeetingForToday(props.roles, meetings.value ?? [], new Date()) : null));

// The live room lookup (the Meetings page's own), only for an admin or a seat. Join goes to the room's URL, so
// this card's rooms object overrides `join` to navigate instead of editing Today's query.
const rooms = useMeetingRooms(orgId);
const goRooms = computed<MeetingRooms>(() => ({ ...rooms, join: (id: string | number) => navigateTo(buildOrgPath(joinRoute(id, isAdmin.value))) }) as MeetingRooms);

const agendaHref = computed(() =>
  meeting.value
    ? buildOrgPath(agendaRoute(meeting.value.id, { admin: isAdmin.value, managerWorksMeetings: !!props.roleContext?.areas?.meetings?.canWork }))
    : null,
);
</script>

<template>
  <section v-if="meeting" aria-labelledby="home-next-meeting-label" data-testid="home-next-meeting">
    <div class="mb-2 flex min-h-11 items-center px-1">
      <h2 id="home-next-meeting-label" class="t-eyebrow">Next meeting</h2>
    </div>
    <div class="ios-card p-4 flex flex-wrap items-center justify-between gap-3">
      <div class="min-w-0">
        <p class="type-card t-text break-words">{{ meeting.title || "Meeting" }}</p>
        <p class="type-meta mt-0.5" data-testid="home-next-meeting-when">{{ meetingWhen(meeting.meeting_date) }}</p>
      </div>
      <div class="flex flex-wrap items-center gap-2">
        <MeetingsRoomControl v-if="canJoin" :rooms="goRooms" :meeting="{ id: meeting.id, title: meeting.title }" />
        <NuxtLink
          :to="agendaHref!"
          class="inline-flex min-h-11 items-center rounded-md border border-input px-3 text-sm font-medium t-text hover:bg-muted/50"
          data-testid="home-next-meeting-agenda"
        >
          Agenda
        </NuxtLink>
      </div>
    </div>
  </section>
</template>
