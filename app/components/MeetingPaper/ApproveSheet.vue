<script setup lang="ts">
/**
 * Mark posted minutes approved: the day, and optionally the meeting that approved them
 * (docs/spec-meeting-papers.md). One form for the minutes page and the member's meeting page,
 * because a board member who is not an admin reaches only the second. Who may approve is the
 * server's word (`may_approve`), and the route checks it again.
 */
import { toast } from "vue-sonner";

const props = defineProps<{
  open: boolean;
  /** The other meetings, newest first, as the choices for "Approved at". */
  meetings: ReadonlyArray<{ id: string; label: string }>;
  saving: boolean;
  root: (el: any) => void;
}>();
const emit = defineEmits<{ "update:open": [value: boolean]; confirm: [date: string, atMeeting: string | null] }>();

const today = () => new Date().toLocaleDateString("en-CA");
const date = ref(today());
const at = ref("");
watch(
  () => props.open,
  (open) => {
    if (!open) return;
    date.value = today();
    at.value = "";
  }
);
function submit() {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date.value)) return void toast.error("Pick the date the minutes were approved.");
  emit("confirm", date.value, at.value || null);
}
</script>

<template>
  <AppBottomSheet :open="open" title="Mark these minutes approved" description="Approves the posted minutes." size="sm" @update:open="emit('update:open', $event)">
    <form :ref="root" class="space-y-4 py-2" data-testid="minutes-approve-form" @submit.prevent="submit">
      <div>
        <label class="text-sm font-medium t-text" for="approve-date">Approved on</label>
        <DateInput id="approve-date" v-model="date" class="mt-1" required />
      </div>
      <div>
        <label class="text-sm font-medium t-text" for="approve-meeting">Approved at (optional)</label>
        <select id="approve-meeting" v-model="at" class="glass-field mt-1 w-full rounded-lg px-3 py-2 text-sm t-text">
          <option value="">No particular meeting</option>
          <option v-for="m in meetings" :key="m.id" :value="m.id">{{ m.label }}</option>
        </select>
      </div>
      <p class="type-meta">The page and the PDF stop saying "Draft minutes". Posting changes later withdraws this approval.</p>
      <div class="flex justify-end gap-2">
        <AppButton type="button" variant="outline" @click="emit('update:open', false)">Cancel</AppButton>
        <AppButton type="submit" :saving="saving" saving-label="Approving…" data-testid="minutes-approve-confirm">Mark approved</AppButton>
      </div>
    </form>
  </AppBottomSheet>
</template>
