<script setup lang="ts">
/**
 * One decision (docs/spec-decisions.md, "Pages" › Decision page): the cover
 * and the case (`body`, sanitized on write so it renders as HTML), the rules
 * in words, turnout, the rich options with a Vote button each that asks
 * first, the caller's unit's vote with who set it and its log (its owners
 * only), the outcome and tally once closed, and the comments.
 *
 * Everything shown is what `GET /api/org/polls/:id` built for this caller, so
 * the page never counts or names anything itself. A decision the caller may
 * not see (a draft, an audience that does not reach them) is a 404 there, and
 * "not available" here.
 */
import { toast } from "vue-sonner";
import type { Poll, PollViewer } from "#core/app/composables/usePolls";
import { hasTrack, type TrackFacts } from "#core/shared/track/stage";
import { isComingToAVote, VOTE_REFUSAL_TEXT } from "#core/shared/decisions/access";
import { awaitsYourVote, deadlineWords, logWords, voteConfirm } from "#core/shared/decisions/display";
import { removedOptionQuestions, type OptionQuestion } from "#core/shared/decisions/questions";
import type { CostShare } from "#core/shared/decisions/cost-share";
import { rulesSentence } from "#core/shared/decisions/opening";
import { weightingSentence } from "#core/shared/decisions/weighting";
import { failureReason } from "#core/shared/failure-reason";

definePageMeta({
  middleware: ["auth", "subscription"],
  layout: "auth",
});

const route = useRoute();
const pollId = computed(() => String(route.params.id ?? ""));
const { getDecision, vote, withdraw, closePoll, reopenPoll } = usePolls();
const { confirm, alert } = useConfirm();
const { buildOrgPath } = useOrgNavigation();
const base = useDecisionsBase();
await useSelectedOrg();

const decision = ref<Poll | null>(null);
const viewer = ref<PollViewer | null>(null);
/** The idea it was put from (docs/spec-ideas.md, "From an idea"), when the caller may see it. */
const fromIdea = ref<{ id: string; title: string } | null>(null);
const track = ref<TrackFacts | null>(null);
const questions = ref<OptionQuestion[]>([]);
/** An owner's part of an option's cost. */
const costShare = ref<CostShare | null>(null);
const loadError = ref<string | null>(null);
const loaded = ref(false);

async function load() {
  loadError.value = null;
  try {
    const answer = await getDecision(pollId.value);
    decision.value = answer.decision;
    viewer.value = answer.viewer;
    fromIdea.value = answer.idea ?? null;
    track.value = answer.track ?? null;
    costShare.value = answer.costShare ?? null;
    questions.value = answer.questions ?? [];
  } catch (e: any) {
    const code = e?.statusCode ?? e?.status;
    // A reread after a vote that could not be read keeps what is on screen.
    if (decision.value?.id === pollId.value && code !== 404 && code !== 403) return;
    decision.value = null;
    track.value = null;
    loadError.value =
      code === 404 || code === 403
        ? "This decision isn't available to you. It may be a draft, or not put to you."
        : failureReason(e, "Couldn't load this decision.");
  } finally {
    loaded.value = true;
  }
}
onMounted(load);
watch(pollId, load);

const d = computed(() => decision.value);
const canManage = computed(() => viewer.value?.canManage === true);
// Whoever starts projects sees a closed decision's board approval too (the route decides what they may do).
const access = useCurrentDomainAccess();
const seesApproval = computed(() => canManage.value || access.canWorkArea("projects"));
const isBallot = computed(() => d.value?.kind === "ballot");
const closed = computed(() => d.value?.status === "closed");
const draft = computed(() => d.value?.status === "draft");
/** Questions about an option the editor has since removed: kept, and still answered. */
const removedQuestions = computed(() => removedOptionQuestions(questions.value, (d.value?.options ?? []).map((o) => o.key)));
/** A draft shared as "Coming to a vote": read and asked about, not voted on. */
const coming = computed(() => !!d.value && isComingToAVote(d.value));
const results = computed(() => d.value?.results ?? null);

const when = (iso: string) =>
  new Date(iso).toLocaleString("en-US", { weekday: "short", month: "short", day: "numeric", hour: "numeric", minute: "2-digit" });
const day = (iso: string) => new Date(iso).toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric" });

