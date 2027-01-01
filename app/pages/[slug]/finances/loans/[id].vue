<script setup lang="ts">
/** One loan (docs/plan-loan-tracking.md §6.3). The server says who may change it. */
import { toast } from "vue-sonner";
import { failureReason } from "#core/shared/failure-reason";
import type { LoanList } from "#core/server/utils/loans";
import LoanCard from "~/components/Finances/Loan/LoanCard.vue";
import LoanSheet from "~/components/Finances/Loan/LoanSheet.vue";
import { CONTRACTOR_NOTE } from "#core/shared/loans/contractor";
import RecordSheet, { type RecordWhat } from "~/components/Finances/Loan/RecordSheet.vue";
import SplitPreview from "~/components/Finances/Loan/SplitPreview.vue";
import { cents, day, FILE_WORDS, KIND_WORDS, PAYS_WORDS } from "~/components/Finances/Loan/words";

definePageMeta({ middleware: ["nav-gate", "subscription"], layout: "auth" });

const route = useRoute();
const { selectedOrgId } = await useSelectedOrg();
const { buildOrgPath } = useOrgNavigation();
// On a cold load the server asks with the reader's own sign-in.
const requestFetch = useRequestFetch();
const { data, error, refresh } = await useAsyncData(
  () => `loan-${selectedOrgId.value}-${route.params.id}`,
  () => (selectedOrgId.value ? requestFetch<LoanList>("/api/org/loans", { query: { orgId: selectedOrgId.value } }) : Promise.resolve(null)),
  { watch: [selectedOrgId] },
);
const loan = computed(() => data.value?.loans.find((l) => l.id === route.params.id) ?? null);
const what = ref<RecordWhat>("payment");
const recording = ref(false);
const editing = ref(false);
const record = (kind: RecordWhat) => {
  what.value = kind;
  recording.value = true;
};
const fileUrl = (id: string) => `/api/org/loans/${loan.value!.id}/files/${id}?orgId=${selectedOrgId.value}`;
const promises = computed(() => {
  const l = loan.value;
  if (!l) return [];
  const account = (id: string | null) => data.value?.options.accounts.find((a) => a.id === id)?.name;
  return [
    l.depositRequired != null && ["Keep a deposit", [`At least ${cents(l.depositRequired)}.`, l.depositNote].filter(Boolean).join(" ")],
    l.autopayRequired && ["Pay by autopay", account(l.payFrom) ? `From ${account(l.payFrom)}.` : "Payments must be by autopay."],
    l.earlyNote && ["Paying early", l.earlyNote],
    l.assessmentsPledged && ["Assessments", "Assessments are promised to the bank."],
    l.rateIfBroken && ["If a promise is broken", l.rateIfBroken],
    l.creditLimit != null && ["Limit", `Up to ${cents(l.creditLimit)}.${l.drawUntil ? ` The last day to draw is ${day(l.drawUntil)}.` : ""}`],
  ].filter(Boolean) as Array<[string, string]>;
});

// §4.4: payments labelled the old way, and ones waiting for their interest amount.
const splitting = ref(false);
const oldCount = computed(() => loan.value?.waiting.filter((w) => w.old).length ?? 0);
const needing = computed(() => loan.value?.waiting.filter((w) => w.needsInterest) ?? []);
async function labelSplit(rows: Array<{ rowId: string; lines: Array<Record<string, unknown>> }>) {
  const done = await send("split", "/api/org/past-books/lines/bulk", { method: "POST", body: { orgId: selectedOrgId.value, rows } });
  if (done) toast.success(`${rows.length} ${rows.length === 1 ? "payment" : "payments"} labelled`);
  return done;
}

const { confirm } = useConfirm();
const saving = useSaving();
async function send(key: string, url: string, options: Record<string, unknown>) {
  let done = false;
  await saving.run(key, async () => {
    try {
      await $fetch(url, options as never);
      await refresh();
      done = true;
    } catch (e) {
      toast.error(failureReason(e, "That didn't save."));
    }
  });
  return done;
}
async function undo(id: string) {
  if (!(await confirm({ title: "Undo this entry?", body: "It stays in the records, marked as undone.", confirmLabel: "Undo Entry", destructive: true }))) return;
  await send(id, `/api/org/loans/${loan.value!.id}/entries/${id}/void`, { method: "POST", body: { orgId: selectedOrgId.value } });
}
async function removeFile(id: string) {
  if (!(await confirm({ title: "Take this document off the loan?", confirmLabel: "Remove", destructive: true }))) return;
  await send(id, fileUrl(id), { method: "DELETE" });
}
const showOwners = (on: boolean) => send("owners", `/api/org/loans/${loan.value!.id}`, { method: "PATCH", body: { orgId: selectedOrgId.value, owner_visible: on } });
async function remove() {
  if (!(await confirm({ title: "Delete this loan?", body: "This can't be undone.", confirmLabel: "Delete Loan", destructive: true }))) return;
  if (await send("delete", `/api/org/loans/${loan.value!.id}?orgId=${selectedOrgId.value}`, { method: "DELETE" })) await navigateTo(buildOrgPath("/finances/loans"));
}
</script>

