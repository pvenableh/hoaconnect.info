<!--
  Owners — what owners see, on Past Years › Setup (package PB.7a, plan §2.7;
  docs/spec-finance-year-parts.md §3.5). A statements year is shared through a
  month (share, extend, shorten) and a reference ledger whole, with Unshare for
  both; the board picks a home to see it exactly as its owner will; the owners'
  Something Looks Wrong notes with Answer; a reference ledger's loads with
  Remove. Sharing sends nothing: owners find the year on My account.
-->
<script setup lang="ts">
import { toast } from "vue-sonner";
import type { EarlierNote, EarlierYear } from "#core/shared/money/earlier-history";
import { errorOf, fdate, reasonOf } from "~/components/Bank/bank";
import { monthSpan, monthWord, openRowsText, type ShareMonth } from "#core/shared/bank/past-sharing";
import { shiftMonth } from "#core/shared/finance/month-sources";

interface NoStart {
  oldestYear: number;
  oldestDay: string;
  homes: Array<{
    unitId: string;
    label: string;
    owners: Array<{ linkId: string; name: string; endDate: string | null }>;
    ended: Array<{ name: string; endDate: string }>;
  }>;
}
interface OwnersAnswer {
  year: number;
  source: "statements" | "reference_ledger";
  shared: boolean;
  sharedAt: string | null;
  sharedBy: string | null;
  takenBackAt: string | null;
  canShare: boolean;
  shareProblem: string | null;
  noStart: NoStart | null;
  /** The last month owners see (YYYY-MM): the `was` a share sends. */
  sharedThrough: string | null;
  stateWords: string;
  months: Array<ShareMonth & { canPick: boolean }>;
  changed: Array<{ rowId: string; date: string; text: string }>;
  ownersSeeFinances: boolean;
  units: Array<{ id: string; label: string }>;
  notes: Array<EarlierNote & { home: string; from: string; answeredBy: string | null }>;
  loads: Array<{ importKey: string; rows: number; homes: number; first: string; last: string; loadedAt: string | null }>;
}
interface PreviewAnswer {
  shared: boolean;
  owner: string | null;
  ownerWords: string | null;
  history: EarlierYear | null;
}

const props = defineProps<{ orgId: string; year: number; readOnly: boolean; /** The year is closed: months taken back stay read only. */ closed?: boolean }>();
const emit = defineEmits<{ changed: []; rows: [month: string]; /** Messages from owners with no answer, each time they are read. */ counted: [year: number, open: number] }>();
const { confirm, prompt } = useConfirm();

const part = ref<OwnersAnswer | null>(null);
const unitId = ref("");
const failed = ref("");
const saving = useSaving();
/** The month picked under Share Through. */
const picked = ref("");

async function load() {
  failed.value = "";
  try {
    const r = await $fetch<OwnersAnswer>(`/api/org/past-books/years/${props.year}/owners`, { query: { orgId: props.orgId } });
    picked.value = r.sharedThrough ?? r.months.filter((m) => m.canPick).at(-1)?.month ?? "";
    part.value = r;
    emit("counted", r.year, r.notes.filter((n) => n.state === "open").length);
  } catch (e) {
    failed.value = errorOf(e);
  }
}
onMounted(load);
watch(() => props.year, () => {
  unitId.value = "";
  void load();
});

const canWrite = computed(() => !!part.value?.canShare && !props.readOnly);
const open = computed(() => (part.value?.notes ?? []).filter((n) => n.state === "open").length);

// ── What owners see ─────────────────────────────────────────────────────────

