<script setup lang="ts">
/**
 * Decisions › Ideas tab (docs/plan-community-simple.md §2.2). Was the Ideas page; `/ideas` now
 * redirects to `/polls?tab=ideas`. The hub passes the tab strip in the `tabs` slot.
 *
 * Ideas (docs/spec-ideas.md, "Pages" › Ideas board): what members would like
 * the community to do. Anyone active shares an idea in a sheet, supports
 * others' and talks them over; the board moves them to a vote or a project
 * from each idea's page. "Your ideas" sits above the board, as on the 1033
 * board this comes from. Whoever runs ideas also edits the categories here,
 * where they are used, and sees the open reports in a "Reported ideas" strip
 * at the top (Decided 12), the Moderation page being admin-only.
 *
 * Phone-first (docs/plan-ux-rollout.md W4.1): "Share an idea" is the header's
 * one primary and Categories sits behind ⋯. Below 768 px "Your ideas" and the
 * board are grouped lists (`IdeasIdeaRow`, support as each row's trailing
 * control) and the filters are one Filter button and sheet with applied
 * filters as chips (`IdeasIdeaFilters`); from 768 px the strip, the card grid
 * and the inline selects stay.
 *
 * Every idea shown is what `GET /api/org/ideas` built for this caller, so an
 * anonymous idea's author never reaches a member's browser.
 */
import type { Idea, IdeaCategories, IdeaList } from "#core/app/composables/useIdeas";
import { IDEA_STATUSES, type IdeaStatus } from "#core/shared/ideas/records";
import { IDEA_STATUS_TEXT } from "#core/shared/ideas/status";
import type { IdeaSort } from "#core/shared/ideas/view";
import type { HeaderMoreItem, SplitItem } from "~/components/App/header-types";
import { failureReason } from "#core/shared/failure-reason";

const ideasApi = useIdeas();
const { buildOrgPath } = useOrgNavigation();
await useSelectedOrg();

const ALL = "all";
const category = ref<string>(ALL);
const status = ref<string>(ALL);
const sort = ref<IdeaSort>("new");

const EMPTY_LIST: IdeaList = { ideas: [], query: {} as IdeaList["query"], viewer: { canRun: false, canSubmit: false } };
const EMPTY_CATS: IdeaCategories = { categories: [], offered: [], canEdit: false };

const {
  data: board,
  status: boardStatus,
  error: boardError,
  refresh: refreshBoard,
} = await useAsyncData(
  useScreenKey("ideas-board"),
  () =>
    ideasApi.list({
      category: category.value === ALL ? null : category.value,
      status: status.value === ALL ? null : (status.value as IdeaStatus),
      sort: sort.value,
    }),
  { server: false, watch: [category, status, sort], default: () => EMPTY_LIST }
);
const { data: mineList, refresh: refreshMine } = await useAsyncData(useScreenKey("ideas-mine"), () => ideasApi.list({ mine: true, sort: "updated" }), {
  server: false,
  default: () => EMPTY_LIST,
});
const { data: cats, refresh: refreshCats } = await useAsyncData(useScreenKey("ideas-categories"), () => ideasApi.categories(), {
  server: false,
  default: () => EMPTY_CATS,
});
// server: false, so the server renders "idle": count it as loading, or the
// server's empty state and the client's first-render spinner disagree at hydration.
const pending = computed(() => boardStatus.value === "idle" || boardStatus.value === "pending");

const ideas = computed(() => board.value?.ideas ?? []);
const boardErrorText = computed(() => failureReason(boardError.value, "The board could not be loaded."));
const mine = computed(() => mineList.value?.ideas ?? []);
const canSubmit = computed(() => board.value?.viewer.canSubmit === true);
const canRun = computed(() => board.value?.viewer.canRun === true);
const canEditCategories = computed(() => cats.value?.canEdit === true);
const filtered = computed(() => category.value !== ALL || status.value !== ALL);

const categoryItems = computed(() => (cats.value?.categories ?? []).filter((c) => !c.archived));
const statusItems = IDEA_STATUSES.map((s) => ({ value: s, label: IDEA_STATUS_TEXT[s] }));
const sortItems: { value: IdeaSort; label: string }[] = [
  { value: "new", label: "Newest" },
  { value: "supported", label: "Most supported" },
  { value: "updated", label: "Recently updated" },
];

