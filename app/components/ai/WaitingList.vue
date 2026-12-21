<!--
  WaitingList — "Waiting for you": every pending proposal in the community that
  this person may decide (docs/plan-ai-companion.md §3.5).

  The cards for the page the person came from (`scope`) come first, under their
  own line, and the rest follow. Several cards that stay inside the community
  can be approved in one press; the ones that reach people (an email, an
  announcement, a board note) have no checkbox and are approved on their own
  card. The server holds them back too, so a batch cannot carry one through.
  Nothing here sends anything: approving an outbound card still only makes a
  draft.

  The answer to a batch is told card by card. A card that could not be approved
  is named with its reason and left where it is.
-->
<script setup lang="ts">
import { toast } from "vue-sonner";
import type { AiActionRow, AiBulkResult } from "#core/app/composables/useAiActions";
import { inWaitingScope, isOutboundType, waitingFirst, type WaitingScope } from "#core/shared/ai/waiting";
import { batchFollowLine, followThrough, type FollowNext } from "#core/shared/ai/follow-through";
import { failureReason } from "#core/shared/failure-reason";

const props = defineProps<{
  /** The shared state of `useAiActions`, already loaded. */
  actions: ReturnType<typeof useAiActions>;
  /** What the person was looking at; its cards come first. */
  scope?: WaitingScope;
  /** Only the scope's cards; the host offers the rest. */
  hereOnly?: boolean;
}>();

const emit = defineEmits<{
  /** The cards one Approve Selected ran, so the host does not give each its own next-step line. */
  (e: "batch-approved", ids: string[]): void;
  /** The card whose line is showing here, or null: the host does not repeat it in History. */
  (e: "line-shown", id: string | null): void;
  /** The person pressed a next step. A page opens on its own; a request to the assistant is the host's to run. */
  (e: "follow", next: FollowNext): void;
}>();

const skipWhy = useSkipWhy();
const scope = computed<WaitingScope>(() => props.scope ?? { kind: "all" });
const rows = computed(() => {
  const sorted = waitingFirst(props.actions.pending.value, scope.value);
  return props.hereOnly ? sorted.filter((a) => inWaitingScope(a, scope.value)) : sorted;
});
/** The card skipped a moment ago, kept on screen while "Why?" is open. */
const skippedRow = computed(() => {
  const id = skipWhy.state.value?.id;
  if (!id || rows.value.some((a) => a.id === id)) return null;
  const row = props.actions.actions.value.find((a) => a.id === id);
  return row && row.status === "rejected" ? row : null;
});
const hereCount = computed(() =>
  scope.value.kind === "all" ? 0 : rows.value.filter((a) => inWaitingScope(a, scope.value)).length,
);
const splitHere = computed(() => hereCount.value > 0 && hereCount.value < rows.value.length);
const isHere = (a: AiActionRow, i: number) => splitHere.value && i < hereCount.value;

/** Outbound by the card's own flag or by its kind, whichever the row carries. */
const reachesPeople = (a: AiActionRow) => a.outbound === true || isOutboundType(a.action_type);
const eligible = computed(() => rows.value.filter((a) => !reachesPeople(a)));
const heldCount = computed(() => rows.value.length - eligible.value.length);

// The card just decided on this list: its line shows here, where the person pressed,
// one at a time, until the next decision replaces it or they dismiss it.
const decidedId = ref<string | null>(null);
const decidedLine = computed(() => {
  const row = props.actions.actions.value.find((a) => a.id === decidedId.value);
  return row ? followThrough(row, { siblings: props.actions.actions.value, canAsk: true, now: Date.now() }) : null;
});
watch(
  () => (decidedLine.value ? decidedId.value : null),
  (id) => emit("line-shown", id),
  { immediate: true },
);
/** A decision on one card: on success its line is shown here. */
async function decide(id: string, work: Promise<unknown>) {
  if (await attempt(work)) decidedId.value = id;
}