const byMonth = computed(() => part.value?.source === "statements");
const pickedMonth = computed(() => part.value?.months.find((m) => m.month === picked.value) ?? null);
/** The first month that is not ready, with why. */
const blocked = computed(() => part.value?.months.find((m) => m.problem) ?? null);
/** What the button does with the picked month; null when owners already see exactly that. */
const action = computed<"share" | "extend" | "shorten" | null>(() => {
  const p = part.value;
  if (!p || !byMonth.value || !pickedMonth.value) return null;
  if (!p.shared) return "share";
  if (!p.sharedThrough || picked.value === p.sharedThrough) return null;
  return picked.value > p.sharedThrough ? "extend" : "shorten";
});
const actionLabel = computed(() => {
  const word = picked.value ? monthWord(picked.value) : "";
  return { share: `Share Through ${word}`, extend: `Extend to ${word}`, shorten: `Shorten to ${word}` }[action.value ?? "share"];
});
/** Months through the picked one with rows not labelled: said before sharing, and while they stay that way. */
const unlabelled = computed(() => (picked.value ? (part.value?.months ?? []).filter((m) => m.openRows && m.month <= picked.value) : []));
/** Shortening asks for no readiness; sharing more does. */
const actionBlocked = computed(() => action.value !== "shorten" && (!!part.value?.noStart || !pickedMonth.value?.canPick));
const stateLine = computed(() => {
  const p = part.value;
  if (!p) return "";
  if (!p.shared) return p.stateWords;
  const by = ["Shared", p.sharedAt ? fdate(p.sharedAt) : null, p.sharedBy ? `by ${p.sharedBy}` : null].filter(Boolean).join(" ");
  return `${p.stateWords} ${by}.`;
});

async function write(share: boolean, body: Record<string, unknown>, done: string) {
  await saving.run("share", async () => {
    try {
      await $fetch(`/api/org/past-books/years/${props.year}/${share ? "share" : "unshare"}`, { method: "POST", body: { orgId: props.orgId, ...body } });
      toast.success(done);
    } catch (e) {
      toast.error(errorOf(e));
      // Someone else changed what owners see: show it as it is now.
      if (reasonOf(e) !== "sharing_changed") return;
    }
    await load();
    emit("changed");
  });
}

/** A statements year, through the picked month. */
async function shareThrough() {
  const p = part.value;
  const what = action.value;
  const through = picked.value;
  const first = p?.months[0]?.month;
  if (!p || !what || !first) return;
  const span = monthSpan(first, through);
  if (what === "shorten") {
    const back = monthSpan(shiftMonth(through, 1), p.sharedThrough!);
    const after = props.closed ? "The year is closed, so it stays read only until an admin reopens it." : `${back} can be changed again.`;
    if (!(await confirm({ title: `Take ${back} back from owners?`, body: `Owners will see ${span} only. ${after} Owners' notes stay here.`, confirmLabel: actionLabel.value }))) return;
    await write(true, { through, was: p.sharedThrough }, `Owners see ${span}`);
    return;
  }
  const body = [
    "Each owner sees their own home's months on My account, for the time they owned it.",
    p.ownersSeeFinances
      ? "They also see the community's money in and out for these months, here and on Finances if it is turned on."
      : "Finances is hidden from owners in this community, so they do not see the community's totals.",
    "Nothing is sent. Rows already labelled become read only; a row with no label yet can be labelled once. You can add later months at any time.",
    ...p.months.filter((m) => m.month <= through).flatMap((m) => m.warnings),
  ].join(" ");
  if (!(await confirm({ title: `Share ${span} with owners?`, body, confirmLabel: actionLabel.value }))) return;
  await write(true, { through, was: p.sharedThrough }, `Owners see ${span}`);
}

/** A reference ledger, shared whole. */
async function shareWhole() {
  if (!(await confirm({ title: `Share ${props.year} with owners?`, body: "Each owner sees their own home's months on My account, only for the time they owned it, as reference beside their balance. Nothing is sent to them.", confirmLabel: "Share With Owners" }))) return;
  await write(true, {}, `${props.year} shared with owners`);
}

async function unshare() {
  if (!(await confirm({ title: `Take ${props.year} back from owners?`, body: "Owners no longer see it. Their notes stay here.", confirmLabel: "Unshare" }))) return;
  await write(false, {}, `${props.year} taken back`);
}

