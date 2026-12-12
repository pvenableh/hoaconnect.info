<!--
  Organization › Reminders in the settings shape (docs/plan-ux-rollout.md
  W12.1, 2.9 Settings): grouped inset rows. The send time, each reminder and
  the email preview open a sheet; "Check the next 24 hours" runs from its row.
  Each sheet opens on what is on file and its Save writes the same reminders
  PUT as before, so a cancelled edit never rides along. Turning a reminder on
  still approves its wording, as it did.
-->
<template>
  <div class="space-y-6 max-w-2xl" data-testid="reminders-settings">
    <p class="type-meta px-4">
      Reminders reach residents in your community's name, so every one is off until you turn it on. Turning one on approves
      its wording; each send after that is not a new approval.
    </p>

    <section class="space-y-2" aria-labelledby="reminders-when">
      <h2 id="reminders-when" class="type-meta px-4">When reminders go out</h2>
      <AppGroupedList as="ul">
        <li>
          <AppGroupedRow button icon="lucide:clock" title="Send time" :meta="clockSummary" data-testid="reminders-row-clock" @click="open('clock')" />
        </li>
      </AppGroupedList>
    </section>

    <section class="space-y-2" aria-labelledby="reminders-rules">
      <h2 id="reminders-rules" class="type-meta px-4">Reminders</h2>
      <AppGroupedList as="ul">
        <li v-for="rule in REMINDER_RULES" :key="rule" :data-testid="`reminder-rule-${rule}`">
          <AppGroupedRow
            button
            :title="RULE_LABELS[rule]"
            :meta="ruleSummary(rule)"
            :status="saved.rules[rule].enabled ? 'ok' : 'neutral'"
            :status-label="saved.rules[rule].enabled ? 'On' : 'Off'"
            :trailing="saved.rules[rule].enabled ? 'On' : 'Off'"
            :data-testid="`reminders-row-${rule}`"
            @click="open(rule)"
          />
        </li>
      </AppGroupedList>
    </section>

    <section class="space-y-2" aria-labelledby="reminders-try">
      <h2 id="reminders-try" class="type-meta px-4">See it, and try it</h2>
      <AppGroupedList as="ul">
        <li>
          <AppGroupedRow
            button
            icon="lucide:eye"
            title="Preview an email"
            meta="Each reminder in your branding; send one to yourself"
            data-testid="reminders-row-preview"
            @click="open('preview')"
          />
        </li>
        <li data-testid="reminders-dry-run">
          <AppGroupedRow
            button
            icon="lucide:calendar-clock"
            title="Check the next 24 hours"
            :meta="dryRunning ? 'Checking…' : 'What the saved settings would send. Nothing is sent.'"
            data-testid="reminders-dry-run-button"
            :disabled="dryRunning"
            @click="runDry"
          />
        </li>
      </AppGroupedList>
    </section>

    <!-- One sheet, its body by row. -->
    <AppBottomSheet
      :open="sheet !== null"
      :title="sheetTitle"
      :size="sheet === 'preview' ? 'lg' : 'md'"
      @update:open="(v: boolean) => { if (!v) sheet = null; }"
    >
      <form v-if="sheet && sheet !== 'preview' && sheet !== 'dry'" id="reminders-form" class="space-y-5" @submit.prevent="save">
        <template v-if="sheet === 'clock'">
          <div class="space-y-1.5">
            <Label for="reminderSendHour">Send day-based reminders at</Label>
            <select id="reminderSendHour" v-model.number="form.send_hour" class="w-full px-3 py-2 border rounded-md bg-background text-sm">
              <option v-for="h in HOURS" :key="h" :value="h">{{ hourLabel(h) }}</option>
            </select>
            <p class="text-xs text-muted-foreground">Nothing goes out before this hour or after 9 pm, your community's time.</p>
          </div>
          <div class="space-y-1.5">
            <Label for="reminderTimezone">Community time zone</Label>
            <select id="reminderTimezone" v-model="form.timezone" class="w-full px-3 py-2 border rounded-md bg-background text-sm">
              <option v-for="z in zones" :key="z.value" :value="z.value">{{ z.label }}</option>
            </select>
            <p class="text-xs text-muted-foreground">
              "Due tomorrow" means your tomorrow. The notification digest uses it too. Someone who set their own zone in
              Account reads a meeting's or vote's time on it.
            </p>
          </div>
        </template>

        <template v-else-if="rule">
          <div class="flex items-start justify-between gap-4">
            <div class="space-y-1">
              <p class="type-card">Send this reminder</p>
              <p class="type-meta">{{ RULE_GUIDE[rule].summary }}</p>
              <p v-if="approvalNote(rule)" class="text-xs text-muted-foreground">{{ approvalNote(rule) }}</p>
            </div>
            <AppSwitch
              v-model="form.rules[rule].enabled"
              :disabled="saving"
              :aria-label="`${RULE_LABELS[rule]} reminders`"
              :data-testid="`reminder-toggle-${rule}`"
            />
          </div>

          <fieldset class="space-y-2">
            <legend class="text-sm font-medium">Send</legend>
            <label v-for="(label, stage) in RULE_GUIDE[rule].stages" :key="stage" class="flex items-center gap-2 text-sm">
              <Checkbox v-model="form.rules[rule].stages[stage]" :disabled="saving" />
              {{ label }}
            </label>
          </fieldset>

          <div v-if="RULE_GUIDE[rule].daysLabel" class="space-y-1.5 max-w-xs">
            <Label :for="`reminderDays-${rule}`">{{ RULE_GUIDE[rule].daysLabel }}</Label>
            <AppInput :id="`reminderDays-${rule}`" v-model="form.rules[rule].days" type="number" min="1" max="60" inputmode="numeric" />
          </div>

          <label v-if="rule === 'dues'" class="flex items-center gap-2 text-sm">
            <Checkbox v-model="form.rules.dues.tenants" :disabled="saving" />
            Include tenants (the billed member and owners are always included)
          </label>

          <details class="group">
            <summary class="cursor-pointer text-sm font-medium">Use your own wording</summary>
            <div class="space-y-3 pt-3">
              <div class="space-y-1.5">
                <Label :for="`reminderSubject-${rule}`">Subject</Label>
                <AppInput :id="`reminderSubject-${rule}`" v-model="form.rules[rule].subject" maxlength="300" placeholder="Leave empty for the standard subject" />
              </div>
              <div class="space-y-1.5">
                <Label :for="`reminderIntro-${rule}`">First sentence</Label>
                <AppInput :id="`reminderIntro-${rule}`" v-model="form.rules[rule].intro" maxlength="300" placeholder="Leave empty for the standard sentence" />
              </div>
              <p class="text-xs text-muted-foreground">
                Fill in details with
                <code v-for="t in RULE_GUIDE[rule].tokens" :key="t" class="mx-0.5 rounded bg-muted px-1">{{ tokenText(t) }}</code>.
                Changing the wording of a reminder that is on asks for your approval again when you save.
              </p>
            </div>
          </details>
        </template>
      </form>

      <div v-else-if="sheet === 'preview'" class="space-y-3">
        <div class="flex flex-wrap items-center justify-between gap-3">
          <div class="flex items-center gap-2">
            <Label for="reminderPreviewTemplate">Email</Label>
            <select id="reminderPreviewTemplate" v-model="previewTemplate" class="px-3 py-1.5 border rounded-md bg-background text-sm">
              <option v-for="t in TEMPLATES" :key="t.value" :value="t.value">{{ t.label }}</option>
            </select>
          </div>
          <AppButton type="button" variant="outline" :disabled="sendingTest" data-testid="reminders-send-test" @click="sendTest">
            <Icon v-if="sendingTest" name="lucide:loader-2" class="mr-2 h-4 w-4 animate-spin" />
            <Icon v-else name="lucide:send" class="mr-2 h-4 w-4" />
            Send me a test
          </AppButton>
        </div>
        <!-- allow-color-literal: the email's own canvas. Mail clients show it on
             white in every theme, so the frame must not turn dark around it. -->
        <div class="relative rounded-lg border overflow-hidden bg-white">
          <iframe :src="previewSrc" sandbox="" title="Reminder email preview" data-testid="reminders-email-preview" class="w-full h-[60vh]" />
        </div>
      </div>

      <div v-else-if="sheet === 'dry' && dry" class="space-y-2" aria-live="polite">
        <p class="text-base font-medium" data-testid="reminders-dry-headline">{{ dry.headline }}</p>
        <AppGroupedList v-if="dry.notifications.length" as="ul">
          <li v-for="(n, i) in dry.notifications" :key="i">
            <AppGroupedRow :title="n.subject" :trailing="`${n.recipients} ${n.recipients === 1 ? 'person' : 'people'}`" />
          </li>
        </AppGroupedList>
        <p v-if="dry.total > dry.notifications.length" class="text-xs text-muted-foreground">
          …and {{ dry.total - dry.notifications.length }} more.
        </p>
        <p v-for="u in dry.unreachable" :key="`u-${u.rule}`" class="text-sm text-muted-foreground">
          <span class="font-medium">{{ u.label }}:</span> {{ u.text }}
        </p>
        <p v-for="o in dry.off" :key="`o-${o.rule}`" class="text-sm text-muted-foreground">
          <span class="font-medium">{{ o.label }} (off):</span> {{ o.text }}
        </p>
        <p class="text-xs text-muted-foreground">Uses the saved settings. Nothing is sent. Checked at {{ dry.localTime }} {{ zoneName }}.</p>
      </div>

      <template v-if="sheet && sheet !== 'preview' && sheet !== 'dry'" #footer>
        <AppButton type="button" variant="ghost" @click="sheet = null">Cancel</AppButton>
        <AppButton type="submit" form="reminders-form" :disabled="saving || !hasChanges" data-testid="reminders-save">
          <Icon v-if="saving" name="lucide:loader-2" class="mr-2 h-4 w-4 animate-spin" />
          {{ saving ? "Saving…" : "Save" }}
        </AppButton>
      </template>
    </AppBottomSheet>
  </div>
