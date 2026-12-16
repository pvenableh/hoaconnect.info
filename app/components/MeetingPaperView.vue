<script setup lang="ts">
/**
 * A meeting paper (agenda or minutes), read-only (docs/plan-meeting-papers.md
 * §2, §4). Draws the blocks of one paper: sections, numbered and nested items,
 * paragraphs with their line breaks, and the four callout kinds as boxed tables.
 * It knows nothing of the page it sits on, so MP.4 can reuse it as the minutes
 * preview. Everything is text interpolation; nothing is rendered as HTML.
 *
 * Numbering comes from the shared `paperRows`, the rows the PDF draws too.
 * A decision's result is a word. Below 40rem a callout table stacks: each row
 * becomes a small block with its column names beside the values.
 */
import type { ItemBlock, PaperBlock, PaperKind } from "#core/shared/meetings/paper/blocks";
import { paperRows } from "#core/shared/meetings/paper/numbering";
import { gatherDecisions, resultText } from "#core/shared/meetings/paper/decisions";

const props = defineProps<{
  kind: PaperKind;
  blocks: readonly PaperBlock[];
  /** "posted" or "approved"; only minutes read it. */
  status?: string | null;
  postedAt?: string | null;
  revisedAt?: string | null;
  approvedAt?: string | null;
  /** "Quorum present" or "No quorum" (core/shared/meetings/paper/quorum); minutes only, null when not recorded. */
  quorum?: string | null;
  /** "Signed by Jane Smith, Secretary, January 14, 2027" (core/shared/meetings/paper/signature); minutes only, null when unsigned. */
  signedLine?: string | null;
  /** Meeting id → the link's words, for agenda items that point to earlier minutes the viewer may open. */
  minutesLinks?: Readonly<Record<string, string>>;
}>();
defineEmits<{ "open-minutes": [meetingId: string] }>();

type Segment = { key: string; items: ItemBlock[] } | { key: string; block: Exclude<PaperBlock, ItemBlock> };

/** Consecutive items share one list, so numbering reads as one run. */
const segments = computed<Segment[]>(() => {
  const out: Segment[] = [];
  for (const b of props.blocks) {
    const last = out[out.length - 1];
    if (b.type === "item") {
      if (last && "items" in last) last.items.push(b);
      else out.push({ key: `items-${b.id}`, items: [b] });
    } else out.push({ key: b.id, block: b });
  }
  return out;
});

const labels = computed(() => new Map(paperRows(props.blocks).map((r) => [r.id, r.label] as const)));
const decisions = computed(() => (props.kind === "minutes" ? gatherDecisions(props.blocks) : []));

/** "2027-01-12" and full timestamps alike, as "Jan 12, 2027". Date-only values keep their day. */
function shortDate(v?: string | null): string {
  if (!v) return "";
  const dateOnly = /^\d{4}-\d{2}-\d{2}$/.test(v);
  const d = new Date(dateOnly ? `${v}T00:00:00Z` : v);
  if (Number.isNaN(d.getTime())) return "";
  return d.toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric", ...(dateOnly ? { timeZone: "UTC" } : {}) });
}

const approved = computed(() => props.status === "approved");
const statusLine = computed(() =>
  approved.value ? `Approved ${shortDate(props.approvedAt)}`.trim() : "Draft minutes, not yet approved",
);
const revisedLine = computed(() => (props.revisedAt ? `Revised ${shortDate(props.revisedAt)}` : ""));
const noteText = (b: Extract<PaperBlock, { type: "callout" }>) => (b.kind === "note" ? b.text : "");
</script>

