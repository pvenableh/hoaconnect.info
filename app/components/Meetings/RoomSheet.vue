<script setup lang="ts">
/**
 * The live room, over the Meetings page (docs/plan-community-simple.md §2.1). Driven by the URL through
 * `useMeetingRooms`: `?live=<id>` joins a room, `?plan=1` opens Plan with the assistant. Closing the sheet is not
 * leaving the room; Leave and End meeting are in the room's header.
 */
import type { MeetingRooms } from "#core/app/composables/useMeetingRooms";

const props = defineProps<{ rooms: MeetingRooms }>();

const title = computed(() => (props.rooms.openSessionId.value ? "Meeting room" : "Plan with the assistant"));

async function onClosed() {
  await props.rooms.close();
  await props.rooms.refresh();
}
async function onStarted(id: string | number) {
  await props.rooms.join(id);
  await props.rooms.refresh();
}
</script>

<template>
  <AppBottomSheet
    :open="rooms.roomOpen.value"
    :title="title"
    size="lg"
    :confirm-discard="false"
    close-button
    @update:open="(v: boolean) => !v && rooms.close()"
  >
    <MeetingsRoom
      v-if="rooms.roomOpen.value"
      class="py-2"
      :session-id="rooms.openSessionId.value"
      @started="onStarted"
      @closed="onClosed"
    />
  </AppBottomSheet>
</template>
