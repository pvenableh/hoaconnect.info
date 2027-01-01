<!--
  StatementAccounts — Setup › Bank, the part for months before the books'
  start (docs/spec-past-books.md §2): upload a statement, add an account the
  community has statements of but no bank link, and see (or remove) what was
  uploaded. Accounts with nothing uploaded are linked ones, and are listed
  above with the bank.
-->
<script setup lang="ts">
import { statementYears } from "#core/shared/bank/past-csv";
import { monthSharedText } from "#core/shared/bank/past-sharing";
import { toast } from "vue-sonner";
import { accountLabel, errorOf, fdate, reasonOf } from "~/components/Bank/bank";
import { rowsCsvUrl, type PastAccount, type PastAccountsAnswer, type PastImport } from "./past-books";

/** `addMask`: open the add form with these last four digits (a transfer named an account that is not here). */
const props = defineProps<{ orgId: string; past: PastAccountsAnswer; addMask?: string | null; /** Months shared with owners, any year. */ lockedMonths?: readonly string[]; /** Opened from the ⋯ menu, so it can be closed. */ closable?: boolean }>();
/** `upload`: the host opens the upload wizard, which outlives this list's reloads. */
const emit = defineEmits<{ changed: []; "add-opened": []; upload: []; close: [] }>();
const { confirm } = useConfirm();
const phone = usePhoneLayout();

const shown = computed(() => props.past.accounts.filter((a) => a.statements || a.imports.length));
const addOpen = ref(false);
/** The last four the add form starts with. */
const addLast4 = ref("");
/** Why a statement over a shared month cannot be removed; null when it can. */
function sharedWhy(i: { periodStart: string | null; periodEnd: string | null }): string | null {
  const from = (i.periodStart ?? i.periodEnd)?.slice(0, 7);
  const to = (i.periodEnd ?? i.periodStart)?.slice(0, 7);
  const months = from && to ? (props.lockedMonths ?? []).filter((m) => m >= from && m <= to) : [];
  return months.length ? monthSharedText(months) : null;
}
/** Each statement's Remove. */
const removing = useSaving({ rows: true });

function openAdd(last4 = "") {
  addLast4.value = last4;
  addOpen.value = true;
}

watch(
  () => props.addMask,
  (last4) => {
    if (!last4) return;
    openAdd(last4);
    emit("add-opened");
  },
  { immediate: true },
);

function added() {
  addOpen.value = false;
  emit("changed");
}

const yearsOf = (a: PastAccount) => statementYears(a.imports.filter((i) => i.state === "imported"), props.past.fiscalStartMonth ?? 1);

const period = (i: PastImport) => `${fdate(i.periodStart)} to ${fdate(i.periodEnd)}`;

async function remove(a: PastAccount, i: PastImport) {
  const ok = await confirm({
    title: "Remove this statement?",
    body: `Its rows leave ${accountLabel(a)}, and the uploaded file is deleted.`,
    confirmLabel: "Remove Statement",
    destructive: true,
  });
  if (!ok) return;
  await removing.run(i.id, async () => {
    const send = (clearLabels?: boolean) =>
      $fetch(`/api/org/past-books/imports/${encodeURIComponent(i.id)}`, { method: "DELETE", query: { orgId: props.orgId }, ...(clearLabels ? { body: { clearLabels } } : {}) });
    try {
      try {
        await send();
      } catch (e) {
        const data = (e as { data?: { data?: { labelled?: number; matched?: number } } }).data?.data;
        if (reasonOf(e) !== "import_in_use" || !data?.labelled || data.matched) throw e;
        const both = await confirm({
          title: "Remove the statement and its labels?",
          body: `${data.labelled.toLocaleString("en-US")} of its rows ${data.labelled === 1 ? "is" : "are"} labelled. Those labels go too. This can't be undone.`,
          confirmLabel: "Remove Both",
          destructive: true,
        });
        if (!both) return;
        await send(true);
      }
      toast.success("Statement removed");
      emit("changed");
    } catch (e) {
      toast.error(errorOf(e));
    }
  });
}

async function removeAccount(a: PastAccount) {
  const ok = await confirm({
    title: "Remove Account?",
    body: `Remove ${accountLabel(a)}? Nothing is uploaded to it. This can't be undone.`,
    confirmLabel: "Remove Account",
    destructive: true,
  });
  if (!ok) return;
  await removing.run(a.id, async () => {
    try {
      await $fetch(`/api/org/past-books/accounts/${encodeURIComponent(a.id)}`, { method: "DELETE", query: { orgId: props.orgId } });
      toast.success("Account removed");
      emit("changed");
    } catch (e) {
      toast.error(errorOf(e));
    }
  });
}
</script>