<template>
  <article class="flex flex-col gap-3" :data-kind="kind" data-testid="meeting-paper">
    <p v-if="kind === 'minutes' || revisedLine" class="type-meta flex flex-wrap gap-x-3" data-testid="paper-status">
      <span v-if="kind === 'minutes'" data-testid="paper-approval" class="font-medium t-text-secondary">{{ statusLine }}</span>
      <span v-if="revisedLine" data-testid="paper-revised">{{ revisedLine }}</span>
      <span v-if="kind === 'minutes' && quorum" data-testid="paper-quorum" class="font-medium t-text-secondary">{{ quorum }}</span>
    </p>

    <section v-if="decisions.length" class="paper-callout" data-testid="paper-glance" aria-labelledby="paper-glance-title">
      <h5 id="paper-glance-title" class="paper-callout__title">Decisions at a glance</h5>
      <table class="paper-table text-sm">
        <thead>
          <tr>
            <th scope="col">Decision</th>
            <th scope="col">Result</th>
          </tr>
        </thead>
        <tbody>
          <tr v-for="d in decisions" :key="d.id" data-testid="paper-glance-row">
            <td data-label="Decision">
              <div class="min-w-0">
                {{ d.decision }}
                <span v-if="d.section" class="type-meta block">{{ d.section }}</span>
              </div>
            </td>
            <td data-label="Result" class="paper-result">{{ resultText(d) || "No result recorded" }}</td>
          </tr>
        </tbody>
      </table>
    </section>

    <template v-for="seg in segments" :key="seg.key">
      <MeetingPaperItems v-if="'items' in seg" :items="seg.items" :labels="labels" :minutes-links="minutesLinks" @open-minutes="$emit('open-minutes', $event)" />

      <h5 v-else-if="seg.block.type === 'section'" class="type-card pt-2" data-testid="paper-section">{{ seg.block.title }}</h5>

      <p v-else-if="seg.block.type === 'paragraph'" class="whitespace-pre-line text-sm t-text-secondary [overflow-wrap:anywhere]" data-testid="paper-paragraph">{{ seg.block.text }}</p>

      <section v-else class="paper-callout" :data-callout="seg.block.kind" data-testid="paper-callout" :aria-label="seg.block.title || undefined">
        <h5 v-if="seg.block.title" class="paper-callout__title">{{ seg.block.title }}</h5>

        <p v-if="seg.block.kind === 'note'" class="whitespace-pre-line text-sm t-text [overflow-wrap:anywhere]">{{ noteText(seg.block) }}</p>

        <table v-else-if="seg.block.kind === 'decisions'" class="paper-table text-sm">
          <thead>
            <tr>
              <th scope="col">Decision</th>
              <th scope="col">Moved by</th>
              <th scope="col">Seconded</th>
              <th scope="col">Result</th>
            </tr>
          </thead>
          <tbody>
            <tr v-for="r in seg.block.rows" :key="r.id">
              <td data-label="Decision">{{ r.decision }}</td>
              <td data-label="Moved by">{{ r.movedBy }}</td>
              <td data-label="Seconded">{{ r.seconded }}</td>
              <td data-label="Result" class="paper-result">{{ resultText(r) }}</td>
            </tr>
          </tbody>
        </table>

        <table v-else-if="seg.block.kind === 'actions'" class="paper-table text-sm">
          <thead>
            <tr>
              <th scope="col">Action</th>
              <th scope="col">Owner</th>
              <th scope="col">Due</th>
            </tr>
          </thead>
          <tbody>
            <tr v-for="r in seg.block.rows" :key="r.id">
              <td data-label="Action">{{ r.action }}</td>
              <td data-label="Owner">{{ r.owner }}</td>
              <td data-label="Due">{{ r.due }}</td>
            </tr>
          </tbody>
        </table>

        <table v-else class="paper-table text-sm">
          <thead class="sr-only">
            <tr>
              <th scope="col">Figure</th>
              <th scope="col">Value</th>
            </tr>
          </thead>
          <tbody>
            <tr v-for="r in seg.block.rows" :key="r.id" class="paper-figure-row">
              <th scope="row" class="paper-figure-label">{{ r.label }}</th>
              <td data-label="Value" class="paper-figure-value">{{ r.value }}</td>
            </tr>
          </tbody>
        </table>
      </section>
    </template>

    <p v-if="kind === 'minutes' && approved && signedLine" class="border-t pt-3 text-sm font-semibold t-text t-border [overflow-wrap:anywhere]" data-testid="paper-signature">{{ signedLine }}</p>

    <div v-if="$slots.actions" class="pt-1" data-testid="paper-actions"><slot name="actions" /></div>
  </article>
</template>

<style scoped>
/* A boxed table that stands out from the text: a heavy accent edge and a tint. */
.paper-callout {
  border: 1px solid var(--theme-border-primary);
  border-left: 4px solid var(--primary);
  border-radius: 0.5rem;
  padding: 0.75rem;
  background: var(--theme-bg-tertiary);
}
.paper-callout__title {
  margin-bottom: 0.5rem;
  font-weight: 600;
}
.paper-table {
  width: 100%;
  border-collapse: collapse;
}
.paper-table th,
.paper-table td {
  padding: 0.375rem 0.5rem;
  text-align: left;
  vertical-align: top;
  overflow-wrap: anywhere;
}
.paper-table thead th {
  font-weight: 600;
  white-space: nowrap;
}
.paper-table tbody tr + tr {
  border-top: 1px solid var(--theme-border-primary);
}
.paper-result {
  font-weight: 700;
  white-space: nowrap;
}
.paper-figure-label {
  font-weight: 400;
  width: 60%;
}
.paper-figure-value {
  font-weight: 700;
  text-align: right;
  font-variant-numeric: tabular-nums;
}

/* Phones: each row stacks, its column name beside the value. */
@media (max-width: 39.99rem) {
  .paper-table thead:not(.sr-only) {
    position: absolute;
    width: 1px;
    height: 1px;
    overflow: hidden;
    clip: rect(0 0 0 0);
  }
  .paper-table tbody tr {
    display: block;
    padding: 0.375rem 0;
  }
  .paper-table tbody td[data-label] {
    display: flex;
    gap: 0.75rem;
    padding: 0.125rem 0.25rem;
  }
  .paper-table tbody td[data-label]::before {
    content: attr(data-label);
    flex: none;
    width: 5.5rem;
    font-weight: 600;
  }
  .paper-table tbody td[data-label=""] {
    display: none;
  }
  .paper-result {
    white-space: normal;
  }
  .paper-table tbody tr.paper-figure-row {
    display: flex;
    justify-content: space-between;
    gap: 0.75rem;
  }
  .paper-figure-label {
    width: auto;
  }
  .paper-table tbody td.paper-figure-value {
    display: block;
  }
  .paper-table tbody td.paper-figure-value::before {
    content: none;
  }
}
</style>
