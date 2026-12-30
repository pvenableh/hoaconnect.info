<!--
  WizardCheck — step 2 of the upload wizard: the reading, then per account what
  is ready, what needs a person and what is missing; and the fix screen for one
  statement. After an import the same screen says what is left.
-->
<script setup lang="ts">
import { onBeforeUnmount } from "vue";
import { statementYears } from "#core/shared/bank/past-csv";
import { PDF_READ_CREDITS } from "#core/shared/bank/statement-batch";
import { accountLabel, fdate } from "~/components/Bank/bank";
import type { PdfStatement } from "#core/shared/bank/statement-pdf";
import MonthStrip from "./MonthStrip.vue";
import { rowsCsvUrl } from "./past-books";
import WizardQuestion from "./WizardQuestion.vue";
import { monthName, monthRuns, plural, type StatementWizard, type WizardFile } from "./statement-wizard";

const props = defineProps<{ orgId: string; wizard: StatementWizard }>();
const emit = defineEmits<{ choose: []; open: [id: number]; "account-added": []; dirty: [dirty: boolean] }>();
const phone = usePhoneLayout();

const open = reactive(new Set<string>());

/** The chosen PDF, shown beside its rows on the fix screen. Stays in this browser. */
const fileUrl = ref<string | null>(null);
watch(
  () => props.wizard.fixing?.file,
  (file) => {
    if (fileUrl.value) URL.revokeObjectURL(fileUrl.value);
    fileUrl.value = file && typeof URL.createObjectURL === "function" ? URL.createObjectURL(file) : null;
    emit("dirty", false);
  },
  { immediate: true },
);
onBeforeUnmount(() => {
  if (fileUrl.value) URL.revokeObjectURL(fileUrl.value);
});

function check(item: WizardFile, pdf: PdfStatement) {
  emit("dirty", false);
  props.wizard.correct(item, pdf);
}
const tick = (item: WizardFile, line: number, on: boolean) => props.wizard.change(item, { ticked: on ? [...item.ticked, line] : item.ticked.filter((n) => n !== line) });

/** What a statement needing a person offers. */
function offers(i: WizardFile) {
  const standing = props.wizard.standing(i);
  const p = i.preview;
  const partly = p?.state === "after_start" && p.afterStart.length < p.rowCount;
  return {
    retry: standing === "fix" && !p,
    fix: standing === "fix" && !!p && ["does_not_add_up", "unreadable", "needs_balances"].includes(p.state),
    leaveLate: partly,
    leaveOut: standing === "could_not_read" || standing === "too_big" || (standing === "fix" && !!p && (p.state === "year_refused" || (p.state === "after_start" && !partly))),
    readAgain: standing === "could_not_read",
  };
}
/** StatementCheck, on the fix screen, says these refusals itself. */
const saidBelow = (i: WizardFile) => ["does_not_add_up", "after_start", "year_refused"].includes(i.preview?.state ?? "");
const nameOf = (i: WizardFile) => (i.span?.periodEnd ? `${monthName(i.span.periodEnd.slice(0, 7))} · ${i.name}` : i.name);
const wordsOf = (i: WizardFile) => {
  const standing = props.wizard.standing(i);
  if (standing === "fix") return props.wizard.words(i);
  return i.note || "It could not be read.";
};
const summary = (s: StatementWizard["sections"][number]) =>
  [
    s.inAlready.length ? `${s.inAlready.length} in` : "",
    `${s.ready.length} ready`,
    s.waiting.length ? `${s.waiting.length} still to read` : "",
    s.attention.length ? `${s.attention.length} to fix` : "",
    s.missing.length ? `${s.missing.length} missing` : "",
  ].filter(Boolean).join(", ");
/** After an import: the years of the account this sitting put rows in. */
const csvYears = (accountId: string) =>
  props.wizard.done === null || props.wizard.running
    ? []
    : statementYears(
        // The days that went in: the check's, without any rows left out.
        props.wizard.items.filter((i) => i.status === "imported" && i.chosen === accountId).map((i) => i.preview ?? i.span ?? { periodStart: null, periodEnd: null }),
        props.wizard.startMonth,
      );
