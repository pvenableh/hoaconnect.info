<script setup lang="ts">
/**
 * Decisions › Open votes and Closed tabs (docs/plan-community-simple.md §2.2; the hub passes the
 * strip in the `tabs` slot). Open votes shows open decisions and drafts; Closed shows closed ones.
 *
 * Decisions (docs/spec-decisions.md, "Pages"): the community's polls and
 * ballots, open first, then drafts for whoever runs them, then closed. Each
 * card opens the decision's page; a draft opens in the editor. The module key
 * and the route stay `polls`.
 */
import type { Poll } from "#core/app/composables/usePolls";

const props = withDefaults(defineProps<{ mode?: "open" | "closed" }>(), { mode: "open" });

const { fetchOrgPolls } = usePolls();
const { buildOrgPath, navigateToOrg } = useOrgNavigation();
const base = useDecisionsBase();

// The route decides who may run these — including a property manager on this
// community's `feedback` grant, which no role check on this page could see.
const { data, status, refresh } = await useAsyncData(useScreenKey("org-polls"), () => fetchOrgPolls(["open", "closed", "draft"]), {
  server: false,
  default: () => ({
    polls: [] as Poll[],
    viewer: { canManage: false, canVote: false, viaGrant: false },
  }),
});
// server: false, so the server renders "idle": count it as loading, or the
// server's empty state and the client's first-render spinner disagree at hydration.
const pending = computed(() => status.value === "idle" || status.value === "pending");

const polls = computed(() => data.value?.polls ?? []);
const canManage = computed(() => data.value?.viewer?.canManage === true);
const viaGrant = computed(() => data.value?.viewer?.viaGrant === true);

const byDeadline = (a: Poll, b: Poll) => String(a.closes_at ?? "9999").localeCompare(String(b.closes_at ?? "9999"));
const openPolls = computed(() => polls.value.filter((p) => p.status === "open").sort(byDeadline));
const coming = computed(() => polls.value.filter((p) => p.status === "draft" && p.shared_at));
const drafts = computed(() => polls.value.filter((p) => p.status === "draft" && !p.shared_at));
const closedPolls = computed(() =>
  polls.value.filter((p) => p.status === "closed").sort((a, b) => String(b.closed_at ?? b.closes_at ?? "").localeCompare(String(a.closed_at ?? a.closes_at ?? "")))
);

/** What this tab lists, so its empty state speaks for the tab, not the whole page. */
const shown = computed(() => (props.mode === "closed" ? closedPolls.value : [...openPolls.value, ...coming.value, ...drafts.value]));

// A shared draft opens on its page, where its questions are; its page links the editor.
const hrefOf = (p: Poll) => buildOrgPath(p.status === "draft" && !p.shared_at && canManage.value ? base.editor(p.id) : base.page(p.id));
const startNew = () => navigateToOrg(base.editor("new"));

// A poll's Vote opens the home's vote sheet; the list reads again once it closes.
const voteId = ref<string | null>(null);
const voted = ref(false);
const sheetClosed = () => {
  voteId.value = null;
  if (voted.value) void refresh();
  voted.value = false;
};

// "+ New → New Poll" and Spotlight land here with ?new=poll: the editor is
// where a decision starts (its route guard turns away anyone who cannot run one).
useCreateIntent("poll", () => void startNew());
</script>

<template>
  <div class="min-h-screen t-bg t-text t-transition">
    <PageContainer class="space-y-6">
      <AppPageHeader
        title="Decisions"
        description="What the community is asked: polls for a view, ballots that decide."
        :primary="canManage ? { label: 'New decision', icon: 'lucide:plus', testid: 'decision-new', onSelect: startNew } : undefined"
      >
        <!-- Always given: AppPageHeader reads its slots once, before viaGrant loads. -->
        <template #meta>
          <p v-if="viaGrant" class="text-sm t-text-muted mt-1">
            You can see these because this community granted your management company access to its feedback.
          </p>
        </template>
      </AppPageHeader>
      <slot name="tabs" />

      <div v-if="pending" class="py-16 flex justify-center"><span class="spinner-ios" role="status" aria-label="Loading decisions" /></div>

      <template v-else-if="shown.length">
        <section v-if="mode === 'open' && openPolls.length" class="space-y-3" aria-labelledby="decisions-open">
          <h2 id="decisions-open" class="type-section t-text">Open</h2>
          <DecisionsDecisionCard v-for="p in openPolls" :key="p.id" :decision="p" :to="hrefOf(p)" @vote="(id) => (voteId = id)" />
        </section>

        <section v-if="mode === 'open' && coming.length" class="space-y-3" aria-labelledby="decisions-coming">
          <h2 id="decisions-coming" class="type-section t-text">Coming to a vote</h2>
          <p class="text-sm t-text-muted">Read the options and ask questions before voting starts.</p>
          <DecisionsDecisionCard v-for="p in coming" :key="p.id" :decision="p" :to="hrefOf(p)" />
        </section>

        <section v-if="mode === 'open' && drafts.length" class="space-y-3" aria-labelledby="decisions-drafts">
          <h2 id="decisions-drafts" class="type-section t-text">Drafts</h2>
          <p class="text-sm t-text-muted">Only whoever runs decisions sees a draft. Open it to put it to the community.</p>
          <DecisionsDecisionCard v-for="p in drafts" :key="p.id" :decision="p" :to="hrefOf(p)" />
        </section>

        <section v-if="mode === 'closed' && closedPolls.length" class="space-y-3" aria-labelledby="decisions-closed">
          <h2 id="decisions-closed" class="type-section t-text">Closed</h2>
          <DecisionsDecisionCard v-for="p in closedPolls" :key="p.id" :decision="p" :to="hrefOf(p)" />
        </section>
      </template>

      <div v-else class="ios-card">
        <AppEmptyState
          icon="lucide:vote"
          :title="mode === 'closed' ? 'No closed votes yet' : canManage ? 'Ask the community something' : 'Nothing to decide right now'"
          :description="
            mode === 'closed'
              ? 'A vote appears here once it has closed, with its result.'
              : canManage
              ? 'A poll asks members for their view. A ballot gives each unit one vote, with a quorum and a pass mark if you set them, and closes itself at its deadline.'
              : 'When the board puts a question to the community, it appears here.'
          "
          size="sm"
        >
          <template v-if="canManage" #actions>
            <AppButton @click="startNew">
              <Icon name="lucide:plus" class="size-4 mr-1.5" />
              New decision
            </AppButton>
          </template>
        </AppEmptyState>
      </div>

      <HomeVoteSheet :poll-id="voteId" @voted="voted = true" @close="sheetClosed" />
    </PageContainer>
  </div>
</template>