// ── Homes waiting for a start date ──────────────────────────────────────────

const { buildOrgPath } = useOrgNavigation();
const ownerRow = (unitId: string, linkId: string) => buildOrgPath(`/admin/units/${unitId}?owner=${encodeURIComponent(linkId)}`);

/** One home at a time: never a blanket answer. */
async function confirmBefore(h: NoStart["homes"][number]) {
  const n = part.value?.noStart;
  if (!n) return;
  const who = h.owners.map((o) => o.name).join(" and ");
  const ended = h.ended.map((e) => `${e.name}'s ownership ended ${fdate(e.endDate)}.`);
  const ok = await confirm({
    title: `Did ${who} own ${h.label} before ${n.oldestYear}?`,
    body: [`Sets the start date to ${fdate(n.oldestDay)}: ${h.owners.length === 1 ? "they see" : "each sees"} every year from then on.`, ...ended, "If they bought later, enter the day on the unit instead."].join(" "),
    confirmLabel: "Yes, Before " + n.oldestYear,
  });
  if (!ok) return;
  await saving.run(h.unitId, async () => {
    try {
      await $fetch(`/api/org/past-books/years/${props.year}/owned-before`, { method: "POST", body: { orgId: props.orgId, unitId: h.unitId } });
      toast.success(`${h.label}: start date saved`);
      await load();
      emit("changed");
    } catch (e) {
      toast.error(errorOf(e));
    }
  });
}

// ── Preview as an owner ─────────────────────────────────────────────────────

const preview = ref<PreviewAnswer | null>(null);
const previewFailed = ref("");
/** The range the preview shows: the picked month, which may not be shared yet. */
const previewThrough = computed(() => (byMonth.value && pickedMonth.value && (pickedMonth.value.canPick || picked.value === part.value?.sharedThrough) ? picked.value : ""));
let previewRead = 0;
watch([unitId, previewThrough], async ([id, through]) => {
  const mine = ++previewRead;
  preview.value = null;
  previewFailed.value = "";
  if (!id) return;
  try {
    const r = await $fetch<PreviewAnswer>(`/api/org/past-books/years/${props.year}/owner-view`, { query: { orgId: props.orgId, unitId: id, ...(through ? { through } : {}) } });
    if (mine === previewRead) preview.value = r;
  } catch (e) {
    if (mine === previewRead) previewFailed.value = errorOf(e);
  }
});
/** "once shared through March", when the preview is not what owners see now. */
const notYet = computed(() => {
  if (action.value && previewThrough.value) return `once shared through ${monthWord(previewThrough.value)}`;
  return preview.value?.shared ? "" : "once shared";
});

// ── Notes ───────────────────────────────────────────────────────────────────

const fileHref = (id: string) => `/api/org/past-books/notes/${encodeURIComponent(id)}/file?orgId=${encodeURIComponent(props.orgId)}`;
async function answer(n: OwnersAnswer["notes"][number]) {
  const text = await prompt({
    title: `Answer ${n.from}`,
    body: "They read it under this year on My account. Nothing is emailed. A wrong label is fixed on the Rows tab.",
    label: "Answer",
    multiline: true,
    required: true,
    maxLength: 2000,
    defaultValue: n.answer ?? "",
    confirmLabel: "Send Answer",
    // Written before the dialog closes, so a refusal keeps what was typed.
    save: async (answer) => {
      await $fetch(`/api/org/past-books/notes/${n.id}/answer`, { method: "POST", body: { orgId: props.orgId, answer } });
      await load();
    },
  });
  if (text != null) toast.success("Answer sent");
}