const categoryChoices = computed(() => categoryItems.value.map((c) => ({ value: c.id, label: c.label })));

const hrefOf = (i: Idea) => buildOrgPath(`/ideas/${i.id}`);

/** Support given or taken back on a card: the route's count, on both lists. */
function onSupport(id: string, state: { supported: boolean; supportCount: number }) {
  for (const l of [board.value, mineList.value]) {
    const i = l?.ideas.find((x) => x.id === id) as { supported: boolean; supportCount: number } | undefined;
    if (i) Object.assign(i, state);
  }
}

const sharing = ref(false);
// A page's ideas block links here with ?share=1 (docs/spec-pages.md): open
// the sheet once the board says this caller may share.
const route = useRoute();
if (import.meta.client) {
  watch(
    canSubmit,
    (ok) => {
      if (ok && route.query.share === "1") sharing.value = true;
    },
    { immediate: true }
  );
}
const editingCategories = ref(false);

// The calm header: one primary (Share an idea), Categories behind ⋯. Props, not
// slots: AppPageHeader reads its slots once, before the board says who may do what.
const headerPrimary = computed<SplitItem | undefined>(() =>
  canSubmit.value ? { label: "Share an idea", icon: "lucide:plus", testid: "idea-new", onSelect: () => (sharing.value = true) } : undefined
);
const headerMore = computed<HeaderMoreItem[]>(() =>
  canEditCategories.value
    ? [{ label: "Categories", icon: "lucide:tags", testid: "idea-categories-open", onSelect: () => (editingCategories.value = true) }]
    : []
);
async function onShared(id: string) {
  await Promise.all([refreshBoard(), refreshMine()]);
  await navigateTo(buildOrgPath(`/ideas/${id}`));
}
async function onCategoriesChanged() {
  await Promise.all([refreshCats(), refreshBoard()]);
}
/** A report dismissed or an idea hidden from the strip: the board and "Your ideas" may have changed. */
async function onReportsChanged() {
  await Promise.all([refreshBoard(), refreshMine()]);
}
function clearFilters() {
  category.value = ALL;
  status.value = ALL;
}

useHead({ title: "Decisions" });
</script>

