<!--
  MeetingsReminderSheet — remind a meeting's audience (docs/plan-ux-rollout.md
  W11.1). A medium sheet: who it reaches (the audience and the count), the
  subject and the message as they will read, and Send, which asks a confirm
  that names the recipient count before anything goes out. Never on a swipe.

  It sends a plain, essential-class reminder through the composer's routes
  (`/api/email/save`, `/api/email/send` via useEmailSystem), as the phone
  notice and the payment reminder do: no new sending path. Who it reaches comes
  from `/api/org/communications/recipients`, read once when the sheet first
  opens; both routes need the Communications area, so someone who works only
  Meetings is told so and cannot send.
-->
<script setup lang="ts">
import { toast } from "vue-sonner";
import { standingFor } from "#core/shared/members/residency";
import {
  AUDIENCE_WORDS,
  boardIdsOn,
  memberWords,
  reminderConfirm,
  reminderDraft,
  reminderRecipients,
  type MeetingLike,
  type TermLike,
} from "#core/shared/meetings/reminder";

const props = defineProps<{
  orgId: string | null;
  meeting: MeetingLike | null;
  terms: readonly TermLike[];
  agenda?: readonly string[];
  communityName?: string | null;
  /** The resident Meetings link put in the message. */
  link?: string | null;
}>();
const open = defineModel<boolean>("open", { default: false });
const emit = defineEmits<{ sent: [count: number] }>();

const emailSystem = useEmailSystem();
const { confirm } = useConfirm();

interface Recipient {
  id: string;
  email?: string | null;
  [k: string]: unknown;
}
const people = ref<Recipient[] | null>(null);
const loading = ref(false);
const blocked = ref(false);

async function loadPeople() {
  if (people.value || loading.value || !props.orgId) return;
  loading.value = true;
  try {
    const res = await $fetch<{ members: Recipient[] }>("/api/org/communications/recipients", { query: { orgId: props.orgId } });
    people.value = res.members ?? [];
  } catch (e: any) {
    if (e?.statusCode === 403 || e?.response?.status === 403) blocked.value = true;
    else problem.value = "Couldn't load who this reaches";
    people.value = null;
  } finally {
    loading.value = false;
  }
}

const recipientIds = computed(() => {
  if (!people.value || !props.meeting) return [];
  const on = props.meeting.meeting_date ? new Date(props.meeting.meeting_date) : new Date();
  const members = people.value.map((m) => ({ id: m.id, email: m.email, standing: standingFor(m as any) }));
  return reminderRecipients(members, props.meeting.target_audience, boardIdsOn(props.terms, on));
});
const count = computed(() => recipientIds.value.length);
const audienceWords = computed(() => AUDIENCE_WORDS[props.meeting?.target_audience ?? "all"] ?? "Everyone");

const subject = ref("");
const message = ref("");
const busy = ref(false);
const problem = ref<string | null>(null);

watch(
  open,
  (isOpen) => {
    if (!isOpen || !props.meeting) return;
    const draft = reminderDraft(props.meeting, { community: props.communityName, agenda: props.agenda, link: props.link });
    subject.value = draft.subject;
    message.value = draft.message;
    problem.value = null;
    void loadPeople();
  },
  { immediate: true },
);

const escape = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
const html = () =>
  message.value
    .split(/\n{2,}/)
    .map((p) => p.trim())
    .filter(Boolean)
    .map((p) => `<p>${escape(p).replace(/\n/g, "<br>")}</p>`)
    .join("");

async function send() {
  if (busy.value || !props.orgId || !props.meeting) return;
  if (blocked.value) return;
  if (!subject.value.trim()) return void (problem.value = "Add a subject");
  if (!message.value.trim()) return void (problem.value = "Write the reminder");
  if (!count.value) return void (problem.value = "No one in this meeting's audience has an email");
  problem.value = null;
  const n = count.value;
  if (!(await confirm(reminderConfirm(n, props.meeting.title ?? "")))) return;
  busy.value = true;
  const fields = {
    organizationId: props.orgId,
    subject: subject.value.trim(),
    content: html(),
    emailType: "reminder" as const,
    emailClass: "essential" as const,
    contentMode: "visual" as const,
    includeBoardFooter: true,
    recipientFilter: "custom" as const,
    recipientIds: recipientIds.value,
  };
  try {
    const saved = await emailSystem.saveDraft({ ...fields, status: "draft" });
    await emailSystem.sendEmail({ ...fields, visibility: "private", emailId: saved.email.id });
    toast.success(`Reminder sent to ${memberWords(n)}`);
    open.value = false;
    emit("sent", n);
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
        <AppGroupedField
          label="To"
          :value="loading ? 'Counting…' : blocked ? audienceWords : `${audienceWords} · ${memberWords(count)}`"
          data-testid="meeting-reminder-to"
        />
      </AppGroupedList>
      <p v-if="blocked" role="alert" class="type-meta t-text-muted" data-testid="meeting-reminder-blocked">
        Sending email needs the Communications area. Ask an admin to send this reminder.
      </p>

      <template v-else>
        <div class="space-y-1.5">
          <Label for="meeting-reminder-subject">Subject</Label>
          <AppInput id="meeting-reminder-subject" v-model="subject" maxlength="150" data-testid="meeting-reminder-subject" />
        </div>
        <div class="space-y-1.5">
          <Label for="meeting-reminder-message">Message</Label>
          <AppTextarea id="meeting-reminder-message" v-model="message" rows="7" data-testid="meeting-reminder-message" />
          <p class="type-meta t-text-muted">Each member with an email in this meeting's audience gets this.</p>
        </div>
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