</template>

<script setup lang="ts">
import type { HoaOrganization, BlockSetting } from "#core/types/directus";
import { toast } from "vue-sonner";
import { RULE_GUIDE, RULES_WITH_DAYS, type DryRunSummary } from "#core/shared/reminders/admin";
import {
  DEFAULT_SEND_HOUR,
  REMINDER_RULES,
  RULE_LABELS,
  RULE_STAGES,
  SEND_HOUR_MAX,
  SEND_HOUR_MIN,
  resolveReminderSettings,
  obj,
  type ReminderRule,
} from "#core/shared/reminders/settings";
import { DEFAULT_ORG_TIMEZONE, US_TIME_ZONES, orgTimeZone } from "#core/shared/org-timezone";

const props = defineProps<{
  organization: HoaOrganization;
  settings: BlockSetting | null;
}>();

const emit = defineEmits<{
  updated: [payload: { reminders: Record<string, any>; timezone: string }];
}>();

const HOURS = Array.from({ length: SEND_HOUR_MAX - SEND_HOUR_MIN + 1 }, (_, i) => SEND_HOUR_MIN + i);
const hourLabel = (h: number) => `${h % 12 === 0 ? 12 : h % 12}:00 ${h < 12 ? "am" : "pm"}`;
const tokenText = (t: string) => `{{${t}}}`;

