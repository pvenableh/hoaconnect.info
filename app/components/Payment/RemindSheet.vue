<!--
  PaymentRemindSheet — remind households that owe (docs/plan-ux-rollout.md
  W10.1, 2.9 "Money"). A medium sheet: who it reaches (the count, and their
  names with what each owes), the subject and the message as they will read,
  and Send, which asks a confirm that names the household count before
  anything goes out. Never on a swipe.

  It sends a plain email to the chosen members through the composer's routes
  (`/api/email/save`, `/api/email/send` via useEmailSystem), as the phone
  notice does: no new sending path, and nothing about money is written. A
  household with no member on its charges cannot be reached and is named.
-->
<script setup lang="ts">
import { toast } from "vue-sonner";
import { dollars, householdWords, remindConfirm, type Household } from "#core/shared/money/who-paid";

const props = defineProps<{
  orgId: string | null;
  households: readonly Household[];
  communityName?: string | null;
  /** The resident Payments link put in the message. */
  payLink?: string | null;
}>();
const open = defineModel<boolean>("open", { default: false });
const emit = defineEmits<{ sent: [count: number] }>();

const emailSystem = useEmailSystem();
const { confirm } = useConfirm();

const reachable = computed(() => props.households.filter((h) => !!h.memberId));
const unreachable = computed(() => props.households.filter((h) => !h.memberId));
const count = computed(() => reachable.value.length);

const subject = ref("");
const message = ref("");
const busy = ref(false);
const problem = ref<string | null>(null);

const defaultMessage = () =>
  [
    `This is a friendly reminder from ${props.communityName || "your community"} that your account has a balance due.`,
    `Open Payments to see what is owed and pay${props.payLink ? `: ${props.payLink}` : "."}`,
    "If you have already paid, thank you, and please ignore this note.",
  ].join("\n\n");

watch(
  open,
  (isOpen) => {
    if (!isOpen) return;
    subject.value = "A reminder: your balance is due";
    message.value = defaultMessage();
    problem.value = null;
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
  if (busy.value || !props.orgId) return;
  if (!subject.value.trim()) return void (problem.value = "Add a subject");
  if (!message.value.trim()) return void (problem.value = "Write the reminder");
  if (!count.value) return void (problem.value = "None of these households can be reached by email");
  problem.value = null;
  const n = count.value;
  if (!(await confirm(remindConfirm(n)))) return;
  busy.value = true;
  const recipientIds = [...new Set(reachable.value.map((h) => h.memberId!))];
  const fields = {
    organizationId: props.orgId,
    subject: subject.value.trim(),
    content: html(),
    emailType: "basic" as const,
    emailClass: "essential" as const,
    contentMode: "visual" as const,
    includeBoardFooter: true,
    recipientFilter: "custom" as const,
    recipientIds,
  };
  try {
    const saved = await emailSystem.saveDraft({ ...fields, status: "draft" });
    await emailSystem.sendEmail({ ...fields, visibility: "private", emailId: saved.email.id });
    toast.success(`Reminder sent to ${householdWords(n)}`);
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
  <AppBottomSheet v-model:open="open" :title="count === 1 ? 'Remind 1 household' : `Remind ${count} households`" :detents="['medium', 'large']">
    <form class="space-y-4" novalidate data-testid="remind-sheet" @submit.prevent="send">
      <AppGroupedList as="ul" aria-label="Who it reaches" data-testid="remind-to">
        <li v-for="h in reachable" :key="h.key">
          <AppGroupedRow :title="h.name" :meta="h.unit || undefined" :trailing="dollars(h.owed)" />
        </li>
      </AppGroupedList>
      <p v-if="unreachable.length" class="type-meta t-text-muted" data-testid="remind-unreachable">
        {{ householdWords(unreachable.length) }} can't be reached: no member is named on {{ unreachable.length === 1 ? "its" : "their" }} charges
        ({{ unreachable.map((h) => h.name).join(", ") }}).
      </p>

      <div class="space-y-1.5">
        <Label for="remind-subject">Subject</Label>
        <AppInput id="remind-subject" v-model="subject" maxlength="150" data-testid="remind-subject" />
      </div>
      <div class="space-y-1.5">
        <Label for="remind-message">Message</Label>
        <AppTextarea id="remind-message" v-model="message" rows="6" data-testid="remind-message" />
        <p class="type-meta t-text-muted">Each household gets this by email. It doesn't say what they owe; Payments shows them.</p>
      </div>

      <p v-if="problem" role="alert" class="text-sm text-destructive" data-testid="remind-problem">{{ problem }}</p>

      <div class="flex justify-end gap-2">
        <AppButton type="button" variant="outline" class="rounded-md" @click="open = false">Cancel</AppButton>
        <AppButton type="submit" class="rounded-md" :disabled="busy || !count" data-testid="remind-send">
          <Icon v-if="busy" name="lucide:loader-2" class="w-4 h-4 mr-1.5 animate-spin" />
          Send Reminder
        </AppButton>
      </div>
    </form>
  </AppBottomSheet>
</template>
