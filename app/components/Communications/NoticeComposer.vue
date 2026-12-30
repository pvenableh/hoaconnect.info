<!--
  CommunicationsNoticeComposer — the plain notice (docs/plan-ux-rollout.md W9.1,
  decision D8). To (an audience sheet: All members, Owners, Tenants, or chosen
  people), Subject, Body (the editor's plain toolbar), one attachment row, and
  Send now · Schedule · Save draft. It sends a plain, branded email through the
  same routes as the desk composer (`/api/email/save`, `/api/email/send`); it
  adds no sending path. Send and Schedule end in a confirm that names the
  recipient count; a schedule in the past is refused in the sheet.

  The page that mounts it (EmailComposePage) passes the members it already
  read, so the composer makes no read of its own.

  A draft opened from the list carries presence ("Dana is editing this too")
  once its words change, and the save-time check on save, schedule and send
  (docs/spec-presence.md); "Review theirs" emits `reload` for the page to reread.
-->
<script setup lang="ts">
import { toast } from "vue-sonner";
import type { HoaEmail, HoaMember, DirectusFile } from "#core/types/directus";
import { standingFor } from "#core/shared/members/residency";
import { isEmailClass, canBeEssential, defaultEmailClass, type EmailClass } from "#core/shared/email/email-class";
import type { EmailType } from "#core/app/composables/useEmailSystem";
import { useSendOnce } from "#core/app/composables/useSendOnce";
import {
  NOTICE_PRESETS,
  NOTICE_PRESET_LABEL,
  NOTICE_PROBLEM,
  audienceSummary,
  isNoticePreset,
  noticeProblem,
  noticeRecipients,
  presetCounts,
  scheduleConfirm,
  scheduleTime,
  sendConfirm,
  type NoticeAudience,
  type NoticeMember,
  type NoticePreset,
} from "#core/shared/email/notice";
import { failureReason } from "#core/shared/failure-reason";
import { CC_TOKEN_BOARD, CC_TOKEN_PROPERTY_MANAGER, ccEntryLabel, isValidEmail } from "#core/shared/email/cc";

const props = defineProps<{
  orgId: string | null;
  /** The community's members with an email; null while they load. */
  members: HoaMember[] | null;
  /** The plain draft being edited, as `/api/email/:id` returns it. */
  email?: HoaEmail | null;
  emailId?: string;
  /** A preset from the Audience page's links. */
  audience?: NoticePreset;
}>();
const emit = defineEmits<{ reload: [] }>();

const emailSystem = useEmailSystem();
const orgStorage = useOrgStorage();
const comms = useCommsBase();
const { navigateToOrg } = useOrgNavigation();
const { confirm } = useConfirm();

const subject = ref("");
const body = ref("");
const audience = ref<NoticeAudience>(props.audience ?? "all");
const chosen = ref<string[]>([]);
// A plain notice is a basic, community email unless the draft said otherwise.
const emailType = ref<EmailType>("basic");
const emailClass = ref<EmailClass>("community");
const attachments = ref<{ id: string; filename: string }[]>([]);
// CC and BCC are set at the desk too; they are kept, shown and saved here so a save never clears them.
const copies = reactive<{ cc: string[]; bcc: string[] }>({ cc: [], bcc: [] });
const newCopy = reactive<{ cc: string; bcc: string }>({ cc: "", bcc: "" });
const copyFields = [
  { key: "cc", label: "CC" },
  { key: "bcc", label: "BCC" },
] as const;
const savedId = ref<string | undefined>(props.emailId);

watch(
  () => props.email,
  (email) => {
    if (!email) return;
    const e = email as HoaEmail & Record<string, any>;
    subject.value = e.subject || "";
    body.value = e.content || "";
    emailType.value = (e.email_type as EmailType) || "basic";
    emailClass.value = isEmailClass(e.email_class) && canBeEssential(emailType.value) ? e.email_class : defaultEmailClass(emailType.value);
    if (e.recipient_filter === "custom") {
      audience.value = "custom";
      chosen.value = Array.isArray(e.recipient_ids) ? [...e.recipient_ids] : [];
    } else if (isNoticePreset(e.recipient_filter)) {
      audience.value = e.recipient_filter;
    }
    copies.cc = Array.isArray(e.cc) ? [...e.cc] : [];
    copies.bcc = Array.isArray(e.bcc) ? [...e.bcc] : [];
    attachments.value = (Array.isArray(e.attachments) ? e.attachments : [])
      .map((a: any) => a?.directus_files_id)
      .filter((f: any) => f && typeof f === "object" && f.id)
      .map((f: DirectusFile) => ({ id: f.id, filename: f.filename_download || f.title || "Attachment" }));
  },
  { immediate: true }
);

// ── Someone else on this draft ────────────────────────────────────────────
const typed = () =>
  JSON.stringify([subject.value, body.value, audience.value, chosen.value, attachments.value.map((a) => a.id), copies.cc, copies.bcc]);
const loaded = ref<string | null>(null);
watch(
  () => props.email,
  (e) => e && nextTick(() => (loaded.value = typed())),
  { immediate: true }
);
const editingDraft = computed(() => !!props.emailId && loaded.value != null && typed() !== loaded.value);
const { others: editors } = useEditingPresence(
  "hoa_emails",
  () => props.emailId ?? null,
  editingDraft,
  () => props.orgId
);
const guard = useSaveGuard({ reload: () => emit("reload"), mine: () => `${subject.value}\n\n${body.value}` });
watch(
  () => (props.email as any)?.date_updated,
  (d) => (guard.stamp.value = d ?? null),
  { immediate: true }
);
/** A draft opened from the list goes through the check; one started here has nothing to miss. */
const guarded = <R,>(run: (expect: { date_updated: string | null } | undefined) => Promise<R>): Promise<R | undefined> =>
  props.emailId ? guard.save(run) : run(undefined);

// ── Who gets it ────────────────────────────────────────────────────────────
const loading = computed(() => props.members === null);
const people = computed(() => props.members ?? []);
const counted = computed<NoticeMember[]>(() => people.value.map((m) => ({ id: m.id, standing: standingFor(m as any) })));
const counts = computed(() => presetCounts(counted.value));
const recipientIds = computed(() => noticeRecipients(counted.value, audience.value, chosen.value));
const recipientCount = computed(() => recipientIds.value.length);
const toSummary = computed(() => (loading.value ? "Loading members…" : audienceSummary(audience.value, recipientCount.value)));

const audienceOpen = ref(false);
const peopleQuery = ref("");
const nameOf = (m: HoaMember) => [m.first_name, m.last_name].filter(Boolean).join(" ") || m.email || "Member";
const matchingPeople = computed(() => {
  const q = peopleQuery.value.trim().toLowerCase();
  const list = [...people.value].sort((a, b) => nameOf(a).localeCompare(nameOf(b)));
  if (!q) return list;
  return list.filter((m) => `${nameOf(m)} ${m.email ?? ""}`.toLowerCase().includes(q));
});
const pickPreset = (preset: NoticePreset) => {
  audience.value = preset;
  audienceOpen.value = false;
};
const choosePeople = () => {
  if (audience.value !== "custom") chosen.value = [];
  audience.value = "custom";
};
const toggleChosen = (id: string) => {
  const i = chosen.value.indexOf(id);
  if (i > -1) chosen.value.splice(i, 1);
  else chosen.value.push(id);
};

// ── CC and BCC ─────────────────────────────────────────────────────────────
const toggleCopyGroup = (field: "cc" | "bcc", token: string) => {
  const i = copies[field].indexOf(token);
  if (i > -1) copies[field].splice(i, 1);
  else copies[field].push(token);
};
const removeCopy = (field: "cc" | "bcc", value: string) => {
  copies[field] = copies[field].filter((v) => v !== value);
};
const addCopy = (field: "cc" | "bcc") => {
  const value = newCopy[field].trim().toLowerCase();
  if (!value) return;
  if (!isValidEmail(value)) {
    toast.error("Enter a valid email address");
    return;
  }
  if (!copies[field].includes(value)) copies[field].push(value);
  newCopy[field] = "";
};

// ── Attachment ─────────────────────────────────────────────────────────────
const fileInput = ref<HTMLInputElement | null>(null);
const uploadSaving = useSaving();
const attach = async (event: Event) => {
  const input = event.target as HTMLInputElement;
  const file = input.files?.[0];
  if (!file) return;
  await uploadSaving.run(async () => {
    try {
      const result = await orgStorage.upload(file, { title: file.name, source: "email" });
      if (result && typeof result === "object" && "id" in result) {
        const f = result as DirectusFile;
        attachments.value.push({ id: f.id, filename: f.filename_download || file.name });
      }
    } catch {
      toast.error("That file didn't upload. Try again.");
    } finally {
      input.value = "";
    }
  });
};
const removeAttachment = (id: string) => {
  attachments.value = attachments.value.filter((a) => a.id !== id);
};

// ── Save, schedule, send ──────────────────────────────────────────────────
const saving = useSaving();
// The schedule sheet holds itself open while its notice is being written.
const sheetSaving = useSaving();
const problem = ref<string | null>(null);
// Send stays off after a send, and after a failure that may have sent; so do Schedule
// (it would send again) and Save draft.
const sendOnce = useSendOnce();
const sendLocked = computed(() => !!sendOnce.locked.value);

const targeting = () =>
  audience.value === "custom"
    ? { recipientFilter: "custom" as const, recipientIds: [...chosen.value] }
    : { recipientFilter: audience.value, recipientIds: undefined };

const saveFields = () => ({
  organizationId: props.orgId!,
  subject: subject.value.trim(),
  content: body.value,
  emailType: emailType.value,
  emailClass: emailClass.value,
  contentMode: "visual" as const,
  includeBoardFooter: true,
  attachmentIds: attachments.value.length ? attachments.value.map((a) => a.id) : undefined,
  cc: copies.cc.length ? [...copies.cc] : undefined,
  bcc: copies.bcc.length ? [...copies.bcc] : undefined,
  ...targeting(),
});

const check = (action: "send" | "schedule" | "draft") => {
  const p = noticeProblem({ subject: subject.value, body: body.value, recipients: recipientCount.value }, action);
  problem.value = p ? NOTICE_PROBLEM[p] : null;
  if (p === "recipients") audienceOpen.value = true;
  return !p && !!props.orgId;
};

async function saveDraft() {
  if (sendLocked.value) return;
  if (!check("draft")) return;
  await saving.run("draft", async () => {
    try {
      const res = await guarded((expect) =>
        emailSystem.saveDraft({ ...saveFields(), emailId: savedId.value, status: "draft", ...(expect ? { expect } : {}) })
      );
      if (!res) return;
      savedId.value = res.email.id;
      toast.success("Draft saved");
      navigateToOrg(comms.path("?tab=drafts"));
    } catch (error: any) {
      toast.error(failureReason(error, "The draft didn't save"));
    }
  });
}

async function send() {
  if (sendLocked.value) return;
  if (!check("send")) return;
  const count = recipientCount.value;
  if (!(await confirm(sendConfirm(count, subject.value)))) return;
  await saving.run("send", async () => {
    try {
      if (!savedId.value) {
        const saved = await emailSystem.saveDraft({ ...saveFields(), status: "draft" });
        savedId.value = saved.email.id;
      }
      const result = await sendOnce.attempt(() =>
        guarded((expect) =>
          emailSystem.sendEmail({
            ...saveFields(),
            recipientIds: recipientIds.value,
            visibility: "private",
            emailId: savedId.value,
            ...(expect ? { expect } : {}),
          })
        )
      );
      if (!result) return;
      if (result.queued && result.phase !== "done") {
        toast.success(`Sending to ${count} ${count === 1 ? "member" : "members"}`);
        navigateToOrg(comms.path(`/${result.emailId}`));
        return;
      }
      const sent = result.progress?.sent ?? result.stats.delivered;
      const failed = result.progress?.failed ?? result.stats.failed;
      if (failed > 0) toast.warning(`Sent with ${failed} failed. ${sent} of ${result.stats.total} accepted.`);
      else toast.success(`Sent to ${sent} ${sent === 1 ? "member" : "members"}`);
      navigateToOrg(comms.path());
    } catch (error: any) {
      toast.error(failureReason(error, "The notice didn't send"));
    }
  });
}

// The schedule sheet: a date and time, refused when it is not ahead of now.
const scheduleOpen = ref(false);
const scheduleAt = ref("");
const scheduleError = ref<string | null>(null);
const openSchedule = () => {
  if (!check("schedule")) return;
  scheduleError.value = null;
  scheduleOpen.value = true;
};
async function schedule() {
  if (sendLocked.value) return;
  const when = scheduleTime(scheduleAt.value, Date.now());
  if ("reason" in when) {
    scheduleError.value = when.reason;
    return;
  }
  scheduleError.value = null;
  if (!check("schedule")) return;
  if (!(await confirm(scheduleConfirm(recipientCount.value, when.at)))) return;
  await sheetSaving.run(async () => {
    try {
      const done = await guarded((expect) =>
        emailSystem.saveDraft({
          ...saveFields(),
          emailId: savedId.value,
          status: "scheduled",
          scheduledAt: when.at.toISOString(),
          recurrenceRule: "none",
          ...(expect ? { expect } : {}),
        })
      );
      scheduleOpen.value = false;
      if (!done) return;
      toast.success(`Scheduled for ${when.at.toLocaleString()}`);
      navigateToOrg(comms.path("?tab=scheduled"));
    } catch (error: any) {
      toast.error(failureReason(error, "The notice didn't schedule"));
    }
  });
}

const cancel = () => navigateToOrg(comms.path());

defineExpose({ send, schedule, saveDraft });
</script>

<template>
  <div :ref="saving.root" class="notice-composer space-y-4" data-testid="notice-composer">
    <AppGroupedList>
      <AppGroupedRow title="To" :meta="toSummary" button data-testid="notice-to" @click="audienceOpen = true" />
    </AppGroupedList>

    <div class="space-y-1.5">
      <Label for="notice-subject">Subject</Label>
      <AppInput id="notice-subject" v-model="subject" placeholder="Water off Tuesday 9–11 am" data-testid="notice-subject" />
    </div>

    <div class="space-y-1.5">
      <Label>Notice</Label>
      <TiptapEditor v-model="body" plain placeholder="Write the notice…" />
    </div>

    <AppGroupedList>
      <div v-for="a in attachments" :key="a.id" class="flex items-center gap-2 pr-3" data-testid="notice-attachment">
        <AppGroupedRow :title="a.filename" icon="lucide:paperclip" class="min-w-0 flex-1" />
        <AppButton variant="ghost" size="icon-sm" :aria-label="`Remove ${a.filename}`" @click="removeAttachment(a.id)">
          <Icon name="lucide:x" />
        </AppButton>
      </div>
      <AppGroupedRow
        :title="uploadSaving.is() ? 'Uploading…' : 'Attach a file'"
        icon="lucide:paperclip"
        accent
        button
        :disabled="uploadSaving.is()"
        @click="fileInput?.click()"
      />
    </AppGroupedList>
    <input ref="fileInput" type="file" class="hidden" data-testid="notice-file" @change="attach" />

    <div v-for="f in copyFields" :key="f.key" class="space-y-2" :data-testid="`notice-${f.key}`">
      <Label>{{ f.label }}</Label>
      <div class="flex gap-2">
        <AppButton
          v-for="g in [CC_TOKEN_BOARD, CC_TOKEN_PROPERTY_MANAGER]"
          :key="g"
          type="button"
          size="sm"
          :variant="copies[f.key].includes(g) ? 'default' : 'outline'"
          :aria-pressed="copies[f.key].includes(g)"
          @click="toggleCopyGroup(f.key, g)"
        >
          {{ ccEntryLabel(g) }}
        </AppButton>
      </div>
      <div v-if="copies[f.key].length" class="flex flex-wrap gap-1.5">
        <span
          v-for="entry in copies[f.key].filter((v) => v !== CC_TOKEN_BOARD && v !== CC_TOKEN_PROPERTY_MANAGER)"
          :key="entry"
          class="type-meta inline-flex items-center gap-1"
        >
          {{ entry }}
          <AppButton
            variant="ghost"
            size="icon-sm"
            :aria-label="`Remove ${entry}`"
            data-testid="notice-copy-remove"
            @click="removeCopy(f.key, entry)"
          >
            <Icon name="lucide:x" />
          </AppButton>
        </span>
      </div>
      <div class="flex gap-2">
        <AppInput
          v-model="newCopy[f.key]"
          type="email"
          placeholder="name@example.com"
          :aria-label="`Add to ${f.label}`"
          :data-testid="`notice-${f.key}-input`"
          @keydown.enter.prevent="addCopy(f.key)"
        />
        <AppButton type="button" variant="outline" :data-testid="`notice-${f.key}-add`" @click="addCopy(f.key)">Add</AppButton>
      </div>
    </div>

    <p v-if="problem" class="type-meta text-destructive" role="alert" data-testid="notice-problem">{{ problem }}</p>

    <div class="notice-composer__actions">
      <AppButton
        class="w-full"
        :saving="saving.is('send')"
        saving-label="Sending…"
        :disabled="loading || sendLocked"
        data-testid="notice-send"
        @click="send"
      >
        <Icon name="lucide:send" />
        Send now
      </AppButton>
      <CommunicationsSendUnclear v-if="sendOnce.locked.value === 'unclear'" :email-id="savedId" />
      <div class="grid grid-cols-2 gap-2">
        <AppButton variant="outline" :disabled="loading || sendLocked" data-testid="notice-schedule" @click="openSchedule">
          <Icon name="lucide:clock" />
          Schedule
        </AppButton>
        <AppButton variant="outline" :saving="saving.is('draft')" :disabled="sendLocked" data-testid="notice-draft" @click="saveDraft">
          Save draft
        </AppButton>
      </div>
      <AppEditingPresence :others="editors" />
      <AppButton variant="ghost" class="w-full" @click="cancel">Cancel</AppButton>
    </div>

    <!-- Who gets it -->
    <AppBottomSheet v-model:open="audienceOpen" title="Send to" :dirty="false" close-button>
      <AppGroupedList as="ul">
        <li v-for="p in NOTICE_PRESETS" :key="p">
          <AppGroupedRow
            :title="NOTICE_PRESET_LABEL[p]"
            :trailing="String(counts[p])"
            button
            :aria-pressed="audience === p"
            :data-testid="`notice-preset-${p}`"
            @click="pickPreset(p)"
          >
            <template #trailing>
              <Icon v-if="audience === p" name="lucide:check" class="size-4 t-text-accent" />
            </template>
          </AppGroupedRow>
        </li>
        <li>
          <AppGroupedRow
            title="Choose people"
            :trailing="audience === 'custom' ? String(chosen.length) : undefined"
            button
            :aria-pressed="audience === 'custom'"
            data-testid="notice-preset-custom"
            @click="choosePeople"
          />
        </li>
      </AppGroupedList>
      <div v-if="audience === 'custom'" class="mt-4 space-y-2">
        <AppInput v-model="peopleQuery" type="search" placeholder="Search members" aria-label="Search members" />
        <AppGroupedList as="ul" :empty="!matchingPeople.length" empty-title="No one matches">
          <li v-for="m in matchingPeople" :key="m.id">
            <AppGroupedRow
              :title="nameOf(m)"
              :meta="m.email || undefined"
              button
              :aria-pressed="chosen.includes(m.id)"
              data-testid="notice-person"
              @click="toggleChosen(m.id)"
            >
              <template #trailing>
                <Icon v-if="chosen.includes(m.id)" name="lucide:check" class="size-4 t-text-accent" />
              </template>
            </AppGroupedRow>
          </li>
        </AppGroupedList>
      </div>
      <template #footer>
        <AppButton class="w-full" @click="audienceOpen = false">Done</AppButton>
      </template>
    </AppBottomSheet>

    <!-- When -->
    <AppBottomSheet v-model:open="scheduleOpen" title="Schedule" :description="toSummary" :detents="['medium']">
      <div :ref="sheetSaving.root" class="space-y-1.5">
        <Label for="notice-when">Send on</Label>
        <DateTimeInput id="notice-when" v-model="scheduleAt" data-testid="notice-when" />
        <p v-if="scheduleError" class="type-meta text-destructive" role="alert" data-testid="notice-schedule-error">
          {{ scheduleError }}
        </p>
      </div>
      <template #footer>
        <AppButton variant="outline" @click="scheduleOpen = false">Cancel</AppButton>
        <AppButton :saving="sheetSaving.is()" saving-label="Scheduling…" data-testid="notice-schedule-confirm" @click="schedule"
          >Schedule</AppButton
        >
      </template>
    </AppBottomSheet>
  </div>
</template>

<style scoped>
.notice-composer__actions {
  display: grid;
  gap: 0.5rem;
}
</style>
