<!--
  NewMessageSheet — the inbox's "New message" (docs/plan-inbox-and-presence.md
  §2.3): the people I may start a direct message with today (admins and board
  members, as /channels/dm admits), one row each. Picking one opens the
  conversation through `useDirectMessages().startDirectMessage`.
  The list is read when the sheet opens, not with the page.
-->
<script setup lang="ts">
import { failureReason } from "#core/shared/failure-reason";

const props = defineProps<{ organizationId: string }>();
const open = defineModel<boolean>("open", { default: false });

const people = ref<{ id: string; name: string }[] | null>(null);
const error = ref<string | null>(null);
const startingId = ref<string | null>(null);
const { startDirectMessage } = useDirectMessages();

async function load() {
  if (people.value) return;
  error.value = null;
  try {
    const res = await $fetch<{ may: boolean; people: { id: string; name: string }[] }>("/api/hoa/channels/dm-people", {
      query: { organization: props.organizationId },
    });
    people.value = res?.people ?? [];
  } catch (e) {
    error.value = failureReason(e, "Couldn't load who you can message");
  }
}
watch(open, (on) => on && void load(), { immediate: true });

async function pick(id: string) {
  if (startingId.value) return;
  startingId.value = id;
  try {
    const channel = await startDirectMessage(id, props.organizationId);
    if (channel) open.value = false;
  } finally {
    startingId.value = null;
  }
}
</script>

<template>
  <AppBottomSheet v-model:open="open" title="New message" description="Pick someone to message." size="sm" close-button>
    <div v-if="error" class="type-meta text-destructive py-4" role="alert">{{ error }}</div>
    <div v-else-if="!people" class="flex justify-center py-8"><div class="spinner-ios" /></div>
    <AppGroupedList
      v-else
      as="ul"
      :empty="!people.length"
      empty-icon="lucide:users-round"
      empty-title="No one to message yet"
      empty-description="Direct messages are between admins and board members."
      data-testid="new-message-people"
    >
      <li v-for="p in people" :key="p.id">
        <AppGroupedRow
          button
          :title="p.name"
          :trailing="startingId === p.id ? 'Opening…' : undefined"
          @click="pick(p.id)"
        />
      </li>
    </AppGroupedList>
  </AppBottomSheet>
</template>
