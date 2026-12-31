<!--
  Payees — the year's unlabelled rows by who the money was with, in Past Years
  (docs/spec-bank-history-import.md F6). One answer labels all of a payee's
  rows: the suggestion as it stands, or the bulk line editor under the payee.
  The worksheet does the writing. A phone confirms only.
-->
<script setup lang="ts">
import { onBeforeUnmount } from "vue";
import { money } from "~/components/Bank/bank";
import { groupByPayee, isStillToExplain, type PayeeGroup } from "#core/shared/bank/past-payees";
import { needsVendor } from "#core/shared/bank/row-lines";
import {
  KIND_LABELS, EXPENSE_CATEGORIES, OWNER_CATEGORIES, contextOf, draftsFor, namesOf, refusalText, toCents, toLineDraft, wireLine,
  suggestionLines, type PastRow, type YearAnswer,
} from "./past-years";

type Group = PayeeGroup<NonNullable<PastRow["suggestion"]>>;
type Part = { rowIds: string[]; label: Record<string, unknown> } | { rows: Array<{ rowId: string; lines: Array<Record<string, unknown>> }> };

const props = defineProps<{
  year: YearAnswer;
  orgId: string;
  phone?: boolean;
  /** In the side panel, which scrolls by itself. */
  narrow?: boolean;
  saving?: boolean;
  serverError?: string;
  /** Labels each part's rows with its one line; true when all of them took it. */
  label: (parts: Part[]) => Promise<boolean>;
}>();
const emit = defineEmits<{ see: [groupId: string]; explain: []; "vendor-added": [vendor: { id: string; name: string }] }>();

const FIRST = 10;
const nameless = computed(() => props.year.rows.filter(isStillToExplain).length);
const groups = computed<Group[]>(() => groupByPayee(props.year.rows));
const every = ref(false);
const names = computed(() => namesOf(props.year));
const byId = computed(() => new Map(props.year.rows.map((r) => [r.id, r])));
const rowsOf = (g: Group) => g.rowIds.map((id) => byId.value.get(id)!).filter(Boolean);

/** Why a payee is left out of the bulk confirm, by group: a person looks at its rows. */
const held = computed(() => {
  const out = new Map<string, string>();
  for (const g of groups.value) {
    const rows = rowsOf(g);
    const some = (n: number) => (rows.length === 1 ? "" : `${n.toLocaleString("en-US")} of ${rows.length.toLocaleString("en-US")} rows: `);
    const misfit = rows.filter((r) => r.suggestion?.misfit);
    const homeless = rows.filter((r) => r.suggestion?.kind === "owner_payment" && !r.suggestion.unit);
    if (misfit.length) {
      const what = misfit.length === 1 ? `${money(Math.abs(misfit[0]!.amount))} is not` : "the amounts are not";
      out.set(g.id, `Held back. ${some(misfit.length)}${what} this home's dues or an assessment.`);
    } else if (homeless.length) out.set(g.id, rows.length === 1 ? "Held back. Which home paid is not known." : `Held back. ${some(homeless.length)}the home that paid is not known.`);
  }
  return out;
});

/** Would the suggestion save as it stands, on every one of the rows? */
const ready = computed(() => {
  const ctx = contextOf(props.year);
  return new Set(
    groups.value
      .filter((g) => g.suggestion && !held.value.has(g.id) && rowsOf(g).every((r) => {
        if (needsVendor(r.suggestion)) return false;
        const fund = props.year.accounts.find((a) => a.id === r.account)?.fund ?? null;
        const drafts = draftsFor({ ...r, lines: [] }, props.year);
        const whole = drafts.length === 1 ? toCents(r.amount) : undefined;
        const lines = drafts.map((d) => toLineDraft(d, Math.sign(r.amount), fund, whole, props.year.fundsOn));
        return !refusalText(r, lines, ctx);
      }))
      .map((g) => g.id),
  );
});
/** Those with an answer to confirm first, so none hides behind Show All (F26). */
const ordered = computed(() => [...groups.value].sort((a, b) => Number(ready.value.has(b.id)) - Number(ready.value.has(a.id))));
const shown = computed(() => (every.value ? ordered.value : ordered.value.slice(0, FIRST)));