const credits = computed(() => Math.round(props.wizard.unread.length * PDF_READ_CREDITS).toLocaleString("en-US"));
function leaveOut(item: WizardFile) {
  props.wizard.openFix(null);
  props.wizard.leaveOut(item);
}
const loose = computed(() => props.wizard.loose);
const short = (i: WizardFile | null) => (i?.span?.periodEnd ? monthName(i.span.periodEnd.slice(0, 7)).split(" ")[0] : "");
</script>

<template>
  <div class="space-y-4 text-sm t-text" data-testid="wizard-check">
    <template v-if="wizard.fixing">
      <p class="truncate font-medium" data-testid="wizard-fixing">{{ nameOf(wizard.fixing) }}</p>
      <div class="space-y-1" data-sheet-no-dirty>
        <Label for="wizard-account">Account</Label>
        <div class="flex flex-wrap items-center gap-2">
          <select id="wizard-account" :value="wizard.accountOf(wizard.fixing)" class="w-full rounded-md border bg-background px-3 py-2 sm:!w-auto" :disabled="!!wizard.running" data-testid="wizard-account" @change="wizard.choose(wizard.fixing!, ($event.target as HTMLSelectElement).value)">
            <option v-for="a in wizard.accounts" :key="a.id" :value="a.id">{{ accountLabel(a) }}</option>
          </select>
          <AppButton type="button" size="sm" variant="ghost" :disabled="!!wizard.running" data-testid="wizard-leave-this" @click="leaveOut(wizard.fixing)">Leave This Statement Out</AppButton>
        </div>
      </div>
      <p v-if="wizard.standing(wizard.fixing) === 'fix' && !saidBelow(wizard.fixing)" role="alert" class="text-destructive">{{ wizard.words(wizard.fixing) }}</p>
      <p v-else-if="wizard.standing(wizard.fixing) === 'ready'" role="status">This one is ready.</p>
      <template v-if="wizard.fixing.reading">
        <PastBooksStatementCheck
          v-if="wizard.fixing.preview"
          :preview="wizard.fixing.preview"
          :ticked="wizard.fixing.ticked"
          :busy="!!wizard.running"
          :keep-earlier="wizard.keepsEarlier(wizard.fixing)"
          @tick="(line: number, on: boolean) => tick(wizard.fixing!, line, on)"
          @leave-earlier="(on: boolean) => wizard.change(wizard.fixing!, { stray: !on })"
          @only-earlier="wizard.change(wizard.fixing!, { onlyBeforeStart: true })"
        />
        <PastBooksPdfFix
          :key="wizard.fixing.id"
          :statement="wizard.fixing.reading.pdf"
          :doubt="wizard.fixing.preview?.doubt ?? []"
          :days="wizard.fixing.preview?.doubtDays ?? []"
          :problems="wizard.fixing.preview?.problems ?? []"
          :adds-up="wizard.fixing.preview?.state === 'ready'"
          :busy="wizard.standing(wizard.fixing) === 'checking' || wizard.running === 'importing'"
          :file-url="fileUrl"
          @check="(pdf: PdfStatement) => check(wizard.fixing!, pdf)"
          @dirty="(d: boolean) => emit('dirty', d)"
        />
      </template>
    </template>

    <template v-else>
      <div v-if="wizard.running" class="space-y-2" data-testid="wizard-running">
        <p role="status">
          {{ wizard.stopping ? "Stopping after this one." : `${wizard.running === "reading" ? "Reading" : "Importing"} ${wizard.progress.at} of ${wizard.progress.of}. Keep this page open.` }}
        </p>
        <AppButton type="button" size="sm" variant="outline" :disabled="wizard.stopping" data-testid="wizard-stop" @click="wizard.stop()">Stop</AppButton>
      </div>
      <p v-else-if="wizard.done !== null" role="status" class="font-medium" data-testid="wizard-done">
        {{ plural(wizard.done, "statement") }} {{ wizard.done === 1 ? "is" : "are" }} in Past Years.
      </p>
      <p v-if="wizard.stopped" role="alert" class="text-destructive" data-testid="wizard-stopped">{{ wizard.stopped }}</p>
      <p v-if="wizard.spent" class="t-text-muted tabular-nums" data-testid="wizard-spent">{{ Math.round(wizard.spent).toLocaleString("en-US") }} AI credits used.</p>

      <WizardQuestion v-for="q in wizard.questions" :key="q.key" :org-id="orgId" :wizard="wizard" :question="q" @account-added="emit('account-added')" />

      <div v-if="wizard.unread.length && !wizard.running" class="flex flex-wrap items-center gap-2">
        <p data-testid="wizard-cost">{{ plural(wizard.unread.length, "statement") }} still to read, about {{ credits }} AI credits.</p>
        <AppButton type="button" size="sm" variant="ghost" data-testid="wizard-leave-unread" @click="[...wizard.unread].forEach((i) => wizard.leaveOut(i))">{{ wizard.unread.length === 1 ? "Leave It Out" : "Leave Them Out" }}</AppButton>
      </div>

      <ul v-if="wizard.downloads.length" class="divide-y t-border" data-testid="wizard-downloads">
        <li v-for="d in wizard.downloads" :key="d.id" class="flex items-center gap-3 py-1">
          <p class="min-w-0 flex-1 truncate">{{ d.file.name }}</p>
          <AppButton type="button" size="sm" variant="outline" :disabled="!!wizard.running" data-testid="wizard-open" @click="emit('open', d.id)">Open</AppButton>
        </li>
      </ul>

      <ul v-if="loose.length" class="divide-y t-border">
        <li v-for="i in loose" :key="i.id" class="space-y-1 py-2" data-testid="wizard-loose">
          <p class="truncate">{{ i.name }}</p>
          <p class="t-text-muted">{{ (i.note !== wizard.stopped && i.note) || "Not read yet." }}</p>
          <div v-if="i.status === 'could_not_read'" class="flex flex-wrap items-center gap-2">
            <AppButton type="button" size="sm" variant="outline" :disabled="!!wizard.running" @click="wizard.readAgain(i)">Read Again</AppButton>
            <AiSpendMark />
            <AppButton type="button" size="sm" variant="ghost" @click="wizard.leaveOut(i)">Leave Out</AppButton>
          </div>
        </li>
      </ul>

      <section v-for="s in wizard.sections" :key="s.account.id" class="space-y-2" :data-account="s.account.id">
        <div>
          <h3 class="font-medium">{{ accountLabel(s.account) }}</h3>
          <p class="t-text-muted" data-testid="wizard-summary">{{ summary(s) }}</p>
          <p v-if="csvYears(s.account.id).length" class="flex flex-wrap gap-x-3">
            <a v-for="y in csvYears(s.account.id)" :key="y" :href="rowsCsvUrl(orgId, s.account.id, { year: y })" download class="t-text-accent hover:underline" data-testid="wizard-csv">Download {{ y }} as CSV</a>
          </p>
        </div>
        <MonthStrip :cells="s.cells" />

        <div v-for="i in s.early" :key="`early-${i.id}`" class="space-y-1" data-testid="wizard-early">
          <p class="text-warning">
            {{ plural(i.preview!.stray!, "row") }} from before {{ fdate(i.preview!.earlierFrom!) }} {{ i.preview!.stray === 1 ? "is" : "are" }} left out of {{ nameOf(i) }}, so your history starts on the first day of the year.
          </p>
          <AppButton type="button" size="sm" variant="outline" :disabled="!!wizard.running" data-testid="wizard-keep-early" @click="wizard.change(i, { stray: true })">{{ i.preview!.stray === 1 ? "Keep It" : "Keep Them" }}</AppButton>
        </div>

        <div v-for="i in s.assumed" :key="`assumed-${i.id}`" class="space-y-1" data-testid="wizard-remembered">
          <p class="text-warning">{{ nameOf(i) }} reads ••{{ i.reading!.last4 }}. It is here because you answered that for another file.</p>
          <AppButton type="button" size="sm" variant="outline" :disabled="!!wizard.running" @click="wizard.openFix(i)">Check</AppButton>
        </div>

        <p v-for="i in s.refused" :key="`refused-${i.id}`" class="text-destructive" data-testid="wizard-refused">{{ nameOf(i) }} was not imported. {{ i.note }}</p>

        <ul v-if="s.attention.length || s.missing.length || s.breaks.length" class="divide-y t-border">
          <li v-for="i in s.attention" :key="i.id" class="space-y-1 py-2" data-testid="wizard-attention" :data-standing="wizard.standing(i)">
            <p class="truncate">{{ nameOf(i) }}</p>
            <p class="t-text-muted">{{ wordsOf(i) }}</p>
            <div class="flex flex-wrap items-center gap-2">
              <AppButton v-if="offers(i).fix" type="button" size="sm" variant="outline" data-testid="wizard-fix" @click="wizard.openFix(i)">Fix</AppButton>
              <AppButton v-if="offers(i).leaveLate" type="button" size="sm" variant="outline" data-testid="wizard-leave-late" @click="wizard.change(i, { onlyBeforeStart: true })">Leave Them Out</AppButton>
              <AppButton v-if="offers(i).retry" type="button" size="sm" variant="outline" @click="wizard.retry(i)">Try Again</AppButton>
              <template v-if="offers(i).readAgain">
                <AppButton type="button" size="sm" variant="outline" :disabled="!!wizard.running" data-testid="wizard-read-again" @click="wizard.readAgain(i)">Read Again</AppButton>
                <AiSpendMark />
              </template>
              <AppButton v-if="offers(i).leaveOut" type="button" size="sm" variant="ghost" data-testid="wizard-leave-out" @click="wizard.leaveOut(i)">Leave Out</AppButton>
            </div>
          </li>
          <li v-for="r in monthRuns(s.missing)" :key="r.from" class="space-y-1 py-2" data-testid="wizard-missing">
            <p class="text-warning">{{ r.words }} {{ r.many ? "are" : "is" }} missing.</p>
            <AppButton type="button" size="sm" variant="outline" @click="emit('choose')">{{ r.many ? "Add the Files" : "Add the File" }}</AppButton>
          </li>
          <li v-for="g in s.breaks" :key="g.periodStart" class="space-y-1 py-2" data-testid="wizard-break">
            <p class="text-warning">{{ g.words }}</p>
            <div class="flex flex-wrap gap-2">
              <AppButton v-if="g.before?.reading && wizard.standing(g.before) !== 'in'" type="button" size="sm" variant="ghost" @click="wizard.openFix(g.before)">Check {{ short(g.before) }}</AppButton>
              <AppButton v-if="g.after?.reading && wizard.standing(g.after) !== 'in'" type="button" size="sm" variant="ghost" @click="wizard.openFix(g.after)">Check {{ short(g.after) }}</AppButton>
            </div>
          </li>
        </ul>

        <template v-if="s.ready.length">
          <AppButton type="button" size="sm" variant="ghost" :aria-expanded="open.has(s.account.id)" data-testid="wizard-show-ready" @click="open.has(s.account.id) ? open.delete(s.account.id) : open.add(s.account.id)">
            {{ open.has(s.account.id) ? "Hide" : "Show" }} the {{ s.ready.length }} Ready
          </AppButton>
          <ul v-if="open.has(s.account.id)" class="divide-y t-border">
            <li v-for="i in s.ready" :key="i.id" class="flex items-center gap-3 py-1" data-testid="wizard-ready">
              <div class="min-w-0 flex-1">
                <p class="truncate">{{ nameOf(i) }}</p>
                <p v-if="i.note" class="t-text-muted">{{ i.note }}</p>
              </div>
              <span class="t-text-muted">{{ i.preview?.rowCount ? plural(i.preview.toWrite, "row") : "No activity" }}</span>
              <AppButton type="button" size="sm" variant="ghost" @click="wizard.openFix(i)">Check</AppButton>
            </li>
          </ul>
        </template>
      </section>

      <p v-if="phone && wizard.done === null && !wizard.sections.length && !wizard.questions.length && !loose.length" class="t-text-muted">Nothing to check yet.</p>
      <AppButton v-if="!wizard.running && wizard.done === null" type="button" size="sm" variant="ghost" data-testid="wizard-add-files" @click="emit('choose')">Add Files</AppButton>
    </template>
  </div>
</template>