<template>
  <PageContainer>
    <NuxtLink :to="buildOrgPath('/finances/loans')" class="type-meta">Bank Loans</NuxtLink>
    <p v-if="error" role="alert" class="text-sm text-destructive">{{ failureReason(error, "Couldn't load the loan.") }}</p>
    <p v-else-if="data && !loan" class="type-meta">That loan was not found.</p>
    <div v-else-if="loan && data" class="space-y-4">
      <AppPageHeader :title="loan.title" :description="[loan.lender?.name, loan.loanMask ? `loan ••${loan.loanMask}` : null].filter(Boolean).join(' · ')" />
      <div v-if="data.canManage" class="flex flex-wrap gap-2" data-testid="loan-actions">
        <AppButton @click="record('payment')">Record a Payment</AppButton>
        <AppButton variant="outline" @click="record('draw')">Record a Draw</AppButton>
        <AppButton variant="outline" data-testid="loan-add-added" @click="record('added')">Added by the Lender</AppButton>
        <AppButton variant="outline" @click="record('statement')">Add a Lender Statement</AppButton>
        <AppButton variant="outline" @click="record('terms')">Change the Terms</AppButton>
        <AppButton variant="outline" data-testid="loan-upload-list" @click="record('schedule')">Upload the List of Payments</AppButton>
        <AppButton variant="outline" @click="editing = true">Change the Loan</AppButton>
      </div>

      <LoanCard :loan="loan" />

      <section v-if="loan.warnings.length" class="ios-card space-y-3 p-4" aria-labelledby="loan-attention" data-testid="loan-warnings">
        <h2 id="loan-attention" class="type-card">Needs attention <span class="tabular-nums t-text-muted">{{ loan.warnings.length }}</span></h2>
        <ul class="divide-y">
          <li v-for="(w, i) in loan.warnings" :key="i" class="py-2 text-sm">
            <p class="font-medium">{{ w.title }}</p>
            <p>{{ w.words }}</p>
          </li>
        </ul>
      </section>

      <p v-if="loan.assessmentsToCome && loan.owed != null" class="text-sm t-text" data-testid="loan-assessments">Assessments still to come in: {{ cents(loan.assessmentsToCome) }}. Owed to the bank: {{ cents(loan.owed) }}.</p>
      <p v-if="loan.list" class="type-meta" data-testid="loan-list">The lender's list of payments: {{ loan.list.count }} payments, through {{ day(loan.list.through) }}.</p>

      <section v-if="data.canManage && loan.waiting.length" class="ios-card space-y-2 p-4" data-testid="loan-waiting">
        <p v-if="oldCount" class="text-sm">{{ oldCount === 1 ? "1 payment is" : `${oldCount} payments are` }} labelled as other spending.</p>
        <p v-if="loan.waiting.length > oldCount" class="text-sm">{{ loan.waiting.length - oldCount === 1 ? "1 payment is" : `${loan.waiting.length - oldCount} payments are` }} not yet labelled.</p>
        <ul v-if="needing.length" class="text-sm tabular-nums">
          <li v-for="(w, i) in needing" :key="i">{{ day(w.date) }} · {{ cents(w.cents) }}: needs its interest amount</li>
        </ul>
        <AppButton v-if="!splitting" variant="outline" data-testid="loan-split" @click="splitting = true">{{ oldCount ? "Split Them" : "Label Them" }}</AppButton>
        <SplitPreview v-else :org-id="selectedOrgId!" :loan-id="loan.id" :label="labelSplit" :saving="saving.is('split')" />
      </section>

      <div class="grid gap-6 lg:grid-cols-2">
        <section>
          <h2 class="type-card">What happened</h2>
          <p v-if="!loan.happened.length" class="type-meta">Nothing recorded yet.</p>
          <p v-if="loan.happened.some((h) => h.note?.startsWith(CONTRACTOR_NOTE) && data?.booksStart && h.date < data.booksStart)" class="type-meta" data-testid="loan-contractor-note">Money paid straight to a contractor before your books start was never in your bank account, so it is not in the spending from your statements.</p>
          <ul class="divide-y">
            <li v-for="h in loan.happened" :key="h.id" class="py-2 text-sm">
              <p class="type-meta">{{ KIND_WORDS[h.kind] }} · {{ day(h.date) }}</p>
              <p class="font-medium">{{ h.amount == null ? "" : cents(h.amount) }}{{ h.kind === "statement" ? " owed" : "" }}</p>
              <p v-if="h.kind === 'payment' || h.kind === 'early_paydown'">{{ cents(h.interest ?? 0) }} interest, {{ cents(h.principal ?? 0) }} principal<template v-if="h.fee">, {{ cents(h.fee) }} fee</template>.</p>
              <p v-if="h.owedAfter != null" class="type-meta">Owed after: {{ cents(h.owedAfter) }}</p>
              <p v-if="h.note" class="type-meta">{{ h.note }}</p>
              <AppButton v-if="data.canManage && h.from === 'entry'" variant="ghost" size="sm" @click="undo(h.id)">Undo</AppButton>
              <span v-else-if="h.from === 'bank'" class="type-meta">From the bank statements</span>
            </li>
          </ul>
        </section>

        <div class="space-y-4">
          <section v-if="loan.terms.length">
            <h2 class="type-card">How the terms changed</h2>
            <ul class="divide-y">
              <li v-for="t in loan.terms" :key="t.id" class="py-2 text-sm">
                <p class="type-meta">From {{ day(t.from) }}</p>
                <p class="font-medium">{{ t.payment != null ? `${cents(t.payment)} a month` : PAYS_WORDS[t.pays] }}</p>
                <p>{{ t.rate.toFixed(2) }}%</p>
              </li>
            </ul>
            <AppButton v-if="data.canManage" variant="link" size="sm" data-testid="loan-earlier-rate" @click="record('earlier')">Add an Earlier Rate</AppButton>
          </section>
          <section v-if="promises.length">
            <h2 class="type-card">Promises to the bank</h2>
            <dl class="text-sm"><template v-for="[name, words] in promises" :key="name"><dt class="type-meta mt-2">{{ name }}</dt><dd>{{ words }}</dd></template></dl>
          </section>
          <section>
            <h2 class="type-card">Documents</h2>
            <AppButton v-if="data.canManage" variant="outline" @click="record('file')">Add a Document</AppButton>
            <ul class="divide-y">
              <li v-for="f in loan.files" :key="f.id" class="py-2 text-sm flex items-center justify-between gap-2">
                <span><a :href="fileUrl(f.id)" target="_blank" rel="noopener" class="underline">{{ f.title }}</a><span class="block type-meta">{{ [FILE_WORDS[f.kind], f.dated ? day(f.dated) : null].filter(Boolean).join(" · ") }}</span></span>
                <AppButton v-if="data.canManage" variant="ghost" size="sm" @click="removeFile(f.id)">Remove</AppButton>
              </li>
            </ul>
            <p class="type-meta">Only the board can open these here. Hiding a paper on this page does not answer an owner who asks to see records.</p>
          </section>
          <section v-if="data.canManage" class="space-y-2">
            <label class="flex gap-2 text-sm"><input type="checkbox" :checked="loan.ownerVisible" data-testid="loan-show-owners" @change="showOwners(($event.target as HTMLInputElement).checked)" /> Show This to Owners</label>
            <p class="type-meta">Off, owners see nothing about this loan. When on, they see what it paid for, what is owed, the rate, payments and interest this year.</p>
            <AppButton v-if="!loan.happened.length && !loan.files.length" variant="ghost" size="sm" @click="remove">Delete This Loan</AppButton>
          </section>
        </div>
      </div>

      <RecordSheet v-if="data.canManage" v-model:open="recording" :org-id="selectedOrgId!" :loan="loan" :what="what" :today="data.today" :books-start="data.booksStart" :accounts="data.options.accounts" @saved="refresh()" />
      <LoanSheet v-if="data.canManage" v-model:open="editing" :org-id="selectedOrgId!" :options="data.options" :loan="loan" @saved="refresh()" />
    </div>
  </PageContainer>
</template>
