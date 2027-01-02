<!--
  PaperWizard: a contract or proposal becomes a project
  (docs/plan-contract-to-project.md §6.4). Four screens and a finish: the
  paper, what it says, the project, its dates. The state is held here, not in
  the sheet, so closing and opening returns to the same place. Opened from the
  projects pages, a project's papers and a vendor's page; who is offered it is
  paper-wizard-access.ts.
-->
<script setup lang="ts">
import { onBeforeUnmount, onMounted, reactive } from "vue";
import { toast } from "vue-sonner";
import { useProjects } from "#core/app/composables/useProjects";
import { displayName } from "#core/shared/members/display-name";
import { failureReason } from "#core/shared/failure-reason";
import { resolveReminderSettings } from "#core/shared/reminders/settings";
import { PAPER_ACCEPT, PAPER_STEPS, SCREEN_TITLES, usePaperWizard, type ProjectChoice } from "./paper-wizard";
import type { PaperWizardAccess } from "./paper-wizard-access";

const props = defineProps<{
  orgId: string;
  access: PaperWizardAccess;
  /** Opened from a project: the paper joins it unless the person says otherwise. */
  project?: ProjectChoice | null;
  /** Opened from a vendor's page. */
  vendor?: { id: string; label: string } | null;
}>();
const open = defineModel<boolean>("open", { default: false });
const emit = defineEmits<{ made: [projectId: string] }>();

const { buildOrgPath } = useOrgNavigation();
const picks = computed(() => props.access.picksVendor.value);
const canRead = computed(() => props.access.canRead.value);
const isAdmin = computed(() => props.access.isAdmin.value);
/** Empty for anyone who may use any project. */
const teams = computed(() => (props.access.anyProject.value ? [] : props.access.leadTeams.value));

const wizard = reactive(
  usePaperWizard({
    orgId: () => props.orgId,
    project: () => props.project ?? null,
    vendor: () => props.vendor ?? null,
    picksVendor: () => picks.value,
    leadTeams: () => teams.value.map((t) => t.id),
  }),
);
// Another community, project or vendor: these are not its papers.
watch(() => [props.orgId, props.project?.id, props.vendor?.id].join(), () => {
  wizard.clear();
  projects.value = reminders.value = null;
  people.value = [];
});
useUnsavedWork().guardUnsaved(computed(() => wizard.dirty));

// ── What the screens choose from, read when first needed ────────────────────

const { list: listProjects } = useProjects();
const { list: listMembers } = useDirectusItems("hoa_members");
const { get: getOrg } = useDirectusItems("hoa_organizations");
const projects = ref<ProjectChoice[] | null>(null);
const projectsFailed = ref(false);
const people = ref<Array<{ id: string; name: string }>>([]);
const reminders = ref<boolean | null>(null);

const idOf = (v: unknown) => (typeof v === "string" ? v : ((v as { id?: string } | null)?.id ?? null));
async function loadProjects() {
  projectsFailed.value = false;
  const org = props.orgId;
  try {
    const rows = await listProjects();
    if (org !== props.orgId) return;
    projects.value = rows
      .filter((p) => p.status !== "archived" && props.access.mayOn(idOf(p.team)))
      .map((p) => ({ id: String(p.id), title: p.title || "Untitled project", team: idOf(p.team), parent: idOf(p.parent_project), memberVisible: !!p.member_visible }))
      .sort((a, b) => a.title.localeCompare(b.title));
  } catch {
    if (org === props.orgId) projectsFailed.value = true;
  }
}
async function loadPeople() {
  const org = props.orgId;
  try {
    const rows = (await listMembers({
      fields: ["first_name", "last_name", "user.id", "user.first_name", "user.last_name"],
      filter: { organization: { _eq: org }, status: { _eq: "active" }, user: { _nnull: true } },
      sort: ["first_name", "last_name"],
      limit: 500,
    })) as any[];
    if (org !== props.orgId) return;
    const byLogin = new Map(rows.filter((r) => r.user?.id).map((r) => [String(r.user.id), displayName(r, r.user)]));
    people.value = [...byLogin].map(([id, name]) => ({ id, name }));
  } catch {
    // "Decide later" and "Whoever is in charge" still stand.
  }
}
async function loadReminders() {
  const org = props.orgId;
  try {
    const row = (await getOrg(org, { fields: ["id", "settings.id", "settings.reminders"] })) as { settings?: { reminders?: unknown } | null } | null;
    if (org !== props.orgId) return;
    const settings = row?.settings;
    // No settings on file means off. To anyone but an admin it may also mean they cannot be read.
    reminders.value = settings && "reminders" in settings ? resolveReminderSettings(settings.reminders).rules.project.enabled : isAdmin.value ? false : null;
  } catch {
    reminders.value = null;
  }
}
watch(
  () => [open.value, wizard.screen] as const,
  ([isOpen, screen]) => {
    if (!isOpen) return;
    if (screen === "project" && projects.value === null) void loadProjects();
    if ((screen === "project" || screen === "dates") && !people.value.length) void loadPeople();
    if (screen === "dates" && reminders.value === null) void loadReminders();
  },
  { immediate: true },
);

