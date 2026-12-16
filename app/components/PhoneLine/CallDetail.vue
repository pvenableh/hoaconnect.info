<!--
  PhoneLineCallDetail — an opened voicemail the viewer may hear (docs/spec-phone-line.md
  §14.9): the player, the transcript with its "written out by a computer" note,
  and Call back. Playing marks it heard. A voicemail for someone else never
  reaches here: its row says whose it is and offers nothing to open.
-->
<script setup lang="ts">
import type { PhoneCall } from "#core/shared/phone/types";

const props = defineProps<{ call: PhoneCall }>();
const emit = defineEmits<{ heard: [id: string, heardAt: string] }>();
const api = usePhoneLine();

const message = computed(() => props.call.voicemail?.message ?? null);
const playerKey = ref(0);
const failed = ref(false);
const marked = ref(!!props.call.voicemail?.heardAt);

async function onPlay() {
  if (marked.value) return;
  marked.value = true;
  try {
    const res = await api.heard(props.call.id);
    emit("heard", props.call.id, res.heardAt);
  } catch {
    // The next play tries again; a missed mark is not worth a message.
    marked.value = false;
  }
}
function retry() {
  failed.value = false;
  playerKey.value += 1;
}
// A caller's number to ring back, only when it is a real one (the list shows it formatted).
const callBack = computed(() => {
  const digits = props.call.from.replace(/\D/g, "");
  return digits.length >= 10 ? `tel:+${digits.length === 10 ? "1" : ""}${digits}` : null;
});
</script>

<template>
  <div v-if="message" class="space-y-3 px-4 pb-4" :data-call-detail="call.id">
    <div v-if="failed" class="space-y-2" role="alert" data-testid="phone-player-error">
      <p class="type-meta text-destructive">We couldn't load this message.</p>
      <AppButton variant="outline" size="sm" data-phone-player-retry @click="retry">Try again</AppButton>
    </div>
    <audio
      v-else
      :key="playerKey"
      controls
      preload="none"
      class="w-full"
      :src="api.recordingUrl(call.id)"
      :aria-label="`Voicemail from ${call.from}`"
      @play="onPlay"
      @error="failed = true"
    />
    <div class="space-y-1">
      <p v-if="message.status === 'pending'" class="type-meta t-text-muted" role="status">Writing out the message…</p>
      <p v-else-if="message.status === 'failed' || !message.transcript" class="type-meta t-text-muted">We couldn't write this one out.</p>
      <template v-else>
        <p class="type-body t-text whitespace-pre-line" data-testid="phone-transcript">{{ message.transcript }}</p>
        <p class="type-meta t-text-muted">Written out by a computer, so some words may be wrong.</p>
      </template>
    </div>
    <AppButton v-if="callBack" as="a" variant="outline" size="sm" :href="callBack" data-phone-call-back>
      <Icon name="lucide:phone" class="size-4 mr-1.5" />
      Call back
    </AppButton>
  </div>
</template>