const categoryLabel = (key: string) => [...EXPENSE_CATEGORIES, ...OWNER_CATEGORIES].find((c) => c.key === key)?.label ?? key;
/** "Dues", or "Dues and Special assessment" when two accounts' rows differ. */
function ownerText(g: Group): string {
  const found = [...new Set(rowsOf(g).flatMap((r) => (r.suggestion ? suggestionLines(r.suggestion) : [])).map((l) => l.category).filter(Boolean))] as string[];
  return found.length ? found.map(categoryLabel).join(" and ") : KIND_LABELS.owner_payment;
}
function suggestionText(g: Group): string {
  const s = g.suggestion!;
  return [
    s.unit ? names.value.unit(s.unit) : "",
    s.kind === "owner_payment" ? ownerText(g) : s.kind === "expense" && s.category ? categoryLabel(s.category) : KIND_LABELS[s.kind],
    s.vendor ? names.value.vendor(s.vendor) : "",
  ]
    .filter(Boolean)
    .join(" · ");
}
const rowsWord = (n: number) => (n === 1 ? "1 row" : `${n.toLocaleString("en-US")} rows`);

// ── Answering ──

const root = ref<HTMLElement | null>(null);
const openId = ref<string | null>(null);
/** Whose button was pressed. */
const pressed = ref("");

/**
 * An answered payee leaves the list and the next one's Confirm takes its place,
 * so Confirm takes no press while saving and for a moment after (F33). Not
 * `disabled`: the next payee's button still takes the focus.
 */
const PAUSE_MS = 800;
const resting = ref(false);
let restTimer: ReturnType<typeof setTimeout> | undefined;
onBeforeUnmount(() => clearTimeout(restTimer));

/** The panel stays where it is and the next payee takes the focus. */
async function answered(id: string, at: number) {
  openId.value = null;
  await nextTick();
  const next = shown.value[Math.min(at, shown.value.length - 1)];
  if (next && next.id !== id) root.value?.querySelector<HTMLElement>(`[data-payee="${CSS.escape(next.id)}"] button`)?.focus();
}

/** The panel does not move when the counts above it change height (F33). */
async function send(id: string, parts: Part[]) {
  const at = shown.value.findIndex((x) => x.id === id);
  pressed.value = id;
  const top = () => root.value?.getBoundingClientRect().top ?? 0;
  const was = top();
  clearTimeout(restTimer);
  resting.value = true;
  const ok = await props.label(parts);
  // A refused answer keeps its payee where it is, so there is nothing to wait for.
  if (ok) restTimer = setTimeout(() => (resting.value = false), PAUSE_MS);
  else resting.value = false;
  if (ok) await answered(id, at);
  await nextTick();
  const moved = props.narrow ? 0 : top() - was;
  if (moved) window.scrollBy({ top: moved, behavior: "instant" });
  return ok;
}

/** The suggestion as label requests. */
function partsOf(g: Group): Part[] {
  const s = g.suggestion!;
  // A row of two lines, or one naming its month, is sent with its own lines.
  if (rowsOf(g).some((r) => r.suggestion?.parts || r.suggestion?.forMonths?.length)) {
    return [{ rows: rowsOf(g).map((r) => ({
      rowId: r.id,
      lines: suggestionLines(r.suggestion!).map(({ id: _id, confirmed: _confirmed, strength: _strength, parts: _parts, misfit: _misfit, ...l }: any) => l),
    })) }];
  }
  // Dues and assessments are saved apart, each with its own account's category and fund (F31).
  const parts = new Map<string, PastRow[]>();
  for (const r of rowsOf(g)) {
    const key = s.kind === "owner_payment" ? `${r.suggestion?.category ?? ""}|${r.suggestion?.fund ?? ""}` : "";
    parts.set(key, [...(parts.get(key) ?? []), r]);
  }
  return [...parts.values()].map((rows) => {
    const funds = new Set(rows.map((r) => r.suggestion?.fund ?? null));
    return {
      rowIds: rows.map((r) => r.id),
      label: {
        kind: s.kind,
        unit: s.unit ?? null,
        category: s.kind === "owner_payment" ? (rows[0]!.suggestion?.category ?? null) : (s.category ?? null),
        vendor: s.vendor ?? null,
        // Rows from two accounts each keep their own account's fund.
        fund: funds.size === 1 ? [...funds][0] : null,
        suggestedFrom: s.suggestedFrom ?? null,
        suggestedReason: s.suggestedReason ?? null,
      },
    };
  });
}

