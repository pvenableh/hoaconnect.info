<!--
  TrackPipeline — the board's pipeline (docs/spec-decision-track.md, "Slice 3"):
  a column per stage, a card per track that is not finished. Dragging a card to
  the next column does the real step through the existing routes; each card's
  button does the same, for keyboards and phones. The rules are
  core/shared/track/pipeline.ts's; a drag that is refused stays where it was
  and the card says why in one sentence.

    Idea → Discussion   asks poll or ballot, then POST /api/org/ideas/:id/decision
    Discussion → Vote   shows the open route's preflight, then confirms
    Board → Project     the hand-off sheet (DecisionsProjectHandoffSheet)

  `facts` is GET /api/org/tracks's answer; `features` the community's switches.
  The page shows it only to whoever runs decisions.
-->
<script setup lang="ts">
import { toast } from "vue-sonner";
import type { OpenPreflight } from "#core/shared/decisions/opening";
import { failureReason } from "#core/shared/failure-reason";
import { nextStepOf, pipelineColumns, pipelineOf, planPipelineMove, type PipelineCard, type PipelineFeatures } from "#core/shared/track/pipeline";
import { TRACK_STAGE_LABELS, type TrackFacts, type TrackStageKey } from "#core/shared/track/stage";

const props = defineProps<{ facts: TrackFacts[]; features: PipelineFeatures }>();
const emit = defineEmits<{ changed: [] }>();

const MIME = "application/x-track-card";
const href = useTrackHref();
const ideas = useIdeas();
const polls = usePolls();
const decisions = useDecisionsBase();
const { navigateToOrg } = useOrgNavigation();
const saving = useSaving();

const columns = computed(() => pipelineColumns(props.features));
const cards = computed(() => pipelineOf(props.facts, props.features));
const find = (key: string) => Object.values(cards.value).flat().find((c) => c.key === key) ?? null;

const EMPTY: Readonly<Record<TrackStageKey, string>> = {
  idea: "No idea is waiting.",
  discussion: "No question is being written.",
  vote: "Nothing is open for a vote.",
  board: "Nothing is waiting for the board.",
  project: "No project is under way.",
};

/** The sentence of a refused drag, under its card until the next move. */
const refused = ref<{ key: string; reason: string } | null>(null);
const live = ref("");

function onDragStart(e: DragEvent, card: PipelineCard) {
  refused.value = null;
  e.dataTransfer?.setData(MIME, card.key);
  if (e.dataTransfer) e.dataTransfer.effectAllowed = "move";
}

function onDrop(key: string, to: TrackStageKey) {
  const card = find(key);
  if (card) move(card, to);
}

/** The drag and the button both come here. */
function move(card: PipelineCard, to: TrackStageKey) {
  const plan = planPipelineMove(card, to);
  if (!plan) return;
  if ("reason" in plan) {
    refused.value = { key: card.key, reason: plan.reason };
    live.value = plan.reason;
    return;
  }
  refused.value = null;
  if (plan.step === "make_decision") askKind.value = { card, ideaId: plan.ideaId };
  else if (plan.step === "open") void startOpen(card, plan.decisionId);
  else handoff.value = plan.approvalId;
}

// ── Idea → Discussion: poll or ballot ─────────────────────────────────────────
const askKind = ref<{ card: PipelineCard; ideaId: string } | null>(null);
const askKindOpen = computed({ get: () => !!askKind.value, set: (v) => !v && (askKind.value = null) });

async function makeDecision(kind: "poll" | "ballot") {
  const ask = askKind.value;
  if (!ask) return;
  await saving.run(`kind-${kind}`, async () => {
    try {
      const made = await ideas.putToVote(ask.ideaId, kind);
      askKind.value = null;
      live.value = `${ask.card.title} moved to Discussion.`;
      toast.success(`Draft ${made.kind} made from the idea.`, {
        description: "Members don't see it yet. Add its options, then open it.",
        action: { label: "Add options", onClick: () => void navigateToOrg(decisions.editor(made.id)) },
      });
      emit("changed");
    } catch (e) {
      toast.error(failureReason(e, "Couldn't make the decision."));
    }
  });
}

// ── Discussion → Vote: the preflight, then confirm ───────────────────────────
const opening = ref<{ card: PipelineCard; decisionId: string; preflight: OpenPreflight } | null>(null);
const openingOpen = computed({ get: () => !!opening.value, set: (v) => !v && (opening.value = null) });
const AUDIENCE: Record<string, string> = { all: "every member", owners: "owners", tenants: "tenants", board_members: "the board" };

async function startOpen(card: PipelineCard, decisionId: string) {
  await saving.run(card.key, async () => {
    try {
      const answer = await polls.openDecision(decisionId, false);
      opening.value = { card, decisionId, preflight: answer.preflight };
    } catch (e) {
      refused.value = { key: card.key, reason: failureReason(e, "Couldn't check the decision.") };
    }
  });
}

async function confirmOpen() {
  const o = opening.value;
  if (!o) return;
  await saving.run("open", async () => {
    try {
      const answer = await polls.openDecision(o.decisionId, true);
      if (!answer.opened) {
        opening.value = { ...o, preflight: answer.preflight };
        return;
      }
      opening.value = null;
      live.value = `${o.card.title} moved to Vote.`;
      toast.success(o.card.decision?.kind === "ballot" ? "Ballot opened. Owners are told." : "Vote opened. Those it asks are told.");
      emit("changed");
    } catch (e) {
      toast.error(failureReason(e, "Couldn't open it."));
    }
  });
}