const picked = ref<string[]>([]);
// A card that was decided or has gone is no longer picked.
watch(rows, (now) => {
  const ids = new Set(now.map((a) => a.id));
  const kept = picked.value.filter((id) => ids.has(id));
  if (kept.length !== picked.value.length) picked.value = kept;
});
const isPicked = (id: string) => picked.value.includes(id);
const toggle = (id: string, on: boolean) => {
  picked.value = on ? [...new Set([...picked.value, id])] : picked.value.filter((x) => x !== id);
};
const allPicked = computed(() => eligible.value.length > 0 && picked.value.length === eligible.value.length);
const pickAll = (on: boolean) => (picked.value = on ? eligible.value.map((a) => a.id) : []);

/** Run one card's decision; say so if it failed. A 403 or 402 changes the list quietly. */
async function attempt(work: Promise<unknown>): Promise<boolean> {
  try {
    await work;
    return true;
  } catch (e: any) {
    if (e?.status === 403 || e?.status === 402) {
      await props.actions.fetchActions().catch(() => {});
      return false;
    }
    toast.error(failureReason(e, "Couldn't save that. Try again."));
    return false;
  }
}

// ── Approve Selected ─────────────────────────────────────────────────────────
const approving = useSaving();
interface Outcome {
  approved: number;
  held: { id: string; title: string; reason: string }[];
  failed: { id: string; title: string; reason: string }[];
  /** One calm sentence for the whole batch, in place of a line per card. */
  calm: string;
}
const outcome = ref<Outcome | null>(null);
const titleOf = (id: string) => props.actions.actions.value.find((a) => a.id === id)?.title || "A card";

function describe(res: AiBulkResult, titles: Record<string, string>, calm: string): Outcome {
  const named = (r: { id: string; error?: string }, fallback: string) => ({
    id: r.id,
    title: titles[r.id] || "A card",
    reason: r.error || fallback,
  });
  return {
    approved: res.results.filter((r) => r.status === "executed").length,
    held: res.results.filter((r) => r.status === "held").map((r) => named(r, "Approve this one on its own card.")),
    failed: res.results.filter((r) => r.status === "failed").map((r) => named(r, "It couldn't be approved.")),
    calm,
  };
}

const approveSelected = () =>
  approving.run("selected", async () => {
    // Only cards that stay inside the community are ever sent; the server checks again.
    const ids = picked.value.filter((id) => eligible.value.some((a) => a.id === id));
    if (!ids.length) return;
    const titles = Object.fromEntries(ids.map((id) => [id, titleOf(id)]));
    outcome.value = null;
    decidedId.value = null;
    try {
      const res = await props.actions.approveMany(ids);
      if (!res) return;
      picked.value = [];
      // The queue was reread, so the cards that ran carry what they did. One calm line, not one per card.
      const ranIds = res.results.filter((r) => r.status === "executed").map((r) => r.id);
      const calm = batchFollowLine(ranIds.map((id) => props.actions.actions.value.find((a) => a.id === id)));
      if (ranIds.length) emit("batch-approved", ranIds);
      outcome.value = describe(res, titles, calm);
      if (!outcome.value.failed.length && !outcome.value.held.length) {
        const said = calm.replace(/^Approved \d+\.\s*/, "");
        const head = outcome.value.approved === 1 ? "Approved 1 card" : `Approved ${outcome.value.approved} cards`;
        if (said) toast.success(head, { description: said });
        else toast.success(head);
        outcome.value = null;
      }
    } catch (e: any) {
      // Refused for this person: the list changes, with nothing said.
      if (e?.status === 403 || e?.status === 402) return;
      toast.error(failureReason(e, "Couldn't approve them. Try again."));
    }
  });

const summary = computed(() => {
  const o = outcome.value;
  if (!o) return "";
  const parts = [`Approved ${o.approved} of ${o.approved + o.failed.length + o.held.length}.`];
  if (o.failed.length) parts.push(`${o.failed.length} couldn't be approved.`);
  if (o.held.length) parts.push(`${o.held.length} to approve one by one.`);
  return parts.join(" ");
});
</script>

