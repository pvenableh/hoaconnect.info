<!--
  StepSheet — add or edit one step of a project: its name, what it comes after,
  its dates and its kind, then what can be done with it (done, approval,
  follow-up project, remove).

  The sheet writes everything except the dates of an existing step: those go up
  as `reschedule`, because moving one step can move the steps after it and the
  container asks about that before it saves.
-->
<script setup lang="ts">
import type { ProjectEventRow } from "#core/app/composables/useProjectEvents";
import { useProjectEvents, EVENT_TYPE_META, stepKindLabel } from "#core/app/composables/useProjectEvents";
import { projectFileOut, type ProjectFile } from "#core/shared/projects/files";
import { formatCalendarDay } from "#core/shared/calendar-day";
import { canOpenStep } from "#core/shared/projects/step-people";
import { staffStep } from "#core/shared/projects/phases";
import { stepPeople, type StepPerson } from "./step-people";
import { computeEndDate } from "#core/shared/projects/schedule";
import { businessDaysInclusive, type BarPlan } from "#core/shared/projects/timeline";
import {
  dependsOnId,
  earliestStartAfter,
  possiblePredecessors,
  projectSteps,
  stepDates,
  viewerDay,
} from "#core/shared/projects/steps";

const props = defineProps<{
  open: boolean;
  projectId: string;
  /** The project's own status: on hold, no step is late. */
  projectStatus?: string | null;
  /** null = add a step. */
  event: ProjectEventRow | null;
  events: ProjectEventRow[];
  canWrite?: boolean;
  /** The project's files: a step's papers are some of them. */
  files?: unknown[] | null;
  /** "Remind us" can be saved. */
  remindersReady?: boolean;
  /** Residents can see the project: who can be told goes by it. */
  shown?: boolean;
}>();

const emit = defineEmits<{
  (e: "update:open", value: boolean): void;
  (e: "changed"): void;
  /** `thenRemind`: this is its first date, so turn its reminder on once the date is saved. */
  (e: "reschedule", id: string, plan: BarPlan, thenRemind?: boolean): void;
}>();

const { confirm, prompt } = useConfirm();
const { buildOrgPath } = useOrgNavigation();
const { create, update, remove, requestApproval, decideApproval, spawnProject } = useProjectEvents();
const saving = useSaving();

type Length = "one" | "several";
const LENGTHS = [
  { value: "one", label: "One day" },
  { value: "several", label: "Several days" },
];
/** "Other" goes by its own name on a wizard's date. */
const typeOptions = computed(() => Object.keys(EVENT_TYPE_META).map((value) => ({ value, label: stepKindLabel({ type: value, kind_hint: props.event?.kind_hint }) })));

/** The form's values for a step, or the blank ones for a new step. */
function valuesOf(e: ProjectEventRow | null) {
  const start = e?.event_date?.slice(0, 10) ?? "";
  const end = e?.end_date?.slice(0, 10) ?? "";
  const duration = e?.duration_days ?? (start && end > start ? businessDaysInclusive(start, end) : 1);
  return {
    title: e?.title ?? "",
    after: (e && dependsOnId(e)) || "",
    start,
    length: (duration > 1 ? "several" : "one") as Length,
    days: (duration > 1 ? duration : 5) as number | string,
    type: (e?.type as string) || "phase",
    note: e?.description ?? "",
    meeting: (e?.meeting && (typeof e.meeting === "object" ? e.meeting.id : e.meeting)) || "",
    files: (e?.files ?? []).map((f) => projectFileOut(f)?.id).filter((id): id is string => !!id),
    remind: e?.remind === true,
    remindTo: (e?.remind_to && (typeof e.remind_to === "object" ? e.remind_to.id : e.remind_to)) || "",
  };
}

const form = reactive(valuesOf(props.event));
/** What the form was filled with: only what differs from it is saved. */
let filled = valuesOf(props.event);
/** Says why the start date just changed by itself. */
const movedNote = ref("");
const approvalLink = ref<string | null>(null);
const linkCopied = ref(false);

// On open and on another step only: a reread of the same step keeps what is typed.
watch(
  [() => props.open, () => props.event?.id ?? null],
  ([open]) => {
    if (!open) return;
    filled = valuesOf(props.event);
    Object.assign(form, filled);
    movedNote.value = "";
    approvalLink.value = null;
  },
  { immediate: true },
);

