<!--
  MeetingsReminderSheet — remind a meeting's audience (docs/plan-ux-rollout.md
  W11.1). A medium sheet: who it reaches (the audience and the count), what
  they get, and Send, which asks a confirm that names the recipient count
  before anything goes out. Never on a swipe.

  It sends through POST /api/org/meetings/:id/remind: the server decides who
  it reaches (the meeting's audience, minus anyone reminded of it today) and
  sends the automatic meeting reminder (bell, push and its email). The sheet
  asks it first with `dryRun` (nothing sent) so the count is the server's.
  The route needs the Meetings area, as the page does.
-->
<script setup lang="ts">
import { toast } from "vue-sonner";
import { AUDIENCE_WORDS, memberWords, meetingWhen, reminderConfirm, type MeetingLike } from "#core/shared/meetings/reminder";

const props = defineProps<{
  orgId: string | null;
  meeting: MeetingLike | null;
}>();
const open = defineModel<boolean>("open", { default: false });
const emit = defineEmits<{ sent: [count: number] }>();

const { confirm } = useConfirm();

interface RemindResult {
  sent: number;
  skipped: number;
  audience: string;
}
const preview = ref<RemindResult | null>(null);
const loading = ref(false);
const blocked = ref(false);
const busy = ref(false);
const problem = ref<string | null>(null);

const ask = (dryRun: boolean) =>
  $fetch<RemindResult>(`/api/org/meetings/${encodeURIComponent(props.meeting!.id)}/remind`, {
    method: "POST",
    body: { orgId: props.orgId, dryRun },
  });

async function loadPreview() {
  if (!props.orgId || !props.meeting) return;
  loading.value = true;
  try {
    preview.value = await ask(true);
  } catch (e: any) {
    preview.value = null;
    if (e?.statusCode === 403 || e?.response?.status === 403) blocked.value = true;
    else problem.value = e?.data?.message || "Couldn't count who this reaches";
  } finally {
    loading.value = false;
  }
}

const count = computed(() => preview.value?.sent ?? 0);
const already = computed(() => preview.value?.skipped ?? 0);
const audienceWords = computed(() => AUDIENCE_WORDS[props.meeting?.target_audience ?? "all"] ?? "Everyone");

watch(
  open,
  (isOpen) => {
    if (!isOpen || !props.meeting) return;
    preview.value = null;
    blocked.value = false;
    problem.value = null;
    void loadPreview();
  },
  { immediate: true },
);

async function send() {
  if (busy.value || loading.value || blocked.value || !props.orgId || !props.meeting) return;
  if (!count.value) return void (problem.value = already.value ? "Everyone in this audience was reminded today" : "No one in this meeting's audience can be reached");
  problem.value = null;
  const n = count.value;
  if (!(await confirm(reminderConfirm(n, props.meeting.title ?? "")))) return;
  busy.value = true;
  try {
    const res = await ask(false);
    toast.success(`Reminder sent to ${memberWords(res.sent)}`);
    open.value = false;
    emit("sent", res.sent);
  } catch (error: any) {
    toast.error(error?.data?.message || error?.message || "The reminder didn't send");
  } finally {
    busy.value = false;
  }
}
</script>

<template>
  <AppBottomSheet v-model:open="open" title="Send a reminder" :detents="['medium', 'large']">
    <form class="space-y-4" novalidate data-testid="meeting-reminder-sheet" @submit.prevent="send">
      <AppGroupedList as="dl" aria-label="Who it reaches">
        <AppGroupedField label="Meeting" :value="meeting?.title || 'Meeting'" />
        <AppGroupedField label="When" :value="meetingWhen(meeting?.meeting_date)" />
        <AppGroupedField
          label="To"
          :value="loading ? 'Counting…' : blocked || !preview ? audienceWords : `${audienceWords} · ${memberWords(count)}`"
          data-testid="meeting-reminder-to"
        />
      </AppGroupedList>
      <p v-if="blocked" role="alert" class="type-meta t-text-muted" data-testid="meeting-reminder-blocked">
        Sending a reminder needs the Meetings area. Ask an admin to send it.
      </p>
      <template v-else>
        <p v-if="already" class="type-meta t-text-muted" data-testid="meeting-reminder-already">
          {{ memberWords(already) }} already reminded today won't get it again.
        </p>
        <p class="type-meta t-text-muted">
          Each person in this meeting's audience gets the meeting reminder in the app and by email: when, where, the
          meeting's documents by name, and a link to the meeting.
        </p>
      </template>

      <p v-if="problem" role="alert" class="text-sm text-destructive" data-testid="meeting-reminder-problem">{{ problem }}</p>

      <div class="flex justify-end gap-2">
        <AppButton type="button" variant="outline" class="rounded-md" @click="open = false">Cancel</AppButton>
        <AppButton
          v-if="!blocked"
          type="submit"
          class="rounded-md"
          :disabled="busy || loading || !count"
          data-testid="meeting-reminder-send"
        >
          <Icon v-if="busy" name="lucide:loader-2" class="w-4 h-4 mr-1.5 animate-spin" />
          Send Reminder
        </AppButton>
      </div>
    </form>
  </AppBottomSheet>
</template>