<template>
  <div class="space-y-2">
    <!-- Not while the skipped card is still here: it carries the same line itself. -->
    <AiFollowLine
      v-if="decidedLine && decidedId !== skippedRow?.id"
      :follow="decidedLine"
      dismissible
      class="rounded-lg border t-border px-3 py-2"
      data-waiting-decided
      @follow="(n) => emit('follow', n)"
      @dismiss="decidedId = null"
    />
    <!-- The card just skipped stays here while "Why?" is open, then goes. -->
    <AiActionCard
      v-if="skippedRow"
      :key="skippedRow.id"
      class="min-w-0"
      :action="skippedRow"
      data-waiting-skipped
    />
    <p v-if="!rows.length && !skippedRow" class="type-meta px-1" data-nothing-waiting>{{ hereOnly ? "Nothing else is waiting here." : "Nothing is waiting for you." }}</p>
  <section v-if="rows.length" :ref="approving.root" class="space-y-2" aria-labelledby="waiting-for-you" data-waiting-list>
    <div class="flex flex-wrap items-center gap-x-3 gap-y-1">
      <p id="waiting-for-you" class="type-micro">Waiting for you</p>
      <span class="type-meta" data-waiting-total>{{ rows.length }}</span>
      <div v-if="eligible.length > 1" class="ml-auto flex flex-wrap items-center gap-2">
        <label class="type-meta inline-flex min-h-11 items-center gap-2 sm:min-h-0">
          <Checkbox
            :model-value="allPicked"
            aria-label="Select every card that stays in the community"
            @update:model-value="pickAll(!!$event)"
          />
          Select all
        </label>
        <AppButton
          type="button"
          size="sm"
          :disabled="!picked.length || actions.bulkBusy.value"
          :saving="approving.is('selected')"
          saving-label="Approving…"
          data-approve-selected
          @click="approveSelected"
        >
          Approve Selected{{ picked.length ? ` (${picked.length})` : "" }}
        </AppButton>
      </div>
    </div>
    <p v-if="heldCount" class="type-meta" data-waiting-outbound-note>
      {{ heldCount === 1 ? "1 card reaches" : `${heldCount} cards reach` }} people, so
      {{ heldCount === 1 ? "it is" : "they are" }} approved one by one. Approving one only makes a draft.
    </p>

    <div v-if="outcome" class="rounded-lg border t-border p-3 space-y-1" role="status" data-waiting-outcome>
      <p class="type-body">{{ summary }}</p>
      <p v-if="outcome.calm" class="type-meta" data-outcome-calm>{{ outcome.calm.replace(/^Approved \d+\.\s*/, "") }}</p>
      <ul v-if="outcome.failed.length || outcome.held.length" class="space-y-0.5">
        <li v-for="f in outcome.failed" :key="f.id" class="type-meta" data-outcome-failed>{{ f.title }}: {{ f.reason }}</li>
        <li v-for="h in outcome.held" :key="h.id" class="type-meta" data-outcome-held>{{ h.title }}: {{ h.reason }}</li>
      </ul>
      <AppButton type="button" size="sm" variant="ghost" @click="outcome = null">Dismiss</AppButton>
    </div>

    <template v-for="(a, i) in rows" :key="a.id">
      <p v-if="splitHere && i === 0" class="type-meta pt-1" data-waiting-here>On this page</p>
      <p v-if="splitHere && i === hereCount" class="type-meta pt-2" data-waiting-elsewhere>Elsewhere in the community</p>
      <div class="flex items-start gap-2" :data-waiting-card="a.id" :data-here="isHere(a, i) || undefined">
        <label v-if="eligible.length > 1" class="flex min-h-11 w-6 shrink-0 items-start pt-3 sm:min-h-0">
          <Checkbox
            v-if="!reachesPeople(a)"
            :model-value="isPicked(a.id)"
            :aria-label="`Select ${a.title || a.action_type}`"
            @update:model-value="toggle(a.id, !!$event)"
          />
        </label>
        <AiActionCard
          class="min-w-0 flex-1"
          :action="a"
          :busy="actions.isBusy(a.id)"
          @approve="(id) => decide(id, actions.approve(id))"
          @reject="(id) => decide(id, actions.reject(id))"
          @undo="(id) => attempt(actions.undo(id))"
          @edit="(id, payload) => attempt(actions.edit(id, payload))"
        />
      </div>
    </template>
  </section>
  </div>
</template>