const TEMPLATES = [
  { value: "reminder-dues", label: "Dues" },
  { value: "reminder-meeting", label: "Meeting" },
  { value: "reminder-violation", label: "Violation" },
  { value: "reminder-poll", label: "Poll" },
] as const;

// ── The form, built from the saved settings ─────────────────────────────────

interface RuleForm {
  enabled: boolean;
  stages: Record<string, boolean>;
  days: number | string;
  tenants: boolean;
  subject: string;
  intro: string;
}
interface Form {
  send_hour: number;
  timezone: string;
  rules: Record<ReminderRule, RuleForm>;
}

const savedTimezone = () => orgTimeZone(props.organization as { timezone?: string | null });

function fromSaved(): Form {
  const r = resolveReminderSettings(props.settings?.reminders);
  return {
    send_hour: r.sendHour,
    timezone: savedTimezone(),
    rules: Object.fromEntries(
      REMINDER_RULES.map((rule) => [
        rule,
        {
          enabled: r.rules[rule].enabled,
          stages: { ...r.rules[rule].stages },
          days: r.rules[rule].days,
          tenants: r.rules[rule].tenants,
          subject: r.rules[rule].copy?.subject ?? "",
          intro: r.rules[rule].copy?.intro ?? "",
        },
      ])
    ) as Record<ReminderRule, RuleForm>,
  };
}

// What is on file (the rows read it) and the open sheet's draft of it.
const saved = ref<Form>(fromSaved());
const form = ref<Form>(fromSaved());
const hasChanges = computed(() => JSON.stringify(form.value) !== JSON.stringify(saved.value));

function reset() {
  saved.value = fromSaved();
  form.value = fromSaved();
}

// ── Sheets ──────────────────────────────────────────────────────────────────

type SheetKey = "clock" | "preview" | "dry" | ReminderRule;
const sheet = ref<SheetKey | null>(null);
const rule = computed<ReminderRule | null>(() =>
  sheet.value && (REMINDER_RULES as readonly string[]).includes(sheet.value) ? (sheet.value as ReminderRule) : null
);
const sheetTitle = computed(() => {
  if (!sheet.value) return "";
  if (sheet.value === "clock") return "Send time";
  if (sheet.value === "preview") return "Preview an email";
  if (sheet.value === "dry") return "The next 24 hours";
  return RULE_LABELS[sheet.value as ReminderRule];
});
/** A sheet opens on what is on file, so a cancelled edit never rides along. */
function open(key: SheetKey) {
  form.value = JSON.parse(JSON.stringify(saved.value));
  sheet.value = key;
}