<template>
  <div class="min-h-screen t-bg t-text t-transition">
    <PageContainer class="space-y-6">
      <AppPageHeader
        title="Decisions"
        description="Share what you would like the community to do. Support your neighbours' ideas; the board can put them to a vote or start a project."
        :primary="headerPrimary"
        :more="headerMore"
      />
      <slot name="tabs" />

      <!-- Reported ideas, for whoever runs ideas (Decided 12: Moderation is admin-only) -->
      <IdeasIdeaReportsSection v-if="canRun" variant="board" @changed="onReportsChanged" />

      <!-- Your ideas, above the board (the 1033 board's "Your submissions"):
           a grouped list on phones, the strip of cards from 768 px. -->
      <section v-if="mine.length" class="space-y-3" aria-labelledby="ideas-mine">
        <h2 id="ideas-mine" class="type-section t-text">Your ideas</h2>
        <AppGroupedList as="ul" class="md:hidden" data-testid="ideas-mine-phone">
          <IdeasIdeaRow v-for="i in mine" :key="i.id" :idea="i" :to="hrefOf(i)" :can-submit="canSubmit" :data-mine-idea="i.id" />
        </AppGroupedList>
        <div class="ideas-strip hidden md:flex gap-3 overflow-x-auto pb-1">
          <NuxtLink
            v-for="i in mine"
            :key="i.id"
            :to="hrefOf(i)"
            class="ios-card ios-press shrink-0 p-3 space-y-1.5 ideas-strip__item"
            :data-mine-idea="i.id"
          >
            <IdeasIdeaStatusChip :status="i.status" />
            <p class="type-card t-text line-clamp-2">{{ i.title }}</p>
            <p class="type-meta">
              {{ i.supportCount }} {{ i.supportCount === 1 ? "supporter" : "supporters" }} · {{ i.commentCount }}
              {{ i.commentCount === 1 ? "comment" : "comments" }}<template v-if="i.isHidden"> · Hidden</template>
            </p>
          </NuxtLink>
        </div>
      </section>

      <!-- Filters and sort. Phones: one Filter button, a sheet, applied filters as chips;
           the desk keeps one Select each (plan §2.3). -->
      <IdeasIdeaFilters
        v-model:category="category"
        v-model:status="status"
        v-model:sort="sort"
        class="md:hidden"
        :all="ALL"
        :category-items="categoryChoices"
        :status-items="statusItems"
        :sort-items="sortItems"
      />
      <div class="ideas-filters hidden md:flex md:flex-wrap md:items-center gap-2">
        <Select v-model="category">
          <AppSelectTrigger class="w-44" aria-label="Category" data-testid="ideas-filter-category">
            <SelectValue />
          </AppSelectTrigger>
          <AppSelectContent>
            <SelectItem :value="ALL">All categories</SelectItem>
            <SelectItem v-for="c in categoryItems" :key="c.id" :value="c.id">{{ c.label }}</SelectItem>
            <SelectItem value="none">No category</SelectItem>
          </AppSelectContent>
        </Select>
        <Select v-model="status">
          <AppSelectTrigger class="w-44" aria-label="Status" data-testid="ideas-filter-status">
            <SelectValue />
          </AppSelectTrigger>
          <AppSelectContent>
            <SelectItem :value="ALL">Any status</SelectItem>
            <SelectItem v-for="s in statusItems" :key="s.value" :value="s.value">{{ s.label }}</SelectItem>
          </AppSelectContent>
        </Select>
        <Select v-model="sort">
          <AppSelectTrigger class="w-44 ml-auto" aria-label="Sort" data-testid="ideas-sort">
            <SelectValue />
          </AppSelectTrigger>
          <AppSelectContent>
            <SelectItem v-for="s in sortItems" :key="s.value" :value="s.value">{{ s.label }}</SelectItem>
          </AppSelectContent>
        </Select>
      </div>

      <div v-if="pending" class="py-16 flex justify-center"><span class="spinner-ios" role="status" aria-label="Loading ideas" /></div>

      <div v-else-if="boardError" class="ios-card">
        <AppEmptyState icon="lucide:lightbulb-off" title="Ideas aren't available" :description="boardErrorText" size="sm">
          <template #actions>
            <AppButton variant="outline" @click="refreshBoard()">Try again</AppButton>
          </template>
        </AppEmptyState>
      </div>

      <section v-else-if="ideas.length" aria-label="The board">
        <!-- Phones: one grouped list, support as each row's trailing control. -->
        <AppGroupedList as="ul" class="md:hidden" data-testid="ideas-board-phone">
          <IdeasIdeaRow v-for="i in ideas" :key="i.id" :idea="i" :to="hrefOf(i)" :can-submit="canSubmit" @support-changed="onSupport(i.id, $event)" />
        </AppGroupedList>
        <div class="ideas-grid hidden md:grid gap-4 md:grid-cols-2 xl:grid-cols-3">
          <IdeasIdeaCard v-for="i in ideas" :key="i.id" :idea="i" :to="hrefOf(i)" :can-submit="canSubmit" :can-run="canRun" @support-changed="onSupport(i.id, $event)" />
        </div>
      </section>

      <div v-else class="ios-card">
        <AppEmptyState
          v-if="filtered"
          variant="search"
          icon="lucide:lightbulb"
          title="Nothing matches"
          description="No idea has this category and status."
          size="sm"
        >
          <template #actions>
            <AppButton variant="outline" @click="clearFilters">Show every idea</AppButton>
          </template>
        </AppEmptyState>
        <AppEmptyState
          v-else
          icon="lucide:lightbulb"
          title="No ideas yet. Be the first to share one."
          :description="canRun ? 'Members share ideas here. You can move each one to a vote or a project from its page.' : 'A bench, a garden, a better way to do things: share it and see who agrees.'"
          size="sm"
        >
          <template v-if="canSubmit" #actions>
            <AppButton @click="sharing = true">
              <Icon name="lucide:plus" class="size-4 mr-1.5" />
              Share an idea
            </AppButton>
          </template>
        </AppEmptyState>
      </div>
    </PageContainer>

    <IdeasIdeaForm v-model:open="sharing" :categories="cats?.categories ?? []" :offered="cats?.offered ?? []" @saved="onShared" />
    <IdeasIdeaCategoriesSheet
      v-if="canEditCategories"
      v-model:open="editingCategories"
      :categories="cats?.categories ?? []"
      @changed="onCategoriesChanged"
    />
  </div>
</template>

<style scoped>
.ideas-strip__item {
  width: 14rem;
}
</style>