// ---- The rules, in words ----
const facts = computed(() => {
  const x = d.value;
  if (!x) return [];
  const out: { icon: string; text: string }[] = [];
  out.push({ icon: "lucide:calendar-clock", text: deadlineWords(x, when) });
  if (x.kind === "ballot") {
    out.push({ icon: "lucide:home", text: "A ballot: one vote per unit, cast by any of its current owners, or a representative the board lets vote, and changeable until the deadline." });
    if (x.weighting) out.push({ icon: "lucide:scale", text: weightingSentence(x.weighting, x.eligible_weight ?? x.eligible_units ?? 0) });
    out.push({
      icon: "lucide:gavel",
      text: rulesSentence({
        weighting: x.weighting ?? "unit",
        quorumPercent: x.quorum_percent,
        thresholdPercent: x.threshold_percent,
        thresholdBase: (x.threshold_base as any) ?? null,
      }),
    });
    out.push({ icon: "lucide:eye-off", text: "Counts stay hidden from everyone, the board included, until voting closes." });
  } else {
    out.push({
      icon: "lucide:users",
      text: x.allow_multiple ? "A poll: one vote per member, and you may choose more than one option." : "A poll: one vote per member, changeable until it closes.",
    });
    out.push({
      icon: "lucide:eye",
      text: x.results_visibility === "after_close" ? "Results show when voting closes." : "Results show once you have voted.",
    });
  }
  if (x.is_anonymous) out.push({ icon: "lucide:user-x", text: "Anonymous: nobody's participation is shown." });
  return out;
});

// ---- The caller's own vote ----
const you = computed(() => d.value?.you ?? null);
const unitId = ref<string | null>(null);
watch(
  () => you.value?.units,
  (units) => {
    if (!units?.some((u) => u.unitId === unitId.value)) unitId.value = units?.[0]?.unitId ?? null;
  },
  { immediate: true }
);
const unit = computed(() => you.value?.units.find((u) => u.unitId === unitId.value) ?? null);
const chosenKeys = computed<string[]>(() => {
  if (isBallot.value) return unit.value?.vote ? [unit.value.vote.optionId] : [];
  return you.value?.mine?.optionIds ?? [];
});
const canVote = computed(
  () => (isBallot.value && unit.value ? unit.value.canVote : you.value?.canVote === true) && d.value?.status === "open"
);
const notVoting = computed(() => {
  const x = d.value;
  if (!x || x.status !== "open" || canVote.value) return null;
  const r = (isBallot.value && unit.value ? unit.value.refusal : null) ?? you.value?.refusal;
  if (r === "past_deadline") return VOTE_REFUSAL_TEXT.past_deadline;
  if (r === "set_by_other") return VOTE_REFUSAL_TEXT.set_by_other;
  if (canManage.value) return "You run this decision. Only members it is put to vote on it.";
  return r ? VOTE_REFUSAL_TEXT[r] : null;
});
const unitItems = computed(() => (you.value?.units ?? []).map((u) => ({ value: u.unitId, label: `Unit ${u.unitNumber ?? "—"}` })));

/** The option pressed; one vote at a time. */
const voting = useSaving();
async function onVote(key: string) {
  const x = d.value;
  if (!x || voting.active.value || !canVote.value) return;
  const c = voteConfirm(x, key, unitId.value);
  if (c.unchanged) {
    await alert({ title: c.title, body: c.body });
    return;
  }
  if (!(await confirm({ title: c.title, body: c.body, confirmLabel: c.confirmLabel }))) return;
  await voting.run(key, async () => {
    try {
      const answer = c.optionIds.length ? await vote(x, c.optionIds, isBallot.value ? unitId.value : null) : await withdraw(x);
      if (answer?.decision) decision.value = answer.decision;
      toast.success(answer?.action === "withdrawn" ? "Vote withdrawn" : answer?.action === "changed" ? "Vote changed" : "Vote cast");
    } catch (e: any) {
      toast.error(failureReason(e, "Your vote could not be saved. Try again."));
      await load();
    }
  });
}

// ---- Vote, from the header (docs/plan-ux-rollout.md W1.5) ----
// A poll waiting on the caller's vote opens the home's vote sheet; a ballot
// is binding, so its Vote brings the options (each asks first) into view.
const voteSheetId = ref<string | null>(null);
const headerVote = computed(() => {
  const x = d.value;
  if (!x || !awaitsYourVote(x)) return undefined;
  return {
    label: "Vote",
    icon: "lucide:vote",
    testid: "decision-header-vote",
    onSelect: () => {
      if (x.kind === "ballot") {
        const el = document.getElementById("decision-options");
        el?.scrollIntoView({ behavior: matchMedia("(prefers-reduced-motion: reduce)").matches ? "auto" : "smooth", block: "start" });
        el?.focus({ preventScroll: true });
      } else voteSheetId.value = x.id;
    },
  };
});
const voteSheetClosed = () => {
  voteSheetId.value = null;
  void load();
};