const clockSummary = computed(() => `${hourLabel(saved.value.send_hour)} · ${zoneLabel(saved.value.timezone)}`);
function ruleSummary(r: ReminderRule): string {
  const f = saved.value.rules[r];
  if (!f.enabled) return RULE_GUIDE[r].summary;
  const stages = Object.entries(RULE_GUIDE[r].stages).filter(([s]) => f.stages[s] !== false).map(([, label]) => label);
  return stages.length ? stages.join(" · ") : "No sends chosen";
}
// By value, not identity: the page re-reads the organization (and hands down a new object
// for the same settings) more than once while it loads, and that must not wipe an edit.
watch(() => JSON.stringify([props.settings?.reminders ?? null, (props.organization as any)?.timezone ?? null]), reset);

/** The saved zone, plus whatever the community already has if it isn't one of ours. */
const zones = computed(() => {
  const list: Array<{ value: string; label: string }> = US_TIME_ZONES.map((z) => ({ ...z }));
  const cur = savedTimezone();
  return list.some((z) => z.value === cur) ? list : [{ value: cur, label: cur }, ...list];
});
const zoneLabel = (v: string) => zones.value.find((z) => z.value === v)?.label ?? v;
const zoneName = computed(() => zoneLabel(saved.value.timezone));

function approvalNote(rule: ReminderRule): string {
  const saved = obj(obj(props.settings?.reminders)?.rules)?.[rule];
  const at = typeof saved?.approved_at === "string" ? new Date(saved.approved_at) : null;
  if (!saved?.enabled || !at || Number.isNaN(at.getTime())) return "";
  return `Approved ${at.toLocaleDateString(undefined, { month: "short", day: "numeric", year: "numeric" })}.`;
}

// ── Save ────────────────────────────────────────────────────────────────────

const saving = ref(false);

const patch = () => ({
  orgId: props.organization.id,
  send_hour: Number(form.value.send_hour) || DEFAULT_SEND_HOUR,
  timezone: form.value.timezone || DEFAULT_ORG_TIMEZONE,
  rules: Object.fromEntries(
    REMINDER_RULES.map((rule) => {
      const f = form.value.rules[rule];
      return [
        rule,
        {
          enabled: f.enabled,
          stages: Object.fromEntries(RULE_STAGES[rule].map((s) => [s, f.stages[s] !== false])),
          ...(RULES_WITH_DAYS.includes(rule) ? { days: Number(f.days) } : {}),
          ...(rule === "dues" ? { tenants: f.tenants } : {}),
          copy: { subject: f.subject, intro: f.intro },
        },
      ];
    })
  ),
});

async function save() {
  saving.value = true;
  try {
    const res = await $fetch<{ reminders: Record<string, any>; timezone: string }>("/api/org/reminders/settings", {
      method: "PUT",
      body: patch(),
    });
    emit("updated", { reminders: res.reminders, timezone: res.timezone });
    sheet.value = null;
  } catch (e: any) {
    toast.error(e?.data?.statusMessage || e?.statusMessage || "Couldn't save reminders");
  } finally {
    saving.value = false;
  }
}

// ── Preview, test, dry run ──────────────────────────────────────────────────

const previewTemplate = ref<(typeof TEMPLATES)[number]["value"]>("reminder-dues");
const previewSrc = computed(
  () => `/api/email/preview-mjml?${new URLSearchParams({ org: props.organization.id, template: previewTemplate.value, format: "html" })}`
);

const sendingTest = ref(false);
async function sendTest() {
  sendingTest.value = true;
  try {
    const res = await $fetch<{ to: string | null }>("/api/org/reminders/test", {
      method: "POST",
      body: { orgId: props.organization.id, template: previewTemplate.value },
    });
    toast.success(res.to ? `Test sent to ${res.to}` : "Test sent to you");
  } catch (e: any) {
    toast.error(e?.data?.statusMessage || e?.statusMessage || "Couldn't send the test");
  } finally {
    sendingTest.value = false;
  }
}

const dry = ref<(DryRunSummary & { localTime: string | null }) | null>(null);
const dryRunning = ref(false);
async function runDry() {
  dryRunning.value = true;
  try {
    dry.value = await $fetch("/api/org/reminders/dry-run", { method: "POST", body: { orgId: props.organization.id } });
    sheet.value = "dry";
  } catch (e: any) {
    toast.error(e?.data?.statusMessage || e?.statusMessage || "Couldn't check the next 24 hours");
  } finally {
    dryRunning.value = false;
  }
}
</script>
