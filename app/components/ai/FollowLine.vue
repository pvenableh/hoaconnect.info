<!--
  FollowLine: the one sentence after a decision on a card, with its one next
  step if it has one (core/shared/ai/follow-through.ts).

  A page-opening step navigates here and is free. A step that asks the assistant
  spends credits, so it carries the spend mark, and the host runs it (`follow`).
  Nothing runs until the person presses. `dismissible` adds a Dismiss.
-->
<script setup lang="ts">
import type { FollowNext, FollowThrough } from "#core/shared/ai/follow-through";

defineProps<{ follow: FollowThrough; busy?: boolean; dismissible?: boolean }>();
const emit = defineEmits<{
  (e: "follow", next: FollowNext): void;
  (e: "dismiss"): void;
}>();

const { buildOrgPath } = useOrgNavigation();
function press(next: FollowNext) {
  if (next.kind === "open") navigateTo(buildOrgPath(next.to));
  emit("follow", next);
}
</script>

<template>
  <div class="flex flex-wrap items-center gap-x-3 gap-y-1" data-follow-through :data-tone="follow.tone">
    <p class="type-meta t-text flex-1 min-w-0" role="status">{{ follow.text }}</p>
    <span v-if="follow.next" class="inline-flex items-center gap-1.5">
      <AppButton type="button" size="sm" variant="ghost" :disabled="busy" data-follow-next @click="press(follow.next)">
        {{ follow.next.label }}
      </AppButton>
      <AiSpendMark v-if="follow.next.kind === 'ask'" />
    </span>
    <AppButton v-if="dismissible" type="button" size="sm" variant="ghost" data-follow-dismiss @click="emit('dismiss')">Dismiss</AppButton>
  </div>
</template>
