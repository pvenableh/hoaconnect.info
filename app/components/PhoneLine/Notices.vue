<!--
  PhoneLineNotices — the one notice that applies, if any (docs/spec-phone-line.md
  §14.3, item 2): the month's calls used up, 80% used, or an empty menu.
-->
<script setup lang="ts">
import { nextFirstWords } from "#core/app/composables/usePhoneLine";
import type { PhoneState } from "#core/shared/phone/types";

const props = defineProps<{ state: PhoneState }>();
const emit = defineEmits<{ addChoice: [] }>();

const notices = computed(() => {
  const out: { id: string; title: string; body: string; action?: string }[] = [];
  const u = props.state.usage;
  const first = nextFirstWords(u?.month);
  if (u?.blocked) {
    out.push({ id: "blocked", title: "You've used this month's calls", body: `Callers can still leave a voicemail. Calls go through again on ${first}.` });
  } else if (u && u.percent >= 80) {
    out.push({
      id: "eighty",
      title: `You've used ${Math.min(99, Math.round(u.percent))}% of this month's calls`,
      body: `At 100%, callers can only leave a voicemail until ${first}.`,
    });
  }
  if (!props.state.entries.some((e) => e.active)) {
    out.push({ id: "empty", title: "Your menu is empty", body: "Callers can only leave a message. Add a choice so they can reach someone.", action: "Add a choice" });
  }
  return out;
});
</script>

<template>
  <div v-if="notices.length" class="space-y-3" data-testid="phone-notices">
    <div
      v-for="n in notices"
      :key="n.id"
      class="flex items-start gap-3 rounded-xl t-bg-subtle p-3 sm:p-4"
      role="status"
      :data-notice="n.id"
    >
      <Icon name="lucide:triangle-alert" class="size-5 shrink-0 text-warning mt-0.5" aria-hidden="true" />
      <div class="min-w-0 flex-1 space-y-1">
        <p class="type-card t-text">{{ n.title }}</p>
        <p class="type-meta t-text-secondary">{{ n.body }}</p>
        <AppButton v-if="n.action" variant="outline" size="sm" class="mt-1" data-notice-action @click="emit('addChoice')">{{ n.action }}</AppButton>
      </div>
    </div>
  </div>
</template>
