<script setup lang="ts">
/**
 * Start or Join a meeting's live room (docs/plan-community-simple.md §2.1, package 2.5). For an admin or a seated
 * board member only (`useMeetingRooms().canRun`, the same pair the session routes admit); anyone else sees
 * nothing here. A live room shows a Live mark and Join; otherwise a meeting that may start shows Start meeting.
 */
import type { MeetingRooms } from "#core/app/composables/useMeetingRooms";

const props = defineProps<{
  rooms: MeetingRooms;
  meeting: { id: string | number; title?: string | null };
  /** Offer Start meeting (an upcoming meeting, or one opened on its own). Join shows whenever a room is live. */
  startable?: boolean;
  size?: "sm" | "default";
}>();

const live = computed(() => props.rooms.roomOf(props.meeting.id));
const starting = computed(() => props.rooms.starting.value === String(props.meeting.id));
</script>

<template>
  <span v-if="rooms.canRun.value && (live || startable)" class="inline-flex items-center gap-2" data-testid="meeting-room-control">
    <template v-if="live">
      <span class="inline-flex items-center gap-1.5 rounded-md px-2 py-0.5 text-[11px] font-medium bg-red-500/15 text-red-600 dark:text-red-400" data-testid="meeting-live">
        <span class="relative inline-flex rounded-full w-1.5 h-1.5 bg-red-500" aria-hidden="true" />
        Live
      </span>
      <AppButton :size="size ?? 'sm'" :aria-label="`Join ${meeting.title || 'the meeting'}`" data-testid="meeting-join" @click="rooms.join(live.id)">
        <Icon name="i-lucide-users-round" class="size-4" aria-hidden="true" />
        Join
      </AppButton>
    </template>
    <AppButton
      v-else
      :size="size ?? 'sm'"
      variant="outline"
      :saving="starting"
      saving-label="Starting…"
      :disabled="!!rooms.starting.value"
      :aria-label="`Start ${meeting.title || 'the meeting'}`"
      data-testid="meeting-start"
      @click="rooms.start(meeting)"
    >
      <Icon name="i-lucide-play" class="size-4" aria-hidden="true" />
      Start meeting
    </AppButton>
  </span>
</template>