const saving = useSaving();
async function turnOnReminders() {
  await saving.run("reminders", async () => {
    try {
      await $fetch("/api/org/reminders/settings", { method: "PUT", body: { orgId: props.orgId, rules: { project: { enabled: true } } } });
      reminders.value = true;
      toast.success("Project reminders are on");
    } catch (e) {
      const notSetUp = (e as { statusCode?: number }).statusCode === 409;
      toast.error(notSetUp ? "Reminders are not set up for this community yet." : failureReason(e, "Couldn't turn reminders on. Try again."));
    }
  });
}

// ── The file ────────────────────────────────────────────────────────────────

const input = ref<HTMLInputElement | null>(null);
function add(files: File[]) {
  if (files[0] && wizard.screen === "paper" && !wizard.reading) wizard.choose(files[0]);
}
function chosen(event: Event) {
  const el = event.target as HTMLInputElement;
  add(Array.from(el.files ?? []));
  el.value = "";
}
/** A file dropped beside the drop area would open in the browser, and take the page with it. */
function strayDrop(event: DragEvent) {
  if (!open.value || event.defaultPrevented || !event.dataTransfer?.types.includes("Files")) return;
  event.preventDefault();
  event.dataTransfer.dropEffect = "none";
}
onMounted(() => ["dragover", "drop"].forEach((n) => window.addEventListener(n, strayDrop as EventListener)));
onBeforeUnmount(() => ["dragover", "drop"].forEach((n) => window.removeEventListener(n, strayDrop as EventListener)));

// ── Moving on ───────────────────────────────────────────────────────────────

const KEPT = { title: "Close this for now?", body: "What you entered stays here while this page is open. Leaving the page loses it.", confirmLabel: "Close", cancelLabel: "Keep Going" };
const at = computed(() => PAPER_STEPS.indexOf(wizard.screen as never));
const step = computed(() => (wizard.screen === "done" ? undefined : `${at.value + 1} of ${PAPER_STEPS.length} · ${SCREEN_TITLES[wizard.screen]}`));
// allow-ai-mark: Read the Paper shows only on the file step, whose cost line (PaperFile.vue, paper-cost) wears the mark under the same conditions.
const offersRead = computed(() => canRead.value && !!wizard.file && wizard.readFrom !== wizard.file);
const shownProblem = computed(() => wizard.createProblem || (wizard.tried && wizard.screen !== "paper" ? wizard.problem : null));

// A new screen starts at its top, and is announced.
const heading = ref<HTMLElement | null>(null);
watch(() => wizard.screen, () => nextTick(() => heading.value?.focus()));

async function create() {
  await saving.run("create", async () => {
    const answer = await wizard.create();
    if (answer) emit("made", answer.projectId);
  });
}
watch(open, (isOpen) => {
  if (!isOpen && wizard.screen === "done") wizard.clear();
});
async function openProject() {
  const id = wizard.result?.projectId;
  open.value = false;
  // That page sends whoever works projects on to the staff one.
  if (id && id !== props.project?.id) await navigateTo(buildOrgPath(`/projects/${id}`));
}
</script>