const papers = computed(() => (props.files ?? []).map(projectFileOut).filter((f): f is ProjectFile => !!f));
/** The community's meetings, newest first; none for someone who doesn't work meetings. */
const meetings = ref<{ id: string; title?: string | null; meeting_date?: string | null }[]>([]);
const orgId = useScreenOrgId();
watch([() => props.open, orgId], async ([open, org]) => {
  if (!open || !org || !props.canWrite) return;
  try {
    const got = await $fetch<{ meetings?: any[] }>("/api/org/meetings", { query: { orgId: org } });
    if (org === orgId.value) meetings.value = [...(got?.meetings ?? [])].sort((a, b) => String(b.meeting_date ?? "").localeCompare(String(a.meeting_date ?? "")));
  } catch {
    meetings.value = [];
  }
}, { immediate: true });
/** The meeting already on the step is always an option, so saving never drops it. */
const meetingChoices = computed(() =>
  !form.meeting || meetings.value.some((m) => m.id === form.meeting) ? meetings.value : [{ id: form.meeting, title: "The meeting chosen now" }, ...meetings.value]
);
// A meeting's time is an instant: its day is the viewer's.
const meetingName = (m: { title?: string | null; meeting_date?: string | null }) =>
  [m.title || "Meeting", m.meeting_date ? formatCalendarDay(viewerDay(new Date(m.meeting_date))) : null].filter(Boolean).join(", ");

/** Who can be told, read when the sheet first offers it; null until then, or when it could not be read. */
const people = ref<StepPerson[] | null>(null);
watch([() => props.open && !!props.canWrite && !!props.remindersReady, orgId, () => props.projectId], async ([offers, org, project], [, orgBefore, before] = [false, null, ""]) => {
  if (org !== orgBefore || project !== before) people.value = null;
  if (!offers || !org || people.value) return;
  try {
    const found = await stepPeople(org, project);
    if (org === orgId.value && project === props.projectId) people.value = found;
  } catch {
    // "Whoever is in charge" still stands.
  }
}, { immediate: true });
/** Only people who can open this step. The one already chosen is always an option, so saving never drops them. */
const peopleChoices = computed(() => {
  const can = (people.value ?? []).filter((p) => canOpenStep(p, { shown: !!props.shown, staffStep: staffStep(props.event) }));
  if (!form.remindTo || can.some((p) => p.id === form.remindTo)) return can;
  const name = people.value?.find((p) => p.id === form.remindTo)?.name;
  return [{ id: form.remindTo, name: people.value ? `${name ?? "The person chosen now"} (can't open this step)` : "The person chosen now" }, ...can];
});
const choseNoOne = computed(() => !!people.value && !!form.remindTo && !people.value.some((p) => p.id === form.remindTo && canOpenStep(p, { shown: !!props.shown, staffStep: staffStep(props.event) })));
/** A date is what a reminder is about. */
const reminds = computed(() => form.remind && !!form.start);

const predecessors = computed(() => possiblePredecessors(props.events, props.event?.id ?? null));

function durationOf(v: { length: Length; days: number | string }): number {
  return v.length === "one" ? 1 : Math.floor(Number(v.days));
}
const daysOk = computed(() => form.length === "one" || durationOf(form) >= 2);
const valid = computed(() => !!form.title.trim() && daysOk.value);

const shortDay = (d: string) => stepDates(d, d, viewerDay());
const endsOn = computed(() =>
  form.length === "several" && form.start && daysOk.value ? computeEndDate(form.start, durationOf(form)) : null,
);

function onAfter() {
  movedNote.value = "";
  const before = props.events.find((e) => e.id === form.after);
  const earliest = earliestStartAfter(before);
  if (!earliest || (form.start && form.start >= earliest)) return;
  form.start = earliest;
  movedNote.value = `Start moved to ${shortDay(earliest)}, after "${before?.title || "Untitled step"}" ends.`;
}

function close() {
  emit("update:open", false);
}

async function add() {
  await create(props.projectId, {
    title: form.title.trim(),
    type: form.type,
    depends_on: form.after || null,
    event_date: form.start || null,
    duration_days: durationOf(form),
    is_milestone: form.length === "one",
    ...(form.note.trim() ? { description: form.note.trim() } : {}),
    ...(form.meeting ? { meeting: form.meeting } : {}),
    ...(form.files.length ? { files: form.files } : {}),
    ...(props.remindersReady && reminds.value ? { remind: true, remind_to: form.remindTo || null } : {}),
  });
  emit("changed");
}

