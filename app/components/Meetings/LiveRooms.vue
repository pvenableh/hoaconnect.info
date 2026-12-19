<script setup lang="ts">
/**
 * Above the Upcoming list, for an admin or a seat: rooms that belong to no meeting (convened from Plan with the
 * assistant, or before rooms lived in meetings), as one line each with Join. Meetings' own rooms show on their rows.
 */
import type { MeetingRooms } from "#core/app/composables/useMeetingRooms";

defineProps<{ rooms: MeetingRooms }>();
</script>

<template>
  <div v-if="rooms.canRun.value" class="space-y-2" data-testid="meetings-live-rooms">
    <BoardroomLiveSessions :sessions="rooms.otherRooms.value" @join="(id: string | number) => rooms.join(id)" />
    <p v-if="rooms.error.value" class="text-xs text-red-600 dark:text-red-400" role="alert">{{ rooms.error.value }}</p>
  </div>
</template>
