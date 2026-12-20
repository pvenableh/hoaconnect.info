<script setup lang="ts">
/**
 * One idea (docs/spec-ideas.md, "Pages" › Idea page): its photos (a photo sheet),
 * the idea in the author's words, who shared it, support, its status with the
 * board's note, the history, the decision it was put to (with the outcome once
 * closed) and the project it started, report, and the discussion. Whoever runs
 * ideas also gets the Board panel.
 *
 * Record shape (docs/plan-ux-rollout.md W4.1): the idea's fields as grouped
 * rows, Support the header's one primary, the rest (edit, report, the board's
 * status moves, put to a vote, start a project, hide, delete) behind ⋯. The
 * discussion's reply is pinned above the tab bar on phones; photos open in
 * AppPhotoSheet; the history shows its latest three with "Show all".
 *
 * Everything shown is what `GET /api/org/ideas/:id` built for this caller,
 * including what they may do (`can`), so the page decides nothing itself. An
 * idea the caller may not see is a 404 there, and "not available" here.
 */
import { toast } from "vue-sonner";
import { hasTrack } from "#core/shared/track/stage";
import type { IdeaDetail, IdeaEvent } from "#core/app/composables/useIdeas";
import { useIdeas } from "#core/app/composables/useIdeas";
import { PROJECT_STATUS_META } from "#core/app/composables/useProjects";
import { IDEA_STATUS_TEXT, IDEA_STATUS_TONE } from "#core/shared/ideas/status";
import { HIDDEN_NOTE_PREFIX } from "#core/shared/ideas/moderation";
import type { HeaderMoreItem, SplitItem } from "~/components/App/header-types";
import { failureReason } from "#core/shared/failure-reason";

definePageMeta({
  middleware: ["auth", "subscription"],
  layout: "auth",
});

const route = useRoute();
const ideaId = computed(() => String(route.params.id ?? ""));
const ideasApi = useIdeas();
const { confirm } = useConfirm();
const { buildOrgPath, navigateToOrg } = useOrgNavigation();
const decisionsBase = useDecisionsBase();
const { data: categoryData, refresh: refreshCategories } = await useAsyncData("idea-page-categories", () => ideasApi.categories(), {
  server: false,
  default: () => ({ categories: [], offered: [], canEdit: false }),
});
const { selectedOrgId } = await useSelectedOrg();

const detail = ref<IdeaDetail | null>(null);
const loadError = ref<string | null>(null);
const loaded = ref(false);

async function load() {
  loadError.value = null;
  try {
    detail.value = await ideasApi.get(ideaId.value);
  } catch (e: any) {
    const code = e?.statusCode ?? e?.status;
    detail.value = null;
    loadError.value =
      code === 404 || code === 403 ? "This idea isn't available to you. It may have been removed or hidden." : failureReason(e, "Couldn't load this idea.");
  } finally {
    loaded.value = true;
  }
}
onMounted(load);
watch(ideaId, load);

const idea = computed(() => detail.value?.idea ?? null);
const can = computed(() => detail.value?.can ?? null);
const images = computed(() => detail.value?.images ?? []);
const photos = computed(() => images.value.map((img, i) => ({ src: ideasApi.imageUrl(img.id), alt: `Photo ${i + 1} of ${images.value.length}` })));
const photoOpen = ref(false);
const photoIndex = ref(0);
function openPhoto(i: number) {
  photoIndex.value = i;
  photoOpen.value = true;
}

