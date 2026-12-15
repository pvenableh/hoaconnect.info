<!--
  Owners — a past year's Owners part (package PB.7a, plan §2.7). Share with
  Owners (a closed year, or a reference ledger with rows) and Unshare; the
  board picks a home to see it exactly as its owner will; the owners'
  Something Looks Wrong notes with Answer; a reference ledger's loads with
  Remove. Sharing sends nothing: owners find the year on My account.
-->
<script setup lang="ts">
import { toast } from "vue-sonner";
import type { EarlierNote, EarlierYear } from "#core/shared/money/earlier-history";
import { errorOf, fdate } from "~/components/Bank/bank";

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

const props = defineProps<{ orgId: string; year: number; readOnly: boolean }>();
const emit = defineEmits<{ changed: [] }>();
const { confirm, prompt } = useConfirm();

const part = ref<OwnersAnswer | null>(null);
const unitId = ref("");
const failed = ref("");
const saving = useSaving();

async function load() {
  failed.value = "";
  try {
    part.value = await $fetch<OwnersAnswer>(`/api/org/past-books/years/${props.year}/owners`, { query: { orgId: props.orgId } });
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

async function setShared(share: boolean) {
  const ok = await confirm(share
    ? { title: `Share ${props.year} with owners?`, body: "Each owner sees their own home's months on My account, only for the time they owned it, as reference beside their balance. Nothing is sent to them. Sharing before you bring balances forward lets owners check their months first.", confirmLabel: "Share With Owners" }
    : { title: `Take ${props.year} back from owners?`, body: "Owners no longer see it. Their notes stay here.", confirmLabel: "Unshare" });
  if (!ok) return;
  await saving.run("share", async () => {
    try {
      await $fetch(`/api/org/past-books/years/${props.year}/${share ? "share" : "unshare"}`, { method: "POST", body: { orgId: props.orgId } });
      toast.success(share ? `${props.year} shared with owners` : `${props.year} taken back`);
      await load();
      emit("changed");
    } catch (e) {
      toast.error(errorOf(e));
    }
  });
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
watch(unitId, async (id) => {
  preview.value = null;
  previewFailed.value = "";
  if (!id) return;
  try {
    preview.value = await $fetch<PreviewAnswer>(`/api/org/past-books/years/${props.year}/owner-view`, { query: { orgId: props.orgId, unitId: id } });
  } catch (e) {
    previewFailed.value = errorOf(e);
  }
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
        <p class="text-sm t-text" data-testid="share-state">
          <template v-if="part.shared">{{ ["Shared with owners", part.sharedAt ? fdate(part.sharedAt) : null, part.sharedBy ? `by ${part.sharedBy}` : null].filter(Boolean).join(" ") }}. Each owner sees their own home's months on My account.</template>
          <template v-else-if="part.takenBackAt">Taken back from owners {{ fdate(part.takenBackAt) }}. Owners do not see it.</template>
          <template v-else>Not shared. Owners do not see it.</template>
        </p>
        <p v-if="!part.shared && part.shareProblem" class="text-sm t-text-muted">{{ part.shareProblem }}</p>
        <ul v-if="!part.shared && part.noStart" class="divide-y" data-testid="no-start-homes">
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
        <p v-if="canWrite && !part.shared && part.source === 'statements'" class="type-meta t-text-muted">Share before you bring balances forward: owners can check their own months first.</p>
        <div v-if="canWrite" class="flex gap-2">
          <AppButton v-if="!part.shared" size="sm" :saving="saving.is('share')" :disabled="!!part.shareProblem" data-testid="share-year" @click="setShared(true)">Share With Owners</AppButton>
          <AppButton v-else size="sm" variant="outline" :saving="saving.is('share')" data-testid="unshare-year" @click="setShared(false)">Unshare</AppButton>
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
            <template v-if="preview.owner">As {{ preview.owner }} sees it<template v-if="!preview.shared"> once shared</template>.</template>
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
