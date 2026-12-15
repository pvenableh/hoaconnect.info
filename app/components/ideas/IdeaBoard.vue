<!--
  IdeasIdeaBoard — what whoever runs ideas does with one idea
  (docs/spec-ideas.md, "Pages" › Idea page, the "Board" panel): who supports it,
  the status control (only the moves the table allows; a note is required to
  decline), put it to a vote, start or link a project, hide or show it again.

  Record shape (docs/plan-ux-rollout.md W4.1): the panel shows where the idea
  stands, its decision and project, the link-a-project picker and who supports
  it; the verbs (status moves, put to a vote, start a project, hide) are
  `verbs`, which the page puts in its header's ⋯ menu.

  Each action is one route call; the page reloads the idea after it. The
  routes check again, so a button shown here never grants anything.
-->
<script setup lang="ts">
import { toast } from "vue-sonner";
import type { HeaderMoreItem } from "~/components/App/header-types";
import type { IdeaDetail, IdeaSupporter } from "#core/app/composables/useIdeas";
import type { ProjectRow } from "#core/app/composables/useProjects";
import { useProjects } from "#core/app/composables/useProjects";
import { IDEA_STATUS_TEXT, noteRequired } from "#core/shared/ideas/status";
import { MAX_HIDDEN_REASON_LENGTH, MAX_STATUS_NOTE_LENGTH, type IdeaStatus } from "#core/shared/ideas/records";
import { failureReason } from "#core/shared/failure-reason";

const props = defineProps<{ detail: IdeaDetail }>();
const emit = defineEmits<{ changed: [] }>();

const ideas = useIdeas();
const { prompt, confirm } = useConfirm();
const { buildOrgPath, navigateToOrg } = useOrgNavigation();
const decisionsBase = useDecisionsBase();

const idea = computed(() => props.detail.idea);
const can = computed(() => props.detail.can);
const saving = useSaving();
/** The sentence a prompt shows when its write is refused; the typed note stays. */
const refusal = (e: any, fallback: string) => new Error(failureReason(e, fallback));

async function run(key: string, work: () => Promise<unknown>, fallback: string): Promise<boolean> {
  const ok = await saving.run(key, async () => {
    try {
      await work();
      return true;
    } catch (e: any) {
      toast.error(failureReason(e, fallback));
      return false;
    }
  });
  return ok === true;
}