function confirm(g: Group) {
  if (!resting.value) void send(g.id, partsOf(g));
}

// ── All that are ready, once looked over ──
/** Confirm All never takes a loan row (docs/plan-loan-tracking.md §4.3): its parts are looked at one by one. */
const lenders = computed(() => new Set((props.year.loans ?? []).flatMap((l) => (l.lender ? [l.lender] : []))));
const isLoan = (g: Group) =>
  rowsOf(g).some((r) => (r.suggestion ? suggestionLines(r.suggestion) : []).some((l) => l.category === "loan_interest" || l.kind.startsWith("loan_") || (!!l.vendor && lenders.value.has(l.vendor))));
const readyGroups = computed(() => ordered.value.filter((g) => ready.value.has(g.id) && !isLoan(g)));
const reviewing = ref(false);
const unticked = ref(new Set<string>());
const chosen = computed(() => readyGroups.value.filter((g) => !unticked.value.has(g.id)));
const chosenRows = computed(() => chosen.value.reduce((n, g) => n + g.rowIds.length, 0));
function reviewAll() {
  openId.value = null;
  unticked.value = new Set();
  reviewing.value = true;
}
function tick(id: string) {
  const next = new Set(unticked.value);
  if (!next.delete(id)) next.add(id);
  unticked.value = next;
}
async function confirmAll() {
  if (resting.value || !chosen.value.length) return;
  if (await send("all", chosen.value.flatMap(partsOf))) reviewing.value = false;
}

function save(g: Group, lines: Array<ReturnType<typeof wireLine>>) {
  const { amount: _whole, forMonths: _months, ...label } = lines[0]!;
  void send(g.id, [{ rowIds: [...g.rowIds], label }]);
}
</script>