const day = (iso: string | null) => (iso ? new Date(iso).toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric" }) : "");

// ---- History: a row whose from equals its to is moderation, not a move ----
function historyWords(e: IdeaEvent): { icon: string; text: string; note: string | null } {
  if (e.from === e.to) {
    const hidden = (e.note ?? "").startsWith(HIDDEN_NOTE_PREFIX);
    return hidden
      ? { icon: "lucide:eye-off", text: "Hidden", note: (e.note ?? "").slice(HIDDEN_NOTE_PREFIX.length) || null }
      : { icon: "lucide:eye", text: "Shown again", note: null };
  }
  if (!e.from) return { icon: "lucide:lightbulb", text: "Shared", note: e.note };
  if (e.to === "voting" && !e.actor) return { icon: "lucide:vote", text: "Put to a vote when the decision opened", note: e.note };
  return { icon: "lucide:arrow-right", text: IDEA_STATUS_TEXT[e.to], note: e.note };
}
const history = computed(() => (detail.value?.history ?? []).map((e) => ({ ...e, words: historyWords(e) })));
/** The history is oldest first: folded, it shows the latest three (plan 2.9, Records). */
const HISTORY_FOLD = 3;
const historyAll = ref(false);
const shownHistory = computed(() => (historyAll.value ? history.value : history.value.slice(-HISTORY_FOLD)));

// ---- Support ----
function onSupport(state: { supported: boolean; supportCount: number }) {
  if (!detail.value) return;
  detail.value = { ...detail.value, idea: { ...detail.value.idea, ...state }, can: { ...detail.value.can, canSupport: !state.supported, canWithdraw: state.supported } };
}

/** The header's Support: gives support (taking it back is the Supported control in the fields). */
const saving = useSaving();
async function supportNow() {
  const i = idea.value;
  if (!i) return;
  await saving.run("support", async () => {
    try {
      onSupport(await ideasApi.support(i.id));
    } catch (e: any) {
      toast.error(failureReason(e, "Your support could not be saved. Try again."));
    }
  });
}

// ---- Author: edit and delete ----
const editing = ref(false);
async function onSaved() {
  await load();
}
async function onDelete() {
  const i = idea.value;
  if (!i) return;
  const ok = await confirm({
    title: "Delete this idea?",
    body: "It is removed with its photos and discussion. This cannot be undone.",
    destructive: true,
  });
  if (!ok) return;
  await saving.run("delete", async () => {
    try {
      await ideasApi.remove(i.id);
      toast.success("Idea deleted");
      await navigateToOrg("/ideas");
    } catch (e: any) {
      toast.error(failureReason(e, "Couldn't delete it."));
    }
  });
}

// ---- Report ----
const reporting = ref(false);
async function onReported() {
  await load();
}

const decisionHref = computed(() => {
  const d = idea.value?.decision;
  if (!d) return null;
  return buildOrgPath(d.status === "draft" && can.value?.canRun ? decisionsBase.editor(d.id) : decisionsBase.page(d.id));
});
const decisionStatusWords = (s: string | null) => (s === "open" ? "Voting is open" : s === "closed" ? "Voting has closed" : s === "draft" ? "A draft, not open yet" : "");

// ---- The header: Support the one primary, everything else in ⋯ ----
// Props, not the #actions slot: AppPageHeader reads its slots once, before the idea loads.
const boardPanel = ref<{ verbs: HeaderMoreItem[] } | null>(null);
const headerPrimary = computed<SplitItem | undefined>(() =>
  idea.value && can.value?.canSupport && !idea.value.supported
    ? { label: saving.is("support") ? "Supporting…" : "Support", icon: "lucide:heart", testid: "idea-support-primary", onSelect: () => void supportNow() }
    : undefined
);
const headerMore = computed<HeaderMoreItem[]>(() => {
  const c = can.value;
  if (!idea.value || !c) return [];
  const out: HeaderMoreItem[] = [];
  if (c.canEdit || c.canEditImages) out.push({ label: "Edit", icon: "lucide:pencil", testid: "idea-edit", onSelect: () => (editing.value = true) });
  if (c.canReport && !c.reported) out.push({ label: "Report", icon: "lucide:flag", testid: "idea-report", onSelect: () => (reporting.value = true) });
  if (c.canRun) out.push(...(boardPanel.value?.verbs ?? []));
  if (c.canDelete) out.push({ label: "Delete", icon: "lucide:trash-2", testid: "idea-delete", danger: true, onSelect: () => void onDelete() });
  return out;
});

async function onBoardChanged() {
  await Promise.all([load(), refreshCategories()]);
}

useHead(() => ({ title: idea.value?.title ? `${idea.value.title} · Ideas` : "Idea" }));
</script>

<template>
  <div class="min-h-screen t-bg t-text">
    <PageContainer class="space-y-6">
      <!-- allow-page-title: an idea's page is titled with the idea, under the Ideas entry -->
      <AppPageHeader :title="idea?.title || 'Idea'" :back-to="buildOrgPath('/ideas')" back-label="Ideas" :primary="headerPrimary" :more="headerMore" />

      <div v-if="!loaded" class="flex justify-center py-16">
        <span class="spinner-ios" role="status" aria-label="Loading idea" />
      </div>

      <div v-else-if="!idea || !can" class="ios-card">
        <AppEmptyState icon="lucide:lightbulb" title="Idea not available" :description="loadError || 'This idea could not be loaded.'" size="sm">
          <template #actions>
            <AppButton as-child variant="outline">
              <NuxtLink :to="buildOrgPath('/ideas')">Back to ideas</NuxtLink>
            </AppButton>
          </template>
        </AppEmptyState>
      </div>

      <div v-else class="idea-layout grid gap-6 lg:grid-cols-3">
        <TrackLine :facts="detail?.track" here="idea" class="lg:col-span-3" />

        <div class="lg:col-span-2 space-y-6 min-w-0">
          <div v-if="idea.isHidden" class="ios-card p-4 flex items-start gap-2" role="status" data-testid="idea-hidden">
            <Icon name="lucide:eye-off" class="size-4 mt-0.5 shrink-0 t-text-muted" aria-hidden="true" />
            <p class="text-sm t-text-secondary">
              Hidden from members by the board<template v-if="idea.hiddenReason">: {{ idea.hiddenReason }}</template>. Only you{{ can.canRun ? ", its author" : "" }} and whoever runs ideas can see it.
            </p>
          </div>

          <!-- Photos: tap one to see them large, one at a time -->
          <div v-if="images.length" class="idea-photos grid gap-2" :class="images.length > 1 ? 'grid-cols-2' : 'grid-cols-1'">
            <!-- allow-shape: a photo thumbnail -->
            <AppButton
              v-for="(img, i) in images"
              :key="img.id"
              type="button"
              variant="ghost"
              class="idea-photos__item h-auto p-0 rounded-2xl overflow-hidden t-bg-subtle"
              :class="images.length === 3 && i === 0 ? 'col-span-2' : ''"
              :aria-label="`Open photo ${i + 1} of ${images.length}`"
              @click="openPhoto(i)"
            >
              <img :data-tone="img.tone ?? undefined" :src="ideasApi.imageUrl(img.id, { width: 1200, height: 675, fit: 'cover' })" alt="" class="size-full object-cover" />
            </AppButton>
          </div>

          <!-- The idea: the author's words, then its fields as grouped rows -->
          <section class="space-y-3" aria-label="The idea">
            <div class="ios-card p-4 sm:p-5">
              <p class="t-text whitespace-pre-line" data-testid="idea-body">{{ idea.body }}</p>
            </div>
            <AppGroupedList as="dl" data-testid="idea-fields">
              <AppGroupedField label="Status">
                <AppStatusDot :tone="IDEA_STATUS_TONE[idea.status]" :label="IDEA_STATUS_TEXT[idea.status]" />
              </AppGroupedField>
              <AppGroupedField v-if="idea.categoryLabel" label="Category" :value="idea.categoryLabel" />
              <AppGroupedField label="Shared by">
                {{ idea.mine ? "You" : idea.authorLabel }}
                <span v-if="idea.mine && idea.isAnonymous" class="type-meta block">Neighbours see "A neighbour"</span>
                <span v-else-if="can.canRun && idea.isAnonymous" class="type-meta block">Shown to neighbours as "A neighbour"</span>
              </AppGroupedField>
              <AppGroupedField v-if="idea.dateCreated" label="Shared on" :value="day(idea.dateCreated)" />
              <AppGroupedField label="Support">
                <IdeasIdeaSupportButton :idea="idea" :can-support="can.canSupport" :can-withdraw="can.canWithdraw" @changed="onSupport" />
              </AppGroupedField>
              <AppGroupedField v-if="can.reported" label="Your report" data-testid="idea-reported">
                <span class="inline-flex items-center gap-1"><Icon name="lucide:flag" class="size-4" aria-hidden="true" />Sent to the board</span>
              </AppGroupedField>
            </AppGroupedList>
            <p v-if="can.canSupport || can.canWithdraw" class="type-meta px-4">The board can see who supports an idea.</p>
          </section>

          <!-- Where it stands -->
          <section v-if="idea.statusNote" class="ios-card p-4 sm:p-5" aria-labelledby="idea-status-note">
            <h2 id="idea-status-note" class="type-card t-text">{{ idea.statusText }}</h2>
            <p class="mt-1 text-sm t-text-secondary whitespace-pre-line">{{ idea.statusNote }}</p>
            <p v-if="idea.statusChangedAt" class="type-meta mt-2">The board, {{ day(idea.statusChangedAt) }}</p>
          </section>

          <!-- The decision it was put to, and the project it started -->
          <section v-if="idea.decision || idea.project" class="space-y-2" aria-labelledby="idea-outcomes">
            <h2 id="idea-outcomes" class="type-meta px-4">Where it went</h2>
            <AppGroupedList as="ul">
              <li v-if="idea.decision" data-testid="idea-decision">
                <AppGroupedRow
                  :title="idea.decision.title"
                  :meta="`${idea.decision.kind === 'ballot' ? 'Ballot' : 'Poll'} · ${decisionStatusWords(idea.decision.status)}`"
                  :to="decisionHref!"
                  icon="lucide:vote"
                />
                <p v-if="idea.decision.outcome" class="idea-outcome text-sm t-text">{{ idea.decision.outcome }}</p>
                <p v-else-if="idea.decision.status === 'open'" class="idea-outcome text-sm t-text-secondary">The board put this idea to the community. Have your say there.</p>
                <!-- The track above says the board's answer, with the minutes on its Board stop -->
                <DecisionsApprovalReference v-if="idea.decision.status === 'closed' && !hasTrack(detail?.track)" :idea-id="idea.id" class="idea-outcome" />
              </li>
              <li v-if="idea.project" data-testid="idea-project">
                <AppGroupedRow
                  :title="idea.project.title"
                  :meta="`Project · ${PROJECT_STATUS_META[idea.project.status || 'planning']?.label ?? idea.project.status}`"
                  :to="buildOrgPath(`/projects/${idea.project.id}`)"
                  icon="lucide:kanban-square"
                />
              </li>
            </AppGroupedList>
          </section>

          <!-- Discussion: the reply pinned above the tab bar on phones -->
          <section v-if="!idea.isHidden || can.canRun" class="ios-card p-4 sm:p-5">
            <CommentsCommentThread
              target-collection="hoa_ideas"
              :target-id="idea.id"
              :organization-id="selectedOrgId ?? null"
              :is-board="can.canRun"
              :is-member="can.canComment"
              title="Discussion"
              pin-composer
            />
          </section>
        </div>

        <aside class="space-y-6 min-w-0">
          <IdeasIdeaBoard v-if="can.canRun" ref="boardPanel" :detail="detail!" @changed="onBoardChanged" />

          <section v-if="history.length" class="space-y-2" aria-labelledby="idea-history" data-testid="idea-history">
            <h2 id="idea-history" class="type-meta px-4">History</h2>
            <AppGroupedList as="ol">
              <li v-for="e in shownHistory" :key="e.id" class="idea-history__row flex gap-3">
                <span class="idea-history__dot t-bg-subtle rounded-full flex items-center justify-center shrink-0">
                  <Icon :name="e.words.icon" class="size-3.5 t-text-secondary" aria-hidden="true" />
                </span>
                <div class="min-w-0">
                  <p class="text-sm t-text">{{ e.words.text }}</p>
                  <p v-if="e.words.note" class="text-sm t-text-secondary whitespace-pre-line">{{ e.words.note }}</p>
                  <p class="type-meta">
                    {{ day(e.at) }}<template v-if="e.actor"> · {{ e.actor.name }}</template>
                  </p>
                </div>
              </li>
            </AppGroupedList>
            <AppButton
              v-if="history.length > HISTORY_FOLD"
              variant="ghost"
              size="sm"
              :aria-expanded="historyAll"
              data-testid="idea-history-toggle"
              @click="historyAll = !historyAll"
            >
              {{ historyAll ? "Show fewer" : `Show all ${history.length}` }}
            </AppButton>
          </section>
        </aside>
      </div>
    </PageContainer>

    <AppPhotoSheet v-if="images.length" v-model:open="photoOpen" v-model:index="photoIndex" :photos="photos" :title="idea?.title || 'Photos'" />
    <IdeasIdeaForm
      v-if="idea && can && (can.canEdit || can.canEditImages)"
      v-model:open="editing"
      :idea="idea"
      :images="images"
      :editable-fields="can.editableFields"
      :can-edit-images="can.canEditImages"
      :categories="categoryData?.categories ?? []"
      :offered="categoryData?.offered ?? []"
      @saved="onSaved"
    />
    <IdeasIdeaReportSheet v-if="idea && can?.canReport" v-model:open="reporting" :idea-id="idea.id" @reported="onReported" />
  </div>
</template>

<style scoped>
.idea-photos__item {
  aspect-ratio: 16 / 9;
}
.idea-history__row {
  padding: 0.75rem calc(var(--card-inset) + 0.375rem);
}
.idea-history__dot {
  width: 1.75rem;
  height: 1.75rem;
}
.idea-outcome {
  padding: 0 calc(var(--card-inset) + 0.375rem) 0.75rem;
}
</style>