/** An open ballot's turnout as a meter; anything else says it in words. */
const meter = computed(() => {
  const t = results.value?.turnout;
  return d.value?.status === "open" && isBallot.value && t?.eligibleUnits
    ? { voted: t.voted, eligible: t.eligibleUnits, sentence: t.sentence }
    : null;
});

const comparing = ref(false);
watch(pollId, () => (comparing.value = false));

const resultOf = (key: string) => results.value?.options?.find((o) => o.key === key) ?? null;

// ---- Running it ----
const running = useSaving();
async function onClose() {
  const x = d.value;
  if (!x) return;
  const ok = await confirm({
    title: `Close ${isBallot.value ? "this ballot" : "this poll"} now?`,
    body: isBallot.value
      ? "Voting stops and the result is recorded in the Community Ledger. A closed ballot cannot be reopened."
      : "Voting stops and the result is recorded in the Community Ledger. You can reopen a poll later.",
    confirmLabel: "Close voting",
  });
  if (!ok) return;
  await running.run("close", async () => {
    try {
      await closePoll(x.id);
      toast.success("Voting closed");
      await load();
    } catch (e: any) {
      toast.error(failureReason(e, "Couldn't close it."));
    }
  });
}
async function onReopen() {
  const x = d.value;
  if (!x) return;
  const ok = await confirm({
    title: "Reopen this poll?",
    body: "Members can vote again. The ledger records that the result was set aside.",
    confirmLabel: "Reopen",
  });
  if (!ok) return;
  await running.run("reopen", async () => {
    try {
      await reopenPoll(x.id);
      toast.success("Poll reopened");
      await load();
    } catch (e: any) {
      toast.error(failureReason(e, "Couldn't reopen it."));
    }
  });
}

useHead(() => ({ title: d.value?.title ? `${d.value.title} · Decisions` : "Decision" }));
</script>

