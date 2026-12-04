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
  }>(),
  { size: "sm", hint: false }
);
const emit = defineEmits<{ changed: [state: { supported: boolean; supportCount: number }] }>();

const { support, withdrawSupport } = useIdeas();
const busy = ref(false);
const enabled = computed(() => (props.idea.supported ? props.canWithdraw : props.canSupport));
const countWords = computed(() => `${props.idea.supportCount} ${props.idea.supportCount === 1 ? "supporter" : "supporters"}`);

async function toggle() {
  if (busy.value || !enabled.value) return;
  busy.value = true;
  try {
    const answer = props.idea.supported ? await withdrawSupport(props.idea.id) : await support(props.idea.id);
    emit("changed", answer);
  } catch (e: any) {
    toast.error(e?.data?.statusMessage || "Your support could not be saved. Try again.");
  } finally {
    busy.value = false;
  }
}
</script>

<template>
  <div class="inline-flex flex-col items-start gap-1">
    <AppButton
      v-if="enabled"
      type="button"
      :size="size === 'sm' ? 'sm' : 'default'"
      :variant="idea.supported ? 'default' : 'outline'"
      :disabled="busy"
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