<template>
  <section v-if="year.rows.length" ref="root" class="ios-card p-4 space-y-3" aria-labelledby="past-payees-title" data-testid="past-payees">
    <div>
      <h3 id="past-payees-title" class="text-sm font-medium t-text">Who the money was with</h3>
      <p v-if="groups.length" class="text-sm t-text-muted">
        Answer once for each. It labels all their rows, and is remembered for the next statement. {{ groups.length === 1 ? "1 payee" : `${groups.length} payees` }} left.
      </p>
      <p v-else class="text-sm t-text-muted">Every payee is labelled.</p>
    </div>
    <div v-if="reviewing" class="space-y-2" data-testid="payees-review">
      <p class="text-sm t-text">Look these over. Untick any that is wrong.</p>
      <ul class="divide-y rounded-xl border" :class="narrow ? '' : 'max-h-[60vh] overflow-y-auto'">
        <li v-for="g in readyGroups" :key="g.id" :data-review="g.id">
          <label class="flex cursor-pointer items-start gap-3 p-3">
            <input type="checkbox" class="mt-0.5 size-4" :checked="!unticked.has(g.id)" @change="tick(g.id)">
            <span class="min-w-0 space-y-0.5">
              <span class="block text-sm t-text break-words tabular-nums"><span class="font-medium">{{ g.label }}</span> · {{ rowsWord(g.rowIds.length) }} · {{ money(g.totalCents / 100) }} {{ g.direction }}</span>
              <span class="block text-xs t-text-muted">{{ suggestionText(g) }}</span>
            </span>
          </label>
        </li>
      </ul>
      <div class="flex flex-wrap gap-2">
        <AppButton size="sm" :saving="saving" :disabled="saving || !chosen.length" data-testid="payees-confirm-all" @click="confirmAll">Confirm {{ chosen.length }} {{ chosen.length === 1 ? "Payee" : "Payees" }} · {{ rowsWord(chosenRows) }}</AppButton>
        <AppButton size="sm" variant="ghost" @click="reviewing = false">Cancel</AppButton>
      </div>
    </div>
    <AppButton v-else-if="readyGroups.length > 1" size="sm" data-testid="payees-review-open" @click="reviewAll">Confirm All {{ readyGroups.length }} Ready</AppButton>
    <!-- Held to part of the window, so the rows start on the first screen. -->
    <ul v-if="groups.length && !reviewing" class="divide-y rounded-xl border" :class="narrow || phone || openId ? '' : 'max-h-[45vh] overflow-y-auto'">
      <li v-for="g in shown" :key="g.id" class="space-y-2 p-3" :data-payee="g.id">
        <div class="flex flex-wrap items-start justify-between gap-2">
          <div class="min-w-0 space-y-0.5">
            <p class="text-sm t-text break-words tabular-nums">
              <span class="font-medium">{{ g.label }}</span> · {{ rowsWord(g.rowIds.length) }} · {{ money(g.totalCents / 100) }} {{ g.direction }}
            </p>
            <p v-if="g.suggestion" class="text-xs t-text-muted">Suggested: {{ suggestionText(g) }}</p>
            <p v-else-if="g.homeChoice" class="text-xs t-text-muted" data-testid="payee-home-choice">{{ g.homeChoice }}</p>
            <p v-if="held.has(g.id)" class="text-xs t-text-muted" data-testid="payee-held">{{ held.get(g.id) }}</p>
          </div>
          <div class="flex flex-wrap items-center gap-2">
            <AppButton v-if="ready.has(g.id)" size="sm" variant="outline" :saving="saving && pressed === g.id" :disabled="saving" :aria-disabled="resting || undefined" :class="resting && 'opacity-50'" data-testid="payee-confirm" @click="confirm(g)">Confirm</AppButton>
            <template v-if="!phone">
              <AppButton size="sm" variant="ghost" :aria-expanded="openId === g.id" data-testid="payee-change" @click="openId = openId === g.id ? null : g.id">
                {{ ready.has(g.id) ? "Change" : `Label All ${g.rowIds.length.toLocaleString("en-US")}` }}
              </AppButton>
              <AppButton size="sm" variant="ghost" data-testid="payee-see" @click="emit('see', g.id)">See the Rows</AppButton>
            </template>
          </div>
        </div>
        <PastBooksLineEditor
          v-if="!phone && openId === g.id"
          :year="year"
          :rows="rowsOf(g)"
          :seed="g.suggestion"
          :org-id="orgId"
          bulk
          :saving="saving"
          :server-error="serverError"
          @save="(lines) => save(g, lines)"
          @close="openId = null"
          @vendor-added="(v) => emit('vendor-added', v)"
        />
      </li>
    </ul>
    <p v-if="serverError && !openId" role="alert" class="text-sm text-destructive">{{ serverError }}</p>
    <AppButton v-if="groups.length > FIRST && !every" size="sm" variant="ghost" data-testid="payees-show-all" @click="every = true">Show All {{ groups.length }}</AppButton>
    <p v-if="nameless" class="text-sm t-text-muted" data-testid="payees-nameless">
      {{ nameless === 1 ? "1 row has" : `${nameless.toLocaleString("en-US")} rows have` }} no name from the bank.
      <AppButton size="sm" variant="ghost" data-testid="payees-explain" @click="emit('explain')">See Them</AppButton>
    </p>
  </section>
</template>