async function removeLoad(l: OwnersAnswer["loads"][number]) {
  if (!(await confirm({ title: "Remove these earlier records?", body: `${l.rows.toLocaleString("en-US")} rows for ${l.homes} homes, ${fdate(l.first)} to ${fdate(l.last)}.`, confirmLabel: "Remove Records", destructive: true }))) return;
  await saving.run(l.importKey, async () => {
    try {
      await $fetch(`/api/org/past-books/reference/${encodeURIComponent(l.importKey)}`, { method: "DELETE", query: { orgId: props.orgId } });
      toast.success("Earlier records removed");
      emit("changed");
      await load();
    } catch (e) {
      toast.error(errorOf(e));
    }
  });
}
</script>

<template>
  <div :ref="saving.root" class="space-y-6" data-testid="past-owners">
    <p v-if="failed" class="text-sm text-destructive" role="alert">{{ failed }} <AppButton variant="link" size="sm" class="h-auto p-0" @click="load">Try Again</AppButton></p>
    <div v-else-if="!part" class="py-10 flex justify-center"><span class="spinner-ios" role="status" aria-label="Loading" /></div>
    <template v-else>
      <section class="space-y-2">
        <p class="text-sm t-text" data-testid="share-state">{{ stateLine }}</p>
        <p v-if="!part.shared && part.takenBackAt" class="type-meta t-text-muted">Taken back from owners {{ fdate(part.takenBackAt) }}.</p>
        <ul v-if="part.changed.length" class="text-sm text-warning" data-testid="shared-changed">
          <li v-for="c in part.changed" :key="c.rowId">{{ c.text }}</li>
        </ul>
        <p v-if="blocked" class="text-sm t-text-muted" data-testid="share-blocked">{{ blocked.problem }}</p>
        <ul v-if="unlabelled.length" class="space-y-1 text-sm text-warning" data-testid="share-unlabelled">
          <li v-for="m in unlabelled" :key="m.month">
            {{ openRowsText(m.month, m.openRows) }}
            <AppButton variant="link" size="sm" class="h-auto p-0" data-testid="share-unlabelled-rows" @click="emit('rows', m.month)">Show Those Rows</AppButton>
          </li>
        </ul>
        <p v-if="!part.shared && part.shareProblem && part.shareProblem !== blocked?.problem" class="text-sm t-text-muted">{{ part.shareProblem }}</p>
        <p v-else-if="part.shared && part.noStart && part.shareProblem" class="text-sm t-text-muted">{{ part.shareProblem }}</p>
        <ul v-if="part.noStart" class="divide-y" data-testid="no-start-homes">
          <li v-for="h in part.noStart.homes" :key="h.unitId" class="py-2 flex flex-wrap items-center justify-between gap-2 text-sm">
            <span class="t-text">
              <span class="font-medium">{{ h.label }}</span>
              <template v-for="o in h.owners" :key="o.linkId">
                · <NuxtLink :to="ownerRow(h.unitId, o.linkId)" class="underline">{{ o.name }}</NuxtLink>
              </template>
            </span>
            <AppButton v-if="canWrite" size="sm" variant="outline" :saving="saving.is(h.unitId)" data-testid="owned-before" @click="confirmBefore(h)">Owned This Home Before {{ part.noStart.oldestYear }}</AppButton>
          </li>
        </ul>
        <p v-if="canWrite && !part.shared && byMonth" class="type-meta t-text-muted">Share before you bring balances forward: owners can check their own months first.</p>
        <div v-if="byMonth && canWrite && part.months.length" class="flex flex-wrap items-center gap-2">
          <label for="share-through" class="type-label t-text">Share through</label>
          <select id="share-through" v-model="picked" class="px-3 py-2 min-h-11 max-w-full border rounded-md bg-background text-sm" data-testid="share-through">
            <option v-if="!picked" value="" disabled>No month is ready</option>
            <option v-for="m in part.months" :key="m.month" :value="m.month" :disabled="!m.canPick">{{ m.canPick ? m.label : (m.problem ?? m.label) }}</option>
          </select>
        </div>
        <div v-if="canWrite" class="flex flex-wrap gap-2">
          <AppButton v-if="action" size="sm" :saving="saving.is('share')" :disabled="actionBlocked" data-testid="share-year" @click="shareThrough">{{ actionLabel }}</AppButton>
          <AppButton v-else-if="!byMonth && !part.shared" size="sm" :saving="saving.is('share')" :disabled="!!part.shareProblem" data-testid="share-year" @click="shareWhole">Share With Owners</AppButton>
          <AppButton v-if="part.shared" size="sm" variant="outline" :saving="saving.is('share')" data-testid="unshare-year" @click="unshare">Unshare</AppButton>
        </div>
      </section>

      <section v-if="part.canShare" class="space-y-3">
        <div class="flex flex-wrap items-center gap-2">
          <label for="owner-preview" class="type-label t-text">See a home as its owner will</label>
          <select id="owner-preview" v-model="unitId" class="px-3 py-2 min-h-11 border rounded-md bg-background text-sm" data-testid="owner-preview">
            <option value="">Choose a home</option>
            <option v-for="u in part.units" :key="u.id" :value="u.id">{{ u.label }}</option>
          </select>
        </div>
        <p v-if="previewFailed" class="text-sm text-destructive" role="alert">{{ previewFailed }}</p>
        <div v-else-if="preview" class="glass-edge p-4 space-y-3" data-testid="owner-preview-card">
          <p class="type-meta t-text-muted">
            <template v-if="preview.owner">As {{ preview.owner }} sees it{{ notYet ? ` ${notYet}` : "" }}.</template>
            <template v-else>{{ preview.ownerWords }}</template>
          </p>
          <PaymentEarlierYear v-if="preview.history" :y="preview.history" />
          <p v-else class="text-sm t-text-muted">This owner held the home on no day of {{ year }}: they see nothing.</p>
        </div>
      </section>

      <section class="space-y-2">
        <p class="type-micro t-text-muted">From owners<template v-if="open"> · {{ open }} open</template></p>
        <p v-if="!part.notes.length" class="text-sm t-text-muted">No owner has said something looks wrong.</p>
        <ul v-else class="divide-y" data-testid="owner-notes">
          <li v-for="n in part.notes" :key="n.id" class="py-3 space-y-1 text-sm">
            <p class="t-text"><span class="font-medium">{{ n.home }}</span> · {{ n.from }}<template v-if="n.sentAt"> · {{ fdate(n.sentAt) }}</template></p>
            <p class="t-text">{{ n.note }}</p>
            <p v-if="n.hasPhoto"><a :href="fileHref(n.id)" target="_blank" rel="noopener" class="underline">Open the photo</a></p>
            <p v-if="n.answer" class="t-text-muted">Answered<template v-if="n.answeredBy"> by {{ n.answeredBy }}</template>: {{ n.answer }}</p>
            <AppButton v-if="canWrite" size="sm" variant="ghost" data-testid="answer-note" @click="answer(n)">{{ n.answer ? "Change Answer" : "Answer" }}</AppButton>
          </li>
        </ul>
      </section>

      <section v-if="part.source === 'reference_ledger'" class="space-y-2">
        <p class="type-micro t-text-muted">Earlier records loaded</p>
        <ul class="divide-y" data-testid="reference-loads">
          <li v-for="l in part.loads" :key="l.importKey" class="py-2 flex flex-wrap items-center justify-between gap-2 text-sm">
            <span class="t-text">{{ l.rows.toLocaleString("en-US") }} rows · {{ l.homes }} homes · {{ fdate(l.first) }} to {{ fdate(l.last) }}</span>
            <AppButton v-if="canWrite" size="sm" variant="ghost" :saving="saving.is(l.importKey)" saving-label="Removing…" @click="removeLoad(l)">Remove</AppButton>
          </li>
        </ul>
      </section>
    </template>
  </div>
</template>
