<script setup lang="ts">
/**
 * One idea (docs/spec-ideas.md, "Pages" › Idea page): its photos (a lightbox),
 * the idea in the author's words, who shared it, support, its status with the
 * board's note, the history, the decision it was put to (with the outcome once
 * closed) and the project it started, report, and the discussion. Whoever runs
 * ideas also gets the Board panel.
 *
 * Everything shown is what `GET /api/org/ideas/:id` built for this caller,
 * including what they may do (`can`), so the page decides nothing itself. An
 * idea the caller may not see is a 404 there, and "not available" here.
 */
import { toast } from "vue-sonner";
import type { IdeaDetail, IdeaEvent } from "#core/app/composables/useIdeas";
import { useIdeas } from "#core/app/composables/useIdeas";
import { PROJECT_STATUS_META } from "#core/app/composables/useProjects";
import { IDEA_STATUS_TEXT } from "#core/shared/ideas/status";
import { HIDDEN_NOTE_PREFIX } from "#core/shared/ideas/moderation";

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
      code === 404 || code === 403 ? "This idea isn't available to you. It may have been removed or hidden." : e?.data?.statusMessage || "Couldn't load this idea.";
  } finally {
    loaded.value = true;
  }
}
onMounted(load);
watch(ideaId, load);

const idea = computed(() => detail.value?.idea ?? null);
const can = computed(() => detail.value?.can ?? null);
const images = computed(() => detail.value?.images ?? []);
const lightboxImages = computed(() =>
  images.value.map((img, i) => ({
    id: img.id,
    type: img.type,
    title: null,
    filename: null,
    width: img.width,
    height: img.height,
    sort: i,
    url: ideasApi.imageUrl(img.id),
  }))
);
const lightboxOpen = ref(false);
const lightboxIndex = ref(0);
function openPhoto(i: number) {
  lightboxIndex.value = i;
  lightboxOpen.value = true;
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

// ---- Support ----
function onSupport(state: { supported: boolean; supportCount: number }) {
  if (!detail.value) return;
  detail.value = { ...detail.value, idea: { ...detail.value.idea, ...state }, can: { ...detail.value.can, canSupport: !state.supported, canWithdraw: state.supported } };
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
  try {
    await ideasApi.remove(i.id);
    toast.success("Idea deleted");
    await navigateToOrg("/ideas");
  } catch (e: any) {
    toast.error(e?.data?.statusMessage || "Couldn't delete it.");
  }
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

async function onBoardChanged() {
  await Promise.all([load(), refreshCategories()]);
}

useHead(() => ({ title: idea.value?.title ? `${idea.value.title} · Ideas` : "Idea" }));
</script>

<template>
  <div class="min-h-screen t-bg t-text">
    <PageContainer class="space-y-6">
      <!-- allow-page-title: an idea's page is titled with the idea, under the Ideas entry -->
      <AppPageHeader :title="idea?.title || 'Idea'" :back-to="buildOrgPath('/ideas')" back-label="Ideas">
        <template v-if="idea && can && (can.canEdit || can.canEditImages || can.canDelete)" #actions>
          <AppButton v-if="can.canEdit || can.canEditImages" variant="outline" data-testid="idea-edit" @click="editing = true">
            <Icon name="lucide:pencil" class="size-4 mr-1.5" />
            Edit
          </AppButton>
          <AppButton v-if="can.canDelete" variant="outline" data-testid="idea-delete" @click="onDelete">
            <Icon name="lucide:trash-2" class="size-4 mr-1.5" />
            Delete
          </AppButton>
        </template>
      </AppPageHeader>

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
        <div class="lg:col-span-2 space-y-6 min-w-0">
          <div v-if="idea.isHidden" class="ios-card p-4 flex items-start gap-2" role="status" data-testid="idea-hidden">
            <Icon name="lucide:eye-off" class="size-4 mt-0.5 shrink-0 t-text-muted" aria-hidden="true" />
            <p class="text-sm t-text-secondary">
              Hidden from members by the board<template v-if="idea.hiddenReason">: {{ idea.hiddenReason }}</template>. Only you{{ can.canRun ? ", its author" : "" }} and whoever runs ideas can see it.
            </p>
          </div>

          <!-- Photos -->
          <div v-if="images.length" class="idea-photos grid gap-2" :class="images.length > 1 ? 'grid-cols-2' : 'grid-cols-1'">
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
              <img :src="ideasApi.imageUrl(img.id, { width: 1200, height: 675, fit: 'cover' })" alt="" class="size-full object-cover" />
            </AppButton>
          </div>

          <!-- The idea -->
          <section class="ios-card p-4 sm:p-5 space-y-4" aria-label="The idea">
            <div class="flex flex-wrap items-center gap-2">
              <IdeasIdeaStatusChip :status="idea.status" />
              <span class="type-label t-text-muted">{{ idea.categoryLabel }}</span>
            </div>
            <p class="t-text whitespace-pre-line" data-testid="idea-body">{{ idea.body }}</p>
            <p class="text-sm t-text-muted">
              Shared by <span class="t-text-secondary font-medium">{{ idea.mine ? "you" : idea.authorLabel }}</span>
              <template v-if="idea.mine && idea.isAnonymous"> (neighbours see "A neighbour")</template>
              <template v-else-if="can.canRun && idea.isAnonymous"> (shown to neighbours as "A neighbour")</template>
              <template v-if="idea.dateCreated"> on {{ day(idea.dateCreated) }}</template>
            </p>
            <div class="flex flex-wrap items-end justify-between gap-3 border-t t-border pt-4">
              <IdeasIdeaSupportButton :idea="idea" :can-support="can.canSupport" :can-withdraw="can.canWithdraw" size="md" hint @changed="onSupport" />
              <template v-if="can.canReport || can.reported">
                <p v-if="can.reported" class="text-sm t-text-muted inline-flex items-center gap-1" data-testid="idea-reported">
                  <Icon name="lucide:flag" class="size-4" aria-hidden="true" />Reported
                </p>
                <AppButton v-else variant="ghost" size="sm" data-testid="idea-report" @click="reporting = true">
                  <Icon name="lucide:flag" class="size-4 mr-1.5" />
                  Report
                </AppButton>
              </template>
            </div>
          </section>

          <!-- Where it stands -->
          <section v-if="idea.statusNote" class="ios-card p-4 sm:p-5" aria-labelledby="idea-status-note">
            <h2 id="idea-status-note" class="type-card t-text">{{ idea.statusText }}</h2>
            <p class="mt-1 text-sm t-text-secondary whitespace-pre-line">{{ idea.statusNote }}</p>
            <p v-if="idea.statusChangedAt" class="mt-2 text-xs t-text-muted">The board, {{ day(idea.statusChangedAt) }}</p>
          </section>

          <section v-if="idea.decision" class="ios-card p-4 sm:p-5 space-y-1" aria-labelledby="idea-decision" data-testid="idea-decision">
            <p class="type-label t-text-muted">{{ idea.decision.kind === "ballot" ? "Ballot" : "Poll" }} · {{ decisionStatusWords(idea.decision.status) }}</p>
            <h2 id="idea-decision" class="type-card t-text">
              <NuxtLink :to="decisionHref!" class="hover:underline">{{ idea.decision.title }}</NuxtLink>
            </h2>
            <p v-if="idea.decision.outcome" class="text-sm t-text">{{ idea.decision.outcome }}</p>
            <p v-else-if="idea.decision.status === 'open'" class="text-sm t-text-secondary">The board put this idea to the community. Have your say there.</p>
          </section>

          <section v-if="idea.project" class="ios-card p-4 sm:p-5 space-y-1" aria-labelledby="idea-project" data-testid="idea-project">
            <p class="type-label t-text-muted">Project · {{ PROJECT_STATUS_META[idea.project.status || "planning"]?.label ?? idea.project.status }}</p>
            <h2 id="idea-project" class="type-card t-text">
              <NuxtLink :to="buildOrgPath(`/projects/${idea.project.id}`)" class="hover:underline">{{ idea.project.title }}</NuxtLink>
            </h2>
          </section>

          <!-- Discussion -->
          <section v-if="!idea.isHidden || can.canRun" class="ios-card p-4 sm:p-5">
            <CommentsCommentThread
              target-collection="hoa_ideas"
              :target-id="idea.id"
              :organization-id="selectedOrgId ?? null"
              :is-board="can.canRun"
              :is-member="can.canComment"
              title="Discussion"
            />
          </section>
        </div>

        <aside class="space-y-6 min-w-0">
          <IdeasIdeaBoard v-if="can.canRun" :detail="detail!" @changed="onBoardChanged" />

          <section v-if="history.length" class="ios-card p-4 sm:p-5" aria-labelledby="idea-history" data-testid="idea-history">
            <h2 id="idea-history" class="type-card t-text">History</h2>
            <ol class="mt-3 space-y-3">
              <li v-for="e in history" :key="e.id" class="flex gap-3">
                <span class="idea-history__dot t-bg-subtle rounded-full flex items-center justify-center shrink-0">
                  <Icon :name="e.words.icon" class="size-3.5 t-text-secondary" aria-hidden="true" />
                </span>
                <div class="min-w-0">
                  <p class="text-sm t-text">{{ e.words.text }}</p>
                  <p v-if="e.words.note" class="text-sm t-text-secondary whitespace-pre-line">{{ e.words.note }}</p>
                  <p class="text-xs t-text-muted">
                    {{ day(e.at) }}<template v-if="e.actor"> · {{ e.actor.name }}</template>
                  </p>
                </div>
              </li>
            </ol>
          </section>
        </aside>
      </div>
    </PageContainer>

    <DecisionsImageLightbox v-if="images.length" v-model:open="lightboxOpen" v-model:index="lightboxIndex" :images="lightboxImages" :title="idea?.title || 'Photos'" />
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
.idea-history__dot {
  width: 1.75rem;
  height: 1.75rem;
}
</style>