// ---- Who supports it ----
const supporters = ref<IdeaSupporter[] | null>(null);
async function loadSupporters() {
  try {
    supporters.value = (await ideas.supporters(idea.value.id)).supporters;
  } catch {
    supporters.value = [];
  }
}
watch(() => [idea.value.id, idea.value.supportCount], loadSupporters, { immediate: true });
const day = (iso: string | null) => (iso ? new Date(iso).toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric" }) : "");

// ---- Status ----
const decisionOpen = computed(() => idea.value.decision?.status === "open");
const STATUS_ACTION: Record<IdeaStatus, string> = {
  submitted: "Back to new",
  under_review: "Start reviewing",
  voting: "Mark as put to a vote",
  approved: "Approve",
  declined: "Decline",
  done: "Mark done",
};
const STATUS_ICON: Record<IdeaStatus, string> = {
  submitted: "lucide:rotate-ccw",
  under_review: "lucide:eye",
  voting: "lucide:vote",
  approved: "lucide:check",
  declined: "lucide:x",
  done: "lucide:check-check",
};
const moves = computed(() => can.value.nextStatuses.map((s) => ({ status: s, disabled: s === "voting" && !decisionOpen.value })));
const votingHint = computed(() =>
  can.value.nextStatuses.includes("voting") && !decisionOpen.value
    ? idea.value.decision
      ? "It moves to a vote by itself when its decision opens."
      : "Put it to a vote below; it moves when the decision opens."
    : null
);

/** Who the status route notifies (docs/spec-ideas.md, "Notifications"): the author, and supporters on these moves. */
const SUPPORTERS_TOLD: readonly IdeaStatus[] = ["voting", "approved", "declined", "done"];
function tellWho(to: IdeaStatus): string {
  const supporters = idea.value.supportCount > 0 && SUPPORTERS_TOLD.includes(to);
  if (idea.value.mine) return supporters ? "Its supporters are told." : "";
  return supporters ? "The author and its supporters are told." : "The author is told.";
}

async function move(to: IdeaStatus) {
  if (saving.active.value) return;
  const required = noteRequired(to);
  const note = await prompt({
    title: `${STATUS_ACTION[to]}?`,
    body: `Members will see "${IDEA_STATUS_TEXT[to]}"${required ? " with your note" : ""}. ${tellWho(to)}`,
    label: required ? "Why it isn't going ahead" : "A note for members (optional)",
    multiline: true,
    required,
    maxLength: MAX_STATUS_NOTE_LENGTH,
    confirmLabel: STATUS_ACTION[to],
    destructive: to === "declined",
    save: async (text) => {
      const answer = await ideas.setStatus(idea.value.id, to, text || null).catch((e: any) => {
        throw refusal(e, "Couldn't change the status.");
      });
      if (answer.recordError) toast.warning(`Saved, but the ledger did not record it: ${answer.recordError}`);
      else toast.success(answer.ledger ? `${IDEA_STATUS_TEXT[to]}. Recorded in the Community Ledger.` : IDEA_STATUS_TEXT[to]);
    },
  });
  if (note !== null) emit("changed");
}

// ---- Put to a vote ----
async function putToVote(as: "poll" | "ballot") {
  if (saving.active.value) return;
  let id: string | null = null;
  const ok = await run(
    "vote",
    async () => {
      const answer = await ideas.putToVote(idea.value.id, as);
      id = answer.id;
      toast.success(`Draft ${answer.kind} made from the idea. Add its options, then open it.`);
    },
    "Couldn't make the decision."
  );
  if (ok && id) await navigateToOrg(decisionsBase.editor(id));
}
const decisionHref = computed(() => {
  const d = idea.value.decision;
  if (!d) return null;
  return buildOrgPath(d.status === "draft" ? decisionsBase.editor(d.id) : decisionsBase.page(d.id));
});

// ---- A project ----
const canLink = computed(() => !idea.value.project && (idea.value.status === "approved" || idea.value.status === "done") && !idea.value.isHidden);
const projects = ref<ProjectRow[] | null>(null);
const projectPick = ref<string>("");
const projectError = ref<string | null>(null);
watch(
  canLink,
  async (on) => {
    if (!on || projects.value) return;
    try {
      projects.value = (await useProjects().list()).filter((p) => p.status !== "archived");
    } catch {
      projects.value = [];
    }
  },
  { immediate: true }
);
async function startProject() {
  if (saving.active.value) return;
  const ok = await confirm({
    title: "Start a project from this idea?",
    body: "A new project in Planning, titled from the idea, with its description. Members can see it.",
    confirmLabel: "Start project",
  });
  if (!ok) return;
  await linkOrStart(null);
}
async function linkOrStart(projectId: string | null) {
  projectError.value = null;
  await saving.run("project", async () => {
    try {
      const answer = await ideas.linkProject(idea.value.id, projectId);
      toast.success(answer.created ? "Project started" : "Project linked");
      emit("changed");
    } catch (e: any) {
      const msg = failureReason(e, "Couldn't link the project.");
      if (e?.statusCode === 403 || e?.data?.data?.reason === "project_write") projectError.value = msg;
      else toast.error(msg);
    }
  });
}

// ---- Hide ----
async function hide() {
  if (saving.active.value) return;
  const reason = await prompt({
    title: "Hide this idea from members?",
    body: "Its author is told, with your reason. Open reports on it are closed as acted on. You can show it again.",
    label: "Reason",
    multiline: true,
    required: true,
    maxLength: MAX_HIDDEN_REASON_LENGTH,
    confirmLabel: "Hide idea",
    destructive: true,
    save: (text) =>
      ideas.hide(idea.value.id, text).catch((e: any) => {
        throw refusal(e, "Couldn't hide it.");
      }),
  });
  if (!reason) return;
  toast.success("Hidden from members");
  emit("changed");
}
async function unhide() {
  if (saving.active.value) return;
  if (await run("unhide", () => ideas.unhide(idea.value.id), "Couldn't show it again.")) {
    toast.success("Shown to members again");
    emit("changed");
  }
}

// ---- The verbs, for the page's ⋯ menu ----
/** Every board verb this idea allows now, in the panel's order: status, vote, project, hide. */
const verbs = computed<HeaderMoreItem[]>(() => {
  const out: HeaderMoreItem[] = moves.value
    .filter((m) => !m.disabled)
    .map((m) => ({
      label: STATUS_ACTION[m.status],
      icon: STATUS_ICON[m.status],
      testid: `idea-status-${m.status}`,
      danger: m.status === "declined",
      onSelect: () => void move(m.status),
    }));
  if (!idea.value.decision && !idea.value.isHidden) {
    out.push(
      { label: "Put to a poll", icon: "lucide:vote", testid: "idea-put-to-vote-poll", onSelect: () => void putToVote("poll") },
      { label: "Put to a ballot", icon: "lucide:vote", testid: "idea-put-to-vote-ballot", onSelect: () => void putToVote("ballot") }
    );
  }
  if (canLink.value && can.value.canStartProject) {
    out.push({ label: "Start a project", icon: "lucide:kanban-square", testid: "idea-start-project", onSelect: () => void startProject() });
  }
  out.push(
    idea.value.isHidden
      ? { label: "Show to members again", icon: "lucide:eye", testid: "idea-unhide", onSelect: () => void unhide() }
      : { label: "Hide from members", icon: "lucide:eye-off", testid: "idea-hide", danger: true, onSelect: () => void hide() }
  );
  return out;
});
defineExpose({ verbs });
</script>

<template>
  <section class="ios-card p-4 sm:p-5 space-y-5" aria-labelledby="idea-board" data-testid="idea-board-panel">
    <div>
      <h2 id="idea-board" class="type-card t-text">Board</h2>
      <p class="type-meta">Only whoever runs ideas sees this panel. Change the status, put it to a vote or hide it from ⋯ at the top.</p>
    </div>

    <!-- Status -->
    <div class="space-y-2">
      <h3 class="type-label t-text-muted">Status</h3>
      <IdeasIdeaStatusChip :status="idea.status" />
      <p v-if="votingHint" class="type-meta">{{ votingHint }}</p>
    </div>

    <!-- A vote -->
    <div class="space-y-2">
      <h3 class="type-label t-text-muted">Decision</h3>
      <p v-if="idea.decision" class="text-sm t-text">
        Put to a {{ idea.decision.kind === "ballot" ? "ballot" : "poll" }}:
        <NuxtLink :to="decisionHref!" class="t-accent-app underline">{{ idea.decision.title }}</NuxtLink>
        <span class="t-text-muted"> · {{ idea.decision.status === "draft" ? "draft, not open yet" : idea.decision.status }}</span>
      </p>
      <p v-else-if="!idea.isHidden" class="type-meta">
        Put to a poll or a ballot from ⋯: it makes a draft from the idea and opens it in the editor. Members don't see it, and the idea stays as it
        is, until you open it.
      </p>
      <p v-else class="text-sm t-text-muted">A hidden idea can't be put to a vote.</p>
    </div>

    <!-- A project -->
    <div class="space-y-2">
      <h3 class="type-label t-text-muted">Project</h3>
      <p v-if="idea.project" class="text-sm t-text">
        <NuxtLink :to="buildOrgPath(`/projects/${idea.project.id}`)" class="t-accent-app underline">{{ idea.project.title }}</NuxtLink>
      </p>
      <template v-else-if="canLink">
        <div v-if="projects?.length" :ref="saving.root" class="flex flex-wrap items-center gap-2">
          <Select v-model="projectPick">
            <AppSelectTrigger class="w-56 max-w-full" aria-label="Project to link" data-testid="idea-project-pick">
              <SelectValue placeholder="Link an existing project" />
            </AppSelectTrigger>
            <AppSelectContent>
              <SelectItem v-for="p in projects" :key="p.id" :value="p.id">{{ p.title }}</SelectItem>
            </AppSelectContent>
          </Select>
          <AppButton size="sm" variant="outline" :saving="saving.is('project')" :disabled="!projectPick || saving.active.value" data-testid="idea-link-project" @click="linkOrStart(projectPick)">Link</AppButton>
        </div>
        <p class="type-meta">
          <template v-if="can.canStartProject">Start a project from ⋯, or link one that exists.</template>
          <template v-else>Starting a project needs project access (an admin, or whoever works Projects). You can link one they made.</template>
        </p>
        <p v-if="projectError" class="text-sm text-destructive" role="alert">{{ projectError }}</p>
      </template>
      <p v-else class="text-sm t-text-muted">Once the idea is approved, start a project from it or link one.</p>
    </div>

    <!-- Supporters -->
    <div class="space-y-2">
      <h3 class="type-label t-text-muted">Who supports it</h3>
      <p v-if="supporters === null" class="text-sm t-text-muted">Loading…</p>
      <p v-else-if="!supporters.length" class="text-sm t-text-muted">Nobody has supported it so far.</p>
      <ul v-else class="divide-y t-border text-sm" data-testid="idea-supporters">
        <li v-for="s in supporters" :key="s.memberId ?? s.userId ?? s.name" class="flex justify-between gap-3 py-1.5">
          <span class="t-text">{{ s.name }}</span>
          <span class="t-text-muted">{{ day(s.at) }}</span>
        </li>
      </ul>
      <p class="type-meta">Members see only the count.</p>
    </div>
  </section>
</template>
