<script setup lang="ts">
/**
 * FinanceApprovalBody — what a money approval needs and who has signed
 * (docs/plan-ux-rollout.md W6.1). Shared by `/approvals`' phone card and its
 * desk detail pane: the progress, the rule in words, who it still waits on,
 * who cannot decide it, and every decision so far with its note.
 */
import { andList, waitingOnWords } from "#core/shared/money/waiting-on";

interface Person { userId: string; name: string; office?: string | null }
export interface ApprovalBodyItem {
  /** "spend", "credit", "refund"…: only spending can go ahead unapproved. */
  kind?: string;
  state: string;
  mode: "committee" | "majority";
  needed: number;
  remaining: number;
  progress: string;
  smallBoard: boolean;
  adminStandIn?: boolean;
  excluded: Person[];
  waiting_on: Person[];
  decisions: { id: string; decision: "approve" | "reject"; note: string | null; date_created: string | null; office: string | null; name: string }[];
}

const props = defineProps<{ approval: ApprovalBodyItem; viewerId?: string | null; heading?: boolean }>();

const fdate = (d?: string | null) => (d ? new Date(d).toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric" }) : "");

/** What the rule needs, in words. */
const ruleLine = computed(() => {
  const a = props.approval;
  if (a.adminStandIn) return "The only board member asked for this, so it needs one approval from an HOA Admin.";
  return a.mode === "committee"
    ? "Needs two of the President, Treasurer and Secretary."
    : a.smallBoard
      ? `The board is small, so it needs ${a.needed === 1 ? "one approval" : `${a.needed} approvals`} from members who didn't ask for it or change it.`
      : "Needs a majority of the board.";
});

/** Who still has to act, or why nobody can. The count is already in `progress`
 *  ("0 of 2 approvals"), so this names people, and gives a number only when more
 *  can act than are needed. */
const stillNeeds = computed(() => {
  const a = props.approval;
  if (a.state === "cannot_approve") {
    const why = "Not enough board members can decide this: the people who asked for it or changed it can't.";
    // Only spending can go ahead unapproved (recorded paid, flagged); anything else waits for the board to change (4.6).
    return a.kind === "spend" ? `${why} It can still be recorded paid, and it will be flagged as paid before approval.` : `${why} It opens again when the board changes.`;
  }
  if (a.state !== "pending") return null;
  const who = waitingOnWords(a.waiting_on, props.viewerId, { office: true });
  if (!who) return null;
  return a.waiting_on.length > a.remaining ? `${a.remaining} more from ${who}.` : `Waiting on ${who}.`;
});
</script>

<template>
  <div class="space-y-3">
    <div class="text-sm space-y-1">
      <p class="font-medium t-text">{{ approval.progress }}</p>
      <p class="t-text-muted">{{ ruleLine }}</p>
      <p v-if="stillNeeds" class="t-text-muted">{{ stillNeeds }}</p>
      <p v-if="approval.excluded.length" class="t-text-muted">{{ andList(approval.excluded.map((p) => p.name)) }} can't decide this.</p>
    </div>

    <div v-if="approval.decisions.length" class="border-t t-border pt-3 space-y-1">
      <p v-if="heading" class="type-meta t-text-muted">Who has decided</p>
      <ul class="text-sm space-y-1" data-testid="approval-decisions">
        <li v-for="d in approval.decisions" :key="d.id" class="flex flex-wrap items-start gap-x-2">
          <Icon :name="d.decision === 'approve' ? 'lucide:check' : 'lucide:x'" :class="d.decision === 'approve' ? 'text-success' : 'text-destructive'" class="w-4 h-4 mt-0.5" />
          <span class="t-text">{{ d.office ? `${d.name} (${d.office})` : d.name }} {{ d.decision === "approve" ? "approved" : "rejected" }}</span>
          <span v-if="d.date_created" class="t-text-muted">{{ fdate(d.date_created) }}</span>
          <span v-if="d.note" class="t-text-muted w-full pl-6">“{{ d.note }}”</span>
        </li>
      </ul>
    </div>
  </div>
</template>
