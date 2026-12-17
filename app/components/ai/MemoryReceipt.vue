<script setup lang="ts">
/**
 * One memory the assistant saved, or forgot, in a reply (docs/plan-ai-companion.md
 * §3.2 rules 1 and 6). It is saved at once, so the receipt is where a person takes
 * it back: Undo forgets it ("Forgotten" once done), and the switch moves it between
 * the board and this person alone. Both go to /api/ai/memories/:id; the server
 * decides who may. Neither calls a model, so neither spends credits.
 *
 * A receipt only appears for a memory this person just taught, so both switches
 * are theirs to use; `canSwitch` lets a host that knows better hide it.
 */
import { toast } from "vue-sonner";
import { failureReason } from "#core/shared/failure-reason";
import { rememberedLabel } from "#core/shared/ai/memory";

const props = withDefaults(
  defineProps<{
    receipt: { op: "remembered" | "forgotten"; id: string; scope: "board" | "me"; text: string; replacedId?: string | null; existing?: boolean };
    orgId: string | null | undefined;
    canSwitch?: boolean;
  }>(),
  { canSwitch: true },
);

const orgRef = computed(() => props.orgId);
const memory = useAiMemory(orgRef);
const saving = useSaving();

const scope = ref<"board" | "me">(props.receipt.scope);
const undone = ref(false);

const forgotten = computed(() => props.receipt.op === "forgotten");
// The same words were already saved: nothing new was written, so there is
// nothing here to undo or move (the review page has the row).
const existing = computed(() => !!props.receipt.existing);
const lead = computed(() => {
  if (existing.value) return "Already remembered";
  if (undone.value) return "Forgotten";
  if (forgotten.value) return `Forgotten for ${scope.value === "me" ? "you" : "the board"}`;
  return rememberedLabel(scope.value);
});

const undo = () =>
  saving.run("undo", async () => {
    try {
      await memory.forget(props.receipt.id);
      undone.value = true;
    } catch (e) {
      toast.error(failureReason(e, "Couldn't forget that. Try again."));
    }
  });

const move = () =>
  saving.run("scope", async () => {
    const to = scope.value === "me" ? "board" : "me";
    try {
      const res = await memory.setScope(props.receipt.id, to);
      scope.value = res?.scope ?? to;
    } catch (e) {
      toast.error(failureReason(e, "Couldn't change that. Try again."));
    }
  });
</script>

<template>
  <div
    :ref="saving.root"
    class="mt-2 pt-2 border-t t-border space-y-1 whitespace-normal"
    :class="undone ? 't-text-muted' : 't-text'"
    data-memory-receipt
    :data-state="undone ? 'forgotten' : receipt.op"
  >
    <p class="type-meta flex items-start gap-1.5" role="status">
      <Icon name="lucide:bookmark" class="w-3.5 h-3.5 mt-0.5 shrink-0 t-text-muted" aria-hidden="true" />
      <span class="min-w-0">
        <span class="font-medium" data-receipt-lead>{{ lead }}</span><template v-if="!undone">: <span data-receipt-text>{{ receipt.text }}</span></template>
        <template v-if="!undone && receipt.replacedId"> It replaces an earlier note.</template>
      </span>
    </p>
    <div v-if="!undone && !forgotten && !existing" class="flex flex-wrap items-center gap-1">
      <AppButton
        v-if="canSwitch"
        type="button"
        size="sm"
        variant="ghost"
        :saving="saving.is('scope')"
        saving-label="Changing…"
        data-memory-scope
        @click="move"
      >
        {{ scope === "me" ? "Share With the Board" : "Keep This to Me" }}
      </AppButton>
      <AppButton
        type="button"
        size="sm"
        variant="ghost"
        :saving="saving.is('undo')"
        saving-label="Forgetting…"
        data-memory-undo
        @click="undo"
      >
        Undo
      </AppButton>
    </div>
  </div>
</template>