<template>
  <AppBottomSheet v-model:open="open" size="lg" title="Add a contract or proposal" :description="step" :dirty="wizard.dirty" :discard-ask="KEPT">
    <AppDropTarget :accepts="['Files']" :disabled="wizard.screen !== 'paper' || wizard.reading" @files="add">
      <div :ref="saving.root">
        <input ref="input" type="file" :accept="PAPER_ACCEPT" class="sr-only" tabindex="-1" aria-label="The contract or proposal" data-testid="paper-input" @change="chosen">
        <h2 ref="heading" tabindex="-1" class="sr-only">{{ wizard.screen === "done" ? "Done" : SCREEN_TITLES[wizard.screen] }}</h2>
        <ProjectsPaperFile v-if="wizard.screen === 'paper'" :wizard="wizard" :can-read="canRead" @choose="input?.click()" />
        <ProjectsPaperCheck v-else-if="wizard.screen === 'check'" :org-id="orgId" :wizard="wizard" :picks="picks" :fixed="vendor" />
        <ProjectsPaperProject v-else-if="wizard.screen === 'project'" :wizard="wizard" :projects="projects" :projects-failed="projectsFailed" :people="people" :teams="teams" @reload="loadProjects" />
        <ProjectsPaperDates v-else-if="wizard.screen === 'dates'" :wizard="wizard" :people="people" :reminders-on="reminders" :is-admin="isAdmin" :turning-on="saving.is('reminders')" @turn-on="turnOnReminders" />
        <ProjectsPaperDone v-else :wizard="wizard">
          <template #tell>
            <ProjectsPaperTell
              :project-id="wizard.result?.projectId"
              :visible="!!(wizard.mode === 'paper' ? wizard.target?.memberVisible : wizard.project.memberVisible)"
              @close="open = false"
            />
          </template>
        </ProjectsPaperDone>
      </div>
    </AppDropTarget>

    <template #footer>
      <div class="w-full space-y-2">
        <p v-if="shownProblem" role="alert" class="text-sm text-destructive" data-testid="paper-problem">{{ shownProblem }}</p>
        <div class="flex flex-wrap justify-end gap-2">
          <template v-if="wizard.screen === 'paper'">
            <AppButton v-if="wizard.dirty && !wizard.reading" type="button" variant="ghost" class="min-h-[44px] sm:min-h-0" data-testid="paper-start-over" @click="wizard.clear()">Start Over</AppButton>
            <AppButton v-if="offersRead" type="button" variant="outline" class="min-h-[44px] sm:min-h-0" :disabled="wizard.reading" data-testid="paper-type" @click="wizard.next()">Type It In Instead</AppButton>
            <AppButton v-if="offersRead" type="button" class="min-h-[44px] sm:min-h-0" :saving="wizard.reading" saving-label="Reading…" data-testid="paper-read" @click="wizard.read()">Read the Paper</AppButton>
            <AppButton v-else type="button" class="min-h-[44px] sm:min-h-0" data-testid="paper-next" @click="wizard.next()">{{ wizard.file ? "Next" : "Type It In Instead" }}</AppButton>
          </template>
          <template v-else-if="wizard.screen === 'done'">
            <AppButton v-if="wizard.result?.projectId !== project?.id" type="button" variant="outline" class="min-h-[44px] sm:min-h-0" data-testid="paper-close" @click="open = false">Close</AppButton>
            <AppButton type="button" class="min-h-[44px] sm:min-h-0" data-testid="paper-open-project" @click="openProject">{{ wizard.result?.projectId === project?.id ? "Done" : "Open the Project" }}</AppButton>
          </template>
          <template v-else>
            <AppButton type="button" variant="outline" class="min-h-[44px] sm:min-h-0" data-testid="paper-back" @click="wizard.back()">Back</AppButton>
            <AppButton v-if="wizard.screen === 'dates'" type="button" class="min-h-[44px] sm:min-h-0" :saving="saving.is('create')" saving-label="Creating…" data-testid="paper-create" @click="create">{{ wizard.mode === "paper" ? "Add to the Project" : wizard.mode === "phase" ? "Create Phase" : "Create Project" }}</AppButton>
            <AppButton v-else type="button" class="min-h-[44px] sm:min-h-0" data-testid="paper-next" @click="wizard.next()">Next</AppButton>
          </template>
        </div>
      </div>
    </template>
  </AppBottomSheet>
</template>
