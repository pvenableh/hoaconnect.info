<script setup lang="ts">
/**
 * Support for an idea: the count everyone sees and the caller's own support,
 * given or taken back in one tap (docs/spec-ideas.md, "Who sees what" ›
 * Supports). The route answers the true count, so a double tap or someone
 * else's support at the same moment never leaves the number wrong. The board
 * sees who supports, and the hint says so.
 */
import { toast } from "vue-sonner";
import type { Idea } from "#core/app/composables/useIdeas";
import { failureReason } from "#core/shared/failure-reason";

const props = withDefaults(
  defineProps<{
    idea: Pick<Idea, "id" | "supported" | "supportCount">;
    /** May give support now (route `can.canSupport`, or the list's rule). */
    canSupport: boolean;
    /** May take it back now. */
    canWithdraw: boolean;
    size?: "sm" | "md";
    /** Show "The board can see who supports an idea" under the button. */
    hint?: boolean;
    /**
     * A phone list row's trailing control (docs/plan-ux-rollout.md W4.1): the
     * heart and the count only, the words in the label.
     */
    compact?: boolean;
  }>(),
  { size: "sm", hint: false, compact: false }
);
const emit = defineEmits<{ changed: [state: { supported: boolean; supportCount: number }] }>();

const { support, withdrawSupport } = useIdeas();
const saving = useSaving();
const enabled = computed(() => (props.idea.supported ? props.canWithdraw : props.canSupport));
const countWords = computed(() => `${props.idea.supportCount} ${props.idea.supportCount === 1 ? "supporter" : "supporters"}`);

async function toggle() {
  if (!enabled.value) return;
  await saving.run(async () => {
    try {
      const answer = props.idea.supported ? await withdrawSupport(props.idea.id) : await support(props.idea.id);
      emit("changed", answer);
    } catch (e: any) {
      toast.error(failureReason(e, "Your support could not be saved. Try again."));
    }
  });
}
</script>

<template>
  <AppButton
    v-if="compact && enabled"
    type="button"
    size="sm"
    :variant="idea.supported ? 'secondary' : 'ghost'"
    class="idea-support--compact shrink-0"
    :disabled="saving.active.value"
    :aria-pressed="idea.supported"
    :aria-label="idea.supported ? `You support this. ${countWords}. Tap to withdraw your support.` : `Support this idea. ${countWords}.`"
    data-testid="idea-support"
    @click.stop.prevent="toggle"
  >
    <Icon :name="idea.supported ? 'lucide:heart-handshake' : 'lucide:heart'" class="size-4" aria-hidden="true" />
    <span class="ml-1 tabular-nums">{{ idea.supportCount }}</span>
  </AppButton>
  <span v-else-if="compact" class="type-meta inline-flex shrink-0 items-center gap-1" :aria-label="countWords" data-testid="idea-support-count">
    <Icon name="lucide:heart" class="size-4" aria-hidden="true" />
    <span class="tabular-nums" aria-hidden="true">{{ idea.supportCount }}</span>
  </span>
  <div v-else class="inline-flex flex-col items-start gap-1">
    <AppButton
      v-if="enabled"
      type="button"
      :size="size === 'sm' ? 'sm' : 'default'"
      :variant="idea.supported ? 'default' : 'outline'"
      :saving="saving.is()"
      :aria-pressed="idea.supported"
      :aria-label="idea.supported ? `You support this. ${countWords}. Tap to withdraw your support.` : `Support this idea. ${countWords}.`"
      data-testid="idea-support"
      @click.stop.prevent="toggle"
    >
      <Icon :name="idea.supported ? 'lucide:heart-handshake' : 'lucide:heart'" class="size-4 mr-1.5" aria-hidden="true" />
      {{ idea.supported ? "Supported" : "Support" }}
      <span class="ml-1.5 tabular-nums">{{ idea.supportCount }}</span>
    </AppButton>
    <span v-else class="inline-flex items-center gap-1 text-sm t-text-secondary" data-testid="idea-support-count">
      <Icon name="lucide:heart" class="size-4 t-text-muted" aria-hidden="true" />
      <span class="tabular-nums">{{ countWords }}</span>
    </span>
    <span v-if="hint && enabled" class="text-xs t-text-muted">The board can see who supports an idea.</span>
  </div>
</template>

<style scoped>
/* A 44 px target in a phone row. */
.idea-support--compact {
  min-height: 2.75rem;
  min-width: 2.75rem;
}
</style>
