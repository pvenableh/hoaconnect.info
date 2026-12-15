<script setup lang="ts">
import { toast } from "vue-sonner";
import { failureReason } from "#core/shared/failure-reason";

const props = defineProps<{
  /** Files the report. The dialog closes once it worked, and keeps what was typed when it did not. */
  send: (payload: { reason: string; details?: string }) => Promise<unknown>;
}>();
const emit = defineEmits<{ (e: "cancel"): void }>();

const REASONS = [
  { value: "vulgar", label: "Vulgar / offensive" },
  { value: "harassment", label: "Harassment" },
  { value: "spam", label: "Spam" },
  { value: "off_topic", label: "Off-topic" },
  { value: "other", label: "Other" },
];

const reason = ref("vulgar");
const details = ref("");
const saving = useSaving();

const submit = () =>
  saving.run(async () => {
    try {
      await props.send({ reason: reason.value, details: details.value || undefined });
    } catch (e: any) {
      console.error("Failed to report comment:", e);
      toast.error(failureReason(e, "The report couldn't be sent. Try again."));
    }
  });
</script>

<template>
  <Teleport to="body">
    <!-- allow-glass-chrome: the modal's scrim -->
    <div
      class="fixed inset-0 z-[60] flex items-center justify-center p-4 bg-black/40 mat-blur-modal"
      @click.self="!saving.active.value && emit('cancel')"
    >
      <div :ref="saving.root" class="w-full max-w-md rounded-2xl t-bg-elevated shadow-xl ring-1 ring-[var(--theme-border-primary)] p-6 space-y-4">
        <div class="flex items-start gap-3">
          <div class="w-10 h-10 rounded-full bg-red-50 flex items-center justify-center flex-shrink-0">
            <Icon name="lucide:flag" class="w-5 h-5 text-red-600" />
          </div>
          <div>
            <h3 class="font-semibold t-text">Report comment</h3>
            <p class="text-sm t-text-muted">
              Tell a moderator what's wrong. Reports are private.
            </p>
          </div>
        </div>

        <div class="space-y-2">
          <label class="block text-sm font-medium t-text-secondary">Reason</label>
          <div class="grid grid-cols-1 gap-1.5">
            <label
              v-for="r in REASONS"
              :key="r.value"
              class="flex items-center gap-2 px-3 py-2 rounded-xl border cursor-pointer transition-colors"
              :class="reason === r.value ? 't-border-accent t-bg-subtle' : 't-border hover:t-bg-subtle'"
            >
              <input type="radio" :value="r.value" v-model="reason" class="accent-[var(--theme-accent-primary)]" />
              <span class="text-sm t-text-secondary">{{ r.label }}</span>
            </label>
          </div>
        </div>

        <div class="space-y-1.5">
          <label class="block text-sm font-medium t-text-secondary">Details (optional)</label>
          <textarea
            v-model="details"
            rows="3"
            class="glass-field w-full px-3 py-2 rounded-xl text-sm resize-none"
            placeholder="Add any context…"
          />
        </div>

        <div class="flex justify-end gap-2 pt-1">
          <AppButton variant="ghost" class="rounded-full" @click="emit('cancel')">Cancel</AppButton>
          <AppButton class="rounded-full" :saving="saving.is()" saving-label="Sending…" @click="submit">
            Submit report
          </AppButton>
        </div>
      </div>
    </div>
  </Teleport>
</template>