async function edit(e: ProjectEventRow) {
  const patch: Partial<ProjectEventRow> = {};
  const title = form.title.trim();
  if (title !== filled.title.trim()) patch.title = title;
  if (form.type !== filled.type) patch.type = form.type;
  if (form.note.trim() !== filled.note.trim()) patch.description = form.note.trim() || null;
  if (form.meeting !== filled.meeting) patch.meeting = form.meeting || null;
  if ([...form.files].sort().join() !== [...filled.files].sort().join()) patch.files = [...form.files];
  if (form.after !== filled.after) patch.depends_on = form.after || null;
  if (form.length !== filled.length) patch.is_milestone = form.length === "one";

  const duration = durationOf(form);
  const lengthChanged = duration !== durationOf(filled);
  let plan: BarPlan | null = null;
  if (form.start) {
    if (form.start !== filled.start || lengthChanged) plan = { start: form.start, duration };
  } else if (filled.start) {
    patch.event_date = null;
    patch.duration_days = null;
  } else if (lengthChanged) {
    // No date to move, so the length is saved like any other field.
    patch.duration_days = duration;
  }

  let thenRemind = false;
  if (props.remindersReady) {
    if (reminds.value && !filled.start) thenRemind = true;
    else if (reminds.value !== filled.remind) patch.remind = reminds.value;
    if (reminds.value && form.remindTo !== filled.remindTo) patch.remind_to = form.remindTo || null;
  }

  if (Object.keys(patch).length) {
    await update(e.id, patch);
    emit("changed");
  }
  if (plan) emit("reschedule", e.id, plan, ...(thenRemind ? [true] : []));
}

async function save() {
  if (!props.canWrite || !valid.value) return;
  try {
    await saving.run("save", async () => {
      if (props.event) await edit(props.event);
      else await add();
      close();
    });
  } catch {
    /* useProjectEvents says why; the sheet stays open with what was typed */
  }
}

// ── What can be done with an existing step ───────────────────────────────────
/** One write, then the container rereads. A refusal was already said. */
async function act(key: string, work: () => Promise<unknown>) {
  try {
    await saving.run(key, async () => {
      await work();
      emit("changed");
    });
  } catch {
    /* useProjectEvents says why */
  }
}

function toggleDone(e: ProjectEventRow) {
  return act("done", () => update(e.id, { status: e.status === "completed" ? "active" : "completed" }));
}

function onRequestApproval(e: ProjectEventRow) {
  return act("request", async () => {
    approvalLink.value = (await requestApproval(e.id)).link;
    linkCopied.value = false;
  });
}

async function copyLink() {
  if (!approvalLink.value) return;
  try {
    await navigator.clipboard.writeText(approvalLink.value);
    linkCopied.value = true;
    setTimeout(() => (linkCopied.value = false), 1800);
  } catch {
    /* clipboard blocked */
  }
}

function onApprove(e: ProjectEventRow) {
  return act("approved", async () => {
    await decideApproval(e.id, "approved");
    approvalLink.value = null;
  });
}

async function onSendBack(e: ProjectEventRow) {
  const given = await prompt({
    title: `Send "${e.title}" back?`,
    label: "Note (optional)",
    multiline: true,
    confirmLabel: "Send back",
    save: (text) => decideApproval(e.id, "rejected", text || undefined),
  });
  if (given === null) return;
  approvalLink.value = null;
  emit("changed");
}

async function onSpawn(e: ProjectEventRow) {
  const title = await prompt({
    title: "Start a follow-up project",
    label: "Project title",
    defaultValue: `${e.title} — follow-up`,
    confirmLabel: "Create",
    save: (text) => spawnProject(e.id, { title: text || undefined }),
  });
  if (title !== null) emit("changed");
}

async function removeStep(e: ProjectEventRow) {
  if (!(await confirm({ title: `Remove "${e.title}"?`, confirmLabel: "Remove", destructive: true }))) return;
  await act("remove", async () => {
    await remove(e.id);
    close();
  });
}

/** The read-only view: the same reading of the step as the list and chart. */
const step = computed(() => projectSteps(props.events, viewerDay(), props.projectStatus).find((s) => s.id === props.event?.id) ?? null);
const facts = computed(() => {
  const e = props.event;
  if (!e) return [];
  const days = valuesOf(e).length === "several" ? durationOf(valuesOf(e)) : 1;
  return [
    { label: "Dates", value: step.value?.dates || "No date yet" },
    { label: "Length", value: days > 1 ? `${days} working days` : "One day" },
    { label: "Comes after", value: step.value?.after?.title || "Nothing, it starts on its own" },
    { label: "Kind", value: stepKindLabel(e) },
    { label: "Status", value: [step.value?.stateLabel, step.value?.approvalLabel].filter(Boolean).join(" · ") || "Coming up" },
  ];
});
</script>