<template>
  <div class="min-h-screen t-bg t-text">
    <PageContainer class="space-y-6">
      <AppPageHeader
        :title="d?.title || 'Decision'"
        :description="d?.description || undefined"
        :back-to="buildOrgPath(base.list())"
        back-label="Decisions"
        :primary="headerVote"
      >
        <!-- Always given: AppPageHeader reads its slots once, before the decision loads. -->
        <template #actions>
          <template v-if="d && canManage">
            <AppButton v-if="!closed" as-child variant="outline">
              <NuxtLink :to="buildOrgPath(base.editor(d.id))" data-testid="decision-edit">
                <Icon name="lucide:pencil" class="size-4 mr-1.5" />
                {{ draft ? "Edit draft" : "Edit" }}
              </NuxtLink>
            </AppButton>
            <AppButton v-if="d.status === 'open'" variant="outline" :saving="running.is('close')" data-testid="decision-close" @click="onClose">
              <Icon name="lucide:lock" class="size-4 mr-1.5" />
              Close voting
            </AppButton>
            <AppButton v-if="closed && !isBallot" variant="outline" :saving="running.is('reopen')" @click="onReopen">
              <Icon name="lucide:rotate-ccw" class="size-4 mr-1.5" />
              Reopen poll
            </AppButton>
          </template>
        </template>
      </AppPageHeader>

      <div v-if="!loaded" class="flex justify-center py-16">
        <span class="spinner-ios" role="status" aria-label="Loading decision" />
      </div>

      <div v-else-if="!d" class="ios-card">
        <AppEmptyState icon="lucide:vote" title="Decision not available" :description="loadError || 'This decision could not be loaded.'" size="sm">
          <template #actions>
            <AppButton as-child variant="outline">
              <NuxtLink :to="buildOrgPath(base.list())">Back to decisions</NuxtLink>
            </AppButton>
          </template>
        </AppEmptyState>
      </div>

      <template v-else>
        <TrackLine :facts="track" here="decision" />

        <div v-if="coming" class="ios-card p-4 flex flex-wrap items-center justify-between gap-3" role="status" data-testid="decision-coming">
          <p class="text-sm t-text-secondary">
            <Icon name="lucide:message-circle-question" class="size-4 mr-1 align-[-3px]" aria-hidden="true" />
            <strong class="t-text">Coming to a vote.</strong> Read the options and ask questions. Voting has not started, and the options may still change.
          </p>
          <AppButton v-if="canManage" as-child size="sm" variant="outline">
            <NuxtLink :to="buildOrgPath(base.editor(d.id))">Open the editor</NuxtLink>
          </AppButton>
        </div>
        <div v-else-if="draft" class="ios-card p-4 flex flex-wrap items-center justify-between gap-3" role="status">
          <p class="text-sm t-text-secondary">
            <Icon name="lucide:eye-off" class="size-4 mr-1 align-[-3px]" aria-hidden="true" />
            A draft. Members don't see it until it opens; this is how it will look.
          </p>
          <AppButton as-child size="sm">
            <NuxtLink :to="buildOrgPath(base.editor(d.id))">Back to the editor</NuxtLink>
          </AppButton>
        </div>

        <p v-if="fromIdea" class="text-sm t-text-secondary" data-testid="decision-from-idea">
          <Icon name="lucide:lightbulb" class="size-4 mr-1 align-[-3px] t-text-muted" aria-hidden="true" />
          From an idea:
          <NuxtLink :to="buildOrgPath(`/ideas/${fromIdea.id}`)" class="t-accent-app underline">{{ fromIdea.title }}</NuxtLink>
        </p>

        <div v-if="d.cover" class="decision-cover rounded-2xl overflow-hidden t-bg-subtle">
          <img :data-tone="d.cover.tone ?? undefined" :src="`${d.cover.url}?width=1600&height=600&fit=cover`" alt="" class="size-full object-cover" />
        </div>

        <!-- Outcome, once closed -->
        <section v-if="closed && results?.outcome" class="ios-card p-4 sm:p-5" aria-labelledby="decision-outcome" data-testid="decision-outcome">
          <h2 id="decision-outcome" class="type-card t-text">Result</h2>
          <p class="mt-1 t-text">{{ results.outcome.sentence }}</p>
          <p class="mt-2 text-sm t-text-muted">
            Recorded in the
            <NuxtLink :to="buildOrgPath('/ledger')" class="t-accent-app underline">Community Ledger</NuxtLink>.
          </p>
        </section>

        <!-- Taken to the board (docs/spec-decision-track.md, slice 1); the route decides who sees it -->
        <DecisionsBoardApproval v-if="closed && seesApproval" :poll-id="d.id" :track-says="hasTrack(track)" @changed="load" />

        <!-- The rules and turnout -->
        <section class="ios-card p-4 sm:p-5" aria-labelledby="decision-rules">
          <h2 id="decision-rules" class="type-card t-text">How this is decided</h2>
          <ul class="mt-3 space-y-2">
            <li v-for="f in facts" :key="f.text" class="flex items-start gap-2 text-sm t-text-secondary">
              <Icon :name="f.icon" class="size-4 mt-0.5 shrink-0 t-text-muted" aria-hidden="true" />
              <span>{{ f.text }}</span>
            </li>
          </ul>
          <DecisionsTurnoutMeter
            v-if="meter"
            class="mt-3 border-t t-border pt-3"
            :voted="meter.voted"
            :eligible="meter.eligible"
            :sentence="meter.sentence"
          />
          <p v-else-if="!draft" class="mt-3 border-t t-border pt-3 text-sm t-text" data-testid="decision-turnout">
            <Icon name="lucide:users-round" class="size-4 mr-1 align-[-3px] t-text-muted" aria-hidden="true" />
            {{ results?.turnout.sentence }}
          </p>
        </section>

        <!-- The case -->
        <!-- body is sanitized on write and again on read (core/shared/rich-text.ts) -->
        <section v-if="d.body" class="ios-card p-4 sm:p-5">
          <div class="prose prose-stone dark:prose-invert prose-sm max-w-none" data-testid="decision-body" v-html="d.body" />
        </section>

        <!-- The caller's unit (ballot) or own vote (poll) -->
        <section v-if="isBallot && you?.units.length" class="ios-card p-4 sm:p-5 space-y-3" aria-labelledby="decision-unit" data-testid="decision-unit">
          <div class="flex flex-wrap items-center justify-between gap-3">
            <h2 id="decision-unit" class="type-card t-text">{{ you.units.length > 1 ? "Your units' votes" : "Your unit's vote" }}</h2>
            <AppSegmentedControl v-if="unitItems.length > 1 && unitId" v-model="unitId" :items="unitItems" size="sm" label="Voting for" />
          </div>
          <p v-if="unit?.vote" class="text-sm t-text">
            Unit {{ unit.unitNumber }} voted for
            <strong>{{ d.options.find((o) => o.key === unit!.vote!.optionId)?.label ?? unit.vote.optionId }}</strong>
            <template v-if="unit.vote.castBy">, set by {{ unit.vote.castBy }}</template>
            <template v-if="unit.vote.at"> on {{ day(unit.vote.at) }}</template>.
          </p>
          <p v-else class="text-sm t-text">Unit {{ unit?.unitNumber }} has not voted{{ closed ? "" : " yet" }}.</p>
          <p class="text-xs t-text-muted">
            Any current owner of the unit may cast or change its vote until voting closes. A representative with voting turned on may cast it, and change only their own. Only they see its choice and who set it.
          </p>
          <ul v-if="unit?.log.length" class="border-t t-border pt-2 space-y-1" aria-label="Changes to the unit's vote">
            <li v-for="(row, i) in unit.log" :key="i" class="flex flex-wrap justify-between gap-x-3 text-xs t-text-secondary">
              <span>{{ logWords(d, row) }}</span>
              <span class="t-text-muted">{{ when(row.at) }}</span>
            </li>
          </ul>
        </section>
        <p v-else-if="!isBallot && you?.mine" class="text-sm t-text" data-testid="decision-mine">
          You voted for
          <strong>{{ you.mine.optionIds.map((k) => d!.options.find((o) => o.key === k)?.label ?? k).join(", ") }}</strong>.
          <template v-if="canVote">Tap your choice again to withdraw it, or vote for another to change it.</template>
        </p>
        <p v-if="notVoting" class="text-sm t-text-muted italic">{{ notVoting }}</p>

        <!-- The options -->
        <section class="space-y-3" aria-labelledby="decision-options">
          <div class="flex flex-wrap items-center justify-between gap-3">
            <h2 id="decision-options" class="type-section t-text" tabindex="-1">Options</h2>
            <AppButton v-if="d.options.length > 1" variant="outline" size="sm" :aria-expanded="comparing" data-testid="decision-compare-toggle" @click="comparing = !comparing">
              <Icon name="lucide:columns-3" class="size-4 mr-1.5" />
              {{ comparing ? "Hide comparison" : "Compare side by side" }}
            </AppButton>
          </div>
          <DecisionsCompare v-if="comparing" :key="d.id" :options="d.options" :cost-share="costShare" />
          <div class="grid gap-4 md:grid-cols-2">
            <DecisionsDecisionOption
              v-for="(opt, i) in d.options"
              :key="opt.key"
              :option="opt"
              :index="i"
              :result="results?.visible && !draft ? resultOf(opt.key) : null"
              :weight-voted="results?.turnout.weightVoted ?? 0"
              :weighting="d.weighting"
              :kind="d.kind"
              :chosen="chosenKeys.includes(opt.key)"
              :votable="canVote"
              :busy="voting.active.value"
              :saving="voting.is(opt.key)"
              :multiple="d.allow_multiple"
              :cost-share="costShare"
              @vote="onVote"
            >
              <DecisionsOptionQuestions
                :poll-id="d.id"
                :option-key="opt.key"
                :option-label="opt.label"
                :questions="questions.filter((q) => q.optionKey === opt.key)"
                :can-ask="!closed && (!draft || coming)"
                :can-answer="canManage"
                @changed="load"
              />
            </DecisionsDecisionOption>
          </div>
          <div v-for="group in removedQuestions" :key="group.optionKey" class="ios-card p-4">
            <p class="text-sm font-medium t-text">About an option since removed</p>
            <DecisionsOptionQuestions
              :poll-id="d.id"
              :option-key="group.optionKey"
              option-label="an option since removed"
              :questions="group.questions"
              :can-ask="false"
              :can-answer="canManage"
              @changed="load"
            />
          </div>
          <p v-if="!results?.visible && !draft" class="text-sm t-text-muted">
            {{ isBallot || d.results_visibility === "after_close" ? "Counts appear when voting closes." : "Counts appear once you have voted." }}
          </p>
        </section>

        <!-- Comments -->
        <section v-if="!draft || coming" class="ios-card p-4 sm:p-5">
          <CommentsCommentThread
            target-collection="hoa_polls"
            :target-id="d.id"
            :organization-id="d.organization"
            :is-board="canManage"
            :is-member="true"
            title="Discussion"
          />
        </section>
      </template>

      <HomeVoteSheet :poll-id="voteSheetId" @close="voteSheetClosed" />
    </PageContainer>
  </div>
</template>

<style scoped>
.decision-cover {
  aspect-ratio: 8 / 3;
}
</style>
