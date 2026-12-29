<!--
  StatementAccounts — Setup › Bank, the part for months before the books'
  start (docs/spec-past-books.md §2): upload a statement, add an account the
  community has statements of but no bank link, and see (or remove) what was
  uploaded. Accounts with nothing uploaded are linked ones, and are listed
  above with the bank.
-->
<script setup lang="ts">
import { monthSharedText } from "#core/shared/bank/past-sharing";
import { toast } from "vue-sonner";
import { accountLabel, errorOf, fdate, reasonOf } from "~/components/Bank/bank";
import type { PastAccount, PastAccountsAnswer, PastImport } from "./past-books";

/** `addMask`: open the add form with these last four digits (a transfer named an account that is not here). */
const props = defineProps<{ orgId: string; past: PastAccountsAnswer; addMask?: string | null; /** Months shared with owners, any year. */ lockedMonths?: readonly string[] }>();
const emit = defineEmits<{ changed: []; "add-opened": [] }>();
const { confirm } = useConfirm();
const phone = usePhoneLayout();

const shown = computed(() => props.past.accounts.filter((a) => a.statements || a.imports.length));
const uploadOpen = ref(false);
const addOpen = ref(false);
const name = ref("");
const mask = ref("");
const fund = ref("");
const saving = useSaving();
/** Why a statement over a shared month cannot be removed; null when it can. */
function sharedWhy(i: { periodStart: string | null; periodEnd: string | null }): string | null {
  const from = (i.periodStart ?? i.periodEnd)?.slice(0, 7);
  const to = (i.periodEnd ?? i.periodStart)?.slice(0, 7);
  const months = from && to ? (props.lockedMonths ?? []).filter((m) => m >= from && m <= to) : [];
  return months.length ? monthSharedText(months) : null;
}
/** Each statement's Remove. */
const removing = useSaving({ rows: true });
const addError = ref("");

function openAdd() {
  name.value = "";
  mask.value = "";
  fund.value = "";
  addError.value = "";
  addOpen.value = true;
}

watch(
  () => props.addMask,
  (last4) => {
    if (!last4) return;
    openAdd();
    mask.value = last4;
    emit("add-opened");
  },
  { immediate: true },
);

async function addAccount() {
  if (!name.value.trim()) return;
  await saving.run(async () => {
    addError.value = "";
    try {
      await $fetch("/api/org/past-books/accounts", { method: "POST", body: { orgId: props.orgId, name: name.value.trim(), mask: mask.value.trim(), fund: fund.value || null } });
      toast.success("Account added");
      addOpen.value = false;
      emit("changed");
    } catch (e) {
      addError.value = errorOf(e);
    }
  });
}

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
        <h2 id="past-statements" class="type-card t-text">Past statements</h2>
        <p class="text-sm t-text-muted">
          <template v-if="past.startDate">Upload statements from before your books start on {{ fdate(past.startDate) }}. Nothing here goes into your books.</template>
          <template v-else>Choose your books' start date first. Only the months before it are uploaded.</template>
        </p>
      </div>
      <div v-if="past.canUpload" class="flex flex-wrap gap-2">
        <AppButton v-if="!phone" size="sm" variant="outline" data-testid="past-add-account" @click="openAdd">Add an Account</AppButton>
        <AppButton size="sm" variant="outline" :disabled="!past.startDate" data-testid="past-upload" @click="uploadOpen = true">Upload Statement</AppButton>
      </div>
    </div>

    <ul v-if="shown.length" class="divide-y rounded-xl border">
      <li v-for="a in shown" :key="a.id" class="p-3 sm:p-4 space-y-2" :data-past-account="a.id">
        <p class="font-medium t-text">
          {{ accountLabel(a) }}
          <span v-if="a.statements" class="ml-2 text-xs font-normal t-text-muted">From uploaded statements</span>
        </p>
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
            <template v-if="past.canUpload && !phone">
              <span v-if="sharedWhy(i)" class="w-full type-meta t-text-muted" data-testid="import-shared">{{ sharedWhy(i) }}</span>
              <AppButton v-else size="xs" variant="ghost" :saving="removing.is(i.id)" saving-label="Removing…" @click="remove(a, i)">Remove</AppButton>
            </template>
          </li>
        </ul>
      </li>
    </ul>

    <PastBooksUploadSheet v-if="past.canUpload" v-model:open="uploadOpen" :org-id="orgId" :accounts="past.accounts" @done="emit('changed')" />

    <AppBottomSheet v-model:open="addOpen" title="Add an account" description="For an account you have statements of and no bank link.">
      <form :ref="saving.root" class="space-y-3" data-testid="past-add-form" @submit.prevent="addAccount">
        <div class="space-y-1">
          <Label for="pa-name">Account name</Label>
          <AppInput id="pa-name" v-model="name" maxlength="120" placeholder="Operating checking" />
        </div>
        <div class="space-y-1">
          <Label for="pa-mask">Last four digits (optional)</Label>
          <AppInput id="pa-mask" v-model="mask" inputmode="numeric" maxlength="4" />
        </div>
        <div class="space-y-1">
          <Label for="pa-fund">Holds the fund</Label>
          <FundsFundSelect id="pa-fund" :org-id="orgId" :model-value="fund" @update:model-value="fund = $event" />
        </div>
        <p v-if="addError" role="alert" class="text-sm text-destructive">{{ addError }}</p>
        <div class="flex justify-end gap-2">
          <AppButton type="button" variant="outline" @click="addOpen = false">Cancel</AppButton>
          <AppButton type="submit" :saving="saving.is()" :disabled="!name.trim()">Add Account</AppButton>
        </div>
      </form>
    </AppBottomSheet>
  </section>
</template>