<template>
  <section class="ios-card p-4 sm:p-6 space-y-4" aria-labelledby="past-statements" data-testid="past-statements">
    <div class="flex flex-wrap items-start justify-between gap-2">
      <div class="min-w-0 space-y-1">
        <h2 id="past-statements" tabindex="-1" class="type-card t-text">Past statements</h2>
        <p class="text-sm t-text-muted">
          <template v-if="past.startDate">Upload statements from before your books start on {{ fdate(past.startDate) }}. Nothing here goes into your books.</template>
          <template v-else>Choose your books' start date first. Only the months before it are uploaded.</template>
        </p>
      </div>
      <div v-if="past.canUpload || closable" class="flex flex-wrap gap-2">
        <AppButton v-if="past.canUpload && !phone" size="sm" variant="outline" data-testid="past-add-account" @click="openAdd()">Add an Account</AppButton>
        <AppButton v-if="past.canUpload" size="sm" variant="outline" :disabled="!past.startDate" data-testid="past-upload" @click="emit('upload')">Upload Statements</AppButton>
        <AppButton v-if="closable" size="sm" variant="ghost" class="min-h-11 sm:min-h-0" aria-label="Close Statements and Accounts" data-testid="past-statements-close" @click="emit('close')">Close</AppButton>
      </div>
    </div>

    <ul v-if="shown.length" class="divide-y rounded-xl border">
      <li v-for="a in shown" :key="a.id" class="p-3 sm:p-4 space-y-2" :data-past-account="a.id">
        <div class="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-1">
          <p class="font-medium t-text">
            {{ accountLabel(a) }}
            <span v-if="a.statements" class="ml-2 text-xs font-normal t-text-muted">From uploaded statements</span>
          </p>
          <div v-if="yearsOf(a).length" class="flex flex-wrap gap-x-3 text-sm">
            <a v-for="y in yearsOf(a)" :key="y" :href="rowsCsvUrl(orgId, a.id, { year: y })" download class="t-text-accent hover:underline" data-testid="year-csv">Download {{ y }} as CSV</a>
          </div>
        </div>
        <div v-if="!a.imports.length" class="flex flex-wrap items-center justify-between gap-2">
          <p class="text-sm t-text-muted">Nothing uploaded yet.</p>
          <AppButton v-if="a.statements && past.canUpload && !phone" size="xs" variant="ghost" :saving="removing.is(a.id)" saving-label="Removing…" data-testid="past-remove-account" @click="removeAccount(a)">Remove Account</AppButton>
        </div>
        <ul v-else class="space-y-1">
          <li v-for="i in a.imports" :key="i.id" class="flex flex-wrap items-center gap-x-3 gap-y-1 text-sm t-text" :data-import="i.id">
            <span class="min-w-0 flex-1 tabular-nums">
              {{ period(i) }} · {{ i.rowCount }} {{ i.rowCount === 1 ? "row" : "rows" }}<template v-if="i.state === 'draft'"> · Not finished, remove it and upload again</template>
            </span>
            <a v-if="i.file" :href="`/api/directus/assets/${i.file}`" target="_blank" rel="noopener" class="t-text-accent hover:underline">View File</a>
            <a v-if="i.state === 'imported'" :href="rowsCsvUrl(orgId, a.id, { statement: i.id })" download class="t-text-accent hover:underline" :aria-label="`Download ${period(i)} as CSV`" data-testid="statement-csv">Download CSV</a>
            <template v-if="past.canUpload && !phone">
              <span v-if="sharedWhy(i)" class="w-full type-meta t-text-muted" data-testid="import-shared">{{ sharedWhy(i) }}</span>
              <AppButton v-else size="xs" variant="ghost" :saving="removing.is(i.id)" saving-label="Removing…" @click="remove(a, i)">Remove</AppButton>
            </template>
          </li>
        </ul>
      </li>
    </ul>

    <AppBottomSheet v-model:open="addOpen" title="Add an account" description="For an account you have statements of and no bank link.">
      <PastBooksAddAccountForm v-if="addOpen" :org-id="orgId" :initial-mask="addLast4" @added="added" @cancel="addOpen = false" />
    </AppBottomSheet>
  </section>
</template>