// ── Board → Project: the hand-off sheet ──────────────────────────────────────
const handoff = ref<string | null>(null);
const handoffOpen = computed({ get: () => !!handoff.value, set: (v) => !v && (handoff.value = null) });
</script>

<template>
  <div class="space-y-3" data-testid="track-pipeline">
    <p class="text-sm t-text-secondary">Drag a card to the next column to take the next step, or use its button.</p>
    <div class="pipeline grid gap-3 md:grid-cols-2" :style="{ '--cols': columns.length }">
      <AppDropTarget
        v-for="col in columns"
        :key="col"
        :accepts="[MIME]"
        :type="MIME"
        class="rounded-2xl"
        :data-column="col"
        @drop="(key: string) => onDrop(key, col)"
      >
        <section class="t-bg-subtle rounded-2xl p-2 min-h-32 h-full" :aria-labelledby="`pipeline-${col}`">
          <h3 :id="`pipeline-${col}`" class="type-micro px-2 py-1 font-semibold uppercase tracking-wider t-text-tertiary">
            {{ TRACK_STAGE_LABELS[col] }} <span class="t-text-muted">{{ cards[col].length }}</span>
          </h3>
          <p v-if="!cards[col].length" class="px-2 py-3 text-sm t-text-muted">{{ EMPTY[col] }}</p>
          <ul class="space-y-2">
            <li
              v-for="card in cards[col]"
              :key="card.key"
              class="ios-card p-3 cursor-grab active:cursor-grabbing"
              :draggable="!saving.active.value"
              :aria-busy="saving.is(card.key) || undefined"
              :data-card="card.key"
              data-testid="pipeline-card"
              @dragstart="onDragStart($event, card)"
            >
              <NuxtLink v-if="card.record" :to="href(card.record)" class="block font-medium t-text break-words" draggable="false">{{ card.title }}</NuxtLink>
              <p v-else class="font-medium t-text break-words">{{ card.title }}</p>
              <p class="mt-1 text-xs t-text-muted">{{ card.sentence }}</p>
              <p v-if="refused?.key === card.key" class="mt-2 text-xs text-warning" role="status" data-testid="pipeline-refused">{{ refused.reason }}</p>
              <AppButton
                v-if="nextStepOf(card)"
                size="sm"
                variant="outline"
                class="mt-2 h-8 w-full"
                :saving="saving.is(card.key)"
                saving-label="Checking…"
                :disabled="saving.active.value"
                data-testid="pipeline-step"
                @click="move(card, nextStepOf(card)!.to)"
              >
                {{ nextStepOf(card)!.label }}
                <Icon name="lucide:arrow-right" class="size-3.5 ml-1" aria-hidden="true" />
              </AppButton>
            </li>
          </ul>
        </section>
      </AppDropTarget>
    </div>
    <span class="sr-only" aria-live="polite">{{ live }}</span>

    <AppBottomSheet v-model:open="askKindOpen" title="Put this idea to a vote" description="It starts as a draft only whoever runs decisions sees. Add its options, then open it." size="sm">
      <div class="grid gap-2 py-2" data-testid="pipeline-kind">
        <AppButton variant="outline" class="h-auto justify-start py-3 text-left" :saving="saving.is('kind-poll')" :disabled="saving.active.value" data-testid="pipeline-kind-poll" @click="makeDecision('poll')">
          <span class="block">
            <span class="block font-medium">A poll</span>
            <span class="block text-xs t-text-muted whitespace-normal">A quick question. Each person answers; you can reopen it.</span>
          </span>
        </AppButton>
        <AppButton variant="outline" class="h-auto justify-start py-3 text-left" :saving="saving.is('kind-ballot')" :disabled="saving.active.value" data-testid="pipeline-kind-ballot" @click="makeDecision('ballot')">
          <span class="block">
            <span class="block font-medium">A ballot</span>
            <span class="block text-xs t-text-muted whitespace-normal">A formal owners' vote. One per unit, with a quorum and a pass mark.</span>
          </span>
        </AppButton>
      </div>
    </AppBottomSheet>

    <AppBottomSheet
      v-model:open="openingOpen"
      :title="opening?.card.decision?.kind === 'ballot' ? 'Open this ballot?' : 'Open this poll?'"
      description="Check what opening fixes before it is put to the community."
      size="md"
    >
      <div v-if="opening" class="py-2">
        <DecisionsOpenPreflight
          :preflight="opening.preflight"
          :audience="AUDIENCE[opening.card.decision?.audience ?? ''] ?? 'members'"
          :until-closed="!opening.card.decision?.closesAt"
        />
      </div>
      <template #footer>
        <AppButton type="button" variant="outline" @click="openingOpen = false">Cancel</AppButton>
        <AppButton type="button" :saving="saving.is('open')" saving-label="Opening…" :disabled="!opening?.preflight.ok" data-testid="pipeline-open-confirm" @click="confirmOpen">
          {{ opening?.card.decision?.kind === "ballot" ? "Open ballot" : "Open poll" }}
        </AppButton>
      </template>
    </AppBottomSheet>

    <DecisionsProjectHandoffSheet v-if="handoff" v-model:open="handoffOpen" :approval-id="handoff" />
  </div>
</template>

<style scoped>
@media (min-width: 1280px) {
  .pipeline {
    grid-template-columns: repeat(var(--cols), minmax(0, 1fr));
  }
}
</style>