<template>
  <AppBottomSheet
    :open="open"
    :title="!event ? 'Add step' : canWrite ? 'Edit step' : 'Step'"
    @update:open="emit('update:open', $event)"
  >
    <div :ref="saving.root" class="space-y-5">
      <form v-if="canWrite" class="space-y-4" @submit.prevent="save">
        <div>
          <label for="step-name" class="block text-sm font-medium t-text-secondary mb-1">Name</label>
          <AppInput id="step-name" v-model="form.title" required placeholder="e.g. Order materials" />
        </div>

        <div>
          <label for="step-after" class="block text-sm font-medium t-text-secondary mb-1">Comes after</label>
          <select id="step-after" v-model="form.after" class="t-input w-full rounded-xl px-3 py-2" @change="onAfter">
            <option value="">Nothing, it starts on its own</option>
            <option v-for="p in predecessors" :key="p.id" :value="p.id">{{ p.title || "Untitled step" }}</option>
          </select>
        </div>

        <div>
          <span class="block text-sm font-medium t-text-secondary mb-1">Start date</span>
          <DateInput v-model="form.start" aria-label="Start date" @update:model-value="movedNote = ''" />
          <p v-if="movedNote" class="text-xs t-text-accent mt-1" role="status">{{ movedNote }}</p>
          <p v-else-if="!form.start" class="text-xs t-text-muted mt-1">You can add a date later.</p>
        </div>

        <div class="space-y-2">
          <span class="block text-sm font-medium t-text-secondary">Length</span>
          <AppSegmentedControl v-model="form.length" :items="LENGTHS" size="sm" fill label="Length" />
          <div v-if="form.length === 'several'">
            <label for="step-days" class="block text-xs t-text-muted mb-1">Working days (Monday to Friday)</label>
            <AppInput id="step-days" v-model="form.days" type="number" min="2" inputmode="numeric" />
            <p v-if="endsOn" class="text-xs t-text-muted mt-1">Ends {{ shortDay(endsOn) }}</p>
          </div>
        </div>

        <div v-if="remindersReady" class="space-y-2" data-testid="step-reminder">
          <div class="flex min-h-[44px] items-center justify-between gap-3 sm:min-h-0">
            <label for="step-remind" class="text-sm font-medium" :class="form.start ? 't-text-secondary' : 't-text-muted'">Remind us</label>
            <AppSwitch id="step-remind" :model-value="reminds" :disabled="!form.start" @update:model-value="(v: boolean) => (form.remind = v)" />
          </div>
          <p v-if="!form.start" class="text-xs t-text-muted">Add a start date to be reminded.</p>
          <template v-else-if="reminds">
            <label for="step-remind-to" class="block text-xs t-text-muted">Tell</label>
            <select id="step-remind-to" v-model="form.remindTo" class="t-input w-full rounded-xl px-3 py-2">
              <option value="">Whoever is in charge</option>
              <option v-for="p in peopleChoices" :key="p.id" :value="p.id">{{ p.name }}</option>
            </select>
            <p v-if="choseNoOne" class="text-xs text-warning" data-testid="step-remind-cannot">They can't open this step, so whoever is in charge is told instead.</p>
            <p class="text-xs t-text-muted">Goes out 7 days before, on the day, and the day after if it is not done, while project reminders are on. Administrators always get it too.</p>
          </template>
        </div>

        <div>
          <label for="step-kind" class="block text-sm font-medium t-text-secondary mb-1">Kind</label>
          <select id="step-kind" v-model="form.type" class="t-input w-full rounded-xl px-3 py-2">
            <option v-for="o in typeOptions" :key="o.value" :value="o.value">{{ o.label }}</option>
          </select>
        </div>

        <div>
          <label for="step-note" class="block text-sm font-medium t-text-secondary mb-1">Note (optional)</label>
          <textarea id="step-note" v-model="form.note" rows="3" placeholder="What happened, or what to know" class="t-input w-full resize-none rounded-xl px-3 py-2" />
        </div>

        <div v-if="meetingChoices.length">
          <label for="step-meeting" class="block text-sm font-medium t-text-secondary mb-1">Decided at a meeting (optional)</label>
          <select id="step-meeting" v-model="form.meeting" class="t-input w-full rounded-xl px-3 py-2">
            <option value="">None</option>
            <option v-for="m in meetingChoices" :key="m.id" :value="m.id">{{ meetingName(m) }}</option>
          </select>
        </div>

        <fieldset v-if="papers.length">
          <legend class="block text-sm font-medium t-text-secondary mb-1">Files for this step</legend>
          <label v-for="f in papers" :key="f.id" class="flex cursor-pointer items-start gap-2 py-1 text-sm t-text">
            <input v-model="form.files" type="checkbox" :value="f.id" class="mt-0.5 size-4 shrink-0" />
            <span class="min-w-0 break-words">{{ f.filename || "File" }}</span>
          </label>
        </fieldset>

        <div class="flex justify-end gap-2">
          <AppButton type="button" variant="outline" size="sm" @click="close">Cancel</AppButton>
          <AppButton type="submit" size="sm" :saving="saving.is('save')" :disabled="!valid">
            {{ event ? "Save" : "Add step" }}
          </AppButton>
        </div>
      </form>

      <template v-else-if="event">
        <h3 class="font-semibold t-text">{{ event.title || "Untitled step" }}</h3>
        <dl class="space-y-2">
          <div v-for="f in facts" :key="f.label" class="flex justify-between gap-3 text-sm">
            <dt class="t-text-muted">{{ f.label }}</dt>
            <dd class="t-text text-right">{{ f.value }}</dd>
          </div>
        </dl>
        <p v-if="event.description" class="whitespace-pre-line text-sm t-text-secondary">{{ event.description }}</p>
      </template>

      <template v-if="event">
        <p
          v-if="event.approval === 'rejected' && event.approval_note"
          class="text-xs t-text-secondary"
        >
          Sent back: {{ event.approval_note }}
        </p>

        <div v-if="canWrite" class="space-y-3 border-t border-[var(--theme-border-light)] pt-4">
          <p v-if="event.approval === 'needs_approval'" class="text-xs t-text-accent">Waiting for approval</p>
          <p v-else-if="event.approval === 'approved'" class="text-xs t-text-muted">Approved</p>

          <div class="flex flex-wrap items-center gap-2">
            <AppButton type="button" size="sm" variant="outline" :saving="saving.is('done')" @click="toggleDone(event)">
              {{ event.status === "completed" ? "Reopen" : "Mark done" }}
            </AppButton>
            <template v-if="event.approval === 'needs_approval'">
              <AppButton type="button" size="sm" :saving="saving.is('approved')" @click="onApprove(event)">
                Approve
              </AppButton>
              <AppButton type="button" size="sm" variant="outline" @click="onSendBack(event)">Send back</AppButton>
            </template>
            <AppButton
              v-else
              type="button"
              size="sm"
              variant="outline"
              :saving="saving.is('request')"
              saving-label="Requesting…"
              @click="onRequestApproval(event)"
            >
              Request approval
            </AppButton>
            <AppButton type="button" size="sm" variant="outline" @click="onSpawn(event)">
              Start a follow-up project
            </AppButton>
          </div>

          <div v-if="approvalLink" class="flex items-center gap-2" data-sheet-no-dirty>
            <input
              :value="approvalLink"
              readonly
              aria-label="Approval link"
              class="bg-transparent text-xs t-text-secondary flex-1 min-w-0 outline-none"
              @focus="($event.target as HTMLInputElement).select()"
            />
            <AppButton type="button" size="sm" variant="outline" class="shrink-0" @click="copyLink">
              {{ linkCopied ? "Copied" : "Copy" }}
            </AppButton>
          </div>
        </div>

        <div v-if="event.spawned_projects?.length">
          <p class="text-xs font-semibold t-text-secondary mb-1">Follow-up projects</p>
          <NuxtLink
            v-for="sp in event.spawned_projects"
            :key="sp.id"
            :to="buildOrgPath(`/admin/projects/${sp.id}`)"
            class="flex items-center gap-1.5 text-sm t-text hover:t-text-accent py-0.5"
          >
            <Icon name="lucide:corner-down-right" class="w-3.5 h-3.5 t-text-muted" />{{ sp.title }}
          </NuxtLink>
        </div>

        <div v-if="canWrite" class="flex justify-start">
          <AppButton
            type="button"
            size="sm"
            variant="ghost"
            class="text-red-600 dark:text-red-400"
            :saving="saving.is('remove')"
            saving-label="Removing…"
            @click="removeStep(event)"
          >
            Remove step
          </AppButton>
        </div>
      </template>
    </div>
  </AppBottomSheet>
</template>
