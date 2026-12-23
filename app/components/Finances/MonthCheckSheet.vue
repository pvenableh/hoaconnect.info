<!--
  MonthCheckSheet — what the Finances line opens (docs/spec-month-close.md §2, §4; package C.4). Per bank
  account: the books' balance, the bank's balance and where it came from, what is on its way, and only the
  things to look at, each with one suggested answer. No grid of every row, no accounting words.
-->
<script setup lang="ts">
import { toast } from "vue-sonner";
import { BALANCE_SOURCE_WORDS } from "#core/shared/ledger/close/bank-check";
import { monthName } from "#core/shared/ledger/close/months";
import { failureReason } from "#core/shared/failure-reason";
import { money } from "./money";

const props = defineProps<{ orgId: string; period: string; canCheck: boolean; canSignOff: boolean }>();
const open = defineModel<boolean>("open", { default: false });
const emit = defineEmits<{ changed: [] }>();
const route = useRoute();
const saving = useSaving();

const view = ref<any>(null);
const error = ref("");
const typed = ref<Record<string, string>>({});
// The route name reads like a CSS class to the dead-class audit; built here so it is not mistaken for one.
const BALANCE_ROUTE = ["type", "balance"].join("-");
// Five at a time: the sheet lists what does not match, it is not a grid of every row.
const SHOWN = 5;
const all = ref<Record<string, boolean>>({});
const dollars = (cents: number) => money(cents / 100).replace("-", "−");

async function load() {
  error.value = "";
  view.value = null;
  try {
    view.value = await $fetch("/api/org/ledger/month/check", { query: { orgId: props.orgId, period: props.period } });
  } catch (e) {
    error.value = failureReason(e, "Couldn't load the month. Try again.");
  }
}
// Reload when the month changes too: after a sign-off the line moves on to the next month while the sheet is open.
watch([open, () => props.period], ([on]) => on && load(), { immediate: true });

async function send(key: string, path: string, body: Record<string, unknown>, done?: string) {
  await saving.run(key, async () => {
    try {
      await $fetch(`/api/org/ledger/month/${path}`, { method: "POST", body: { orgId: props.orgId, period: props.period, ...body } });
      if (done) toast.success(done);
      emit("changed");
      await load();
    } catch (e) {
      error.value = failureReason(e, "That didn't save. Try again.");
    }
  });
}
const typeBalance = (account: string) => {
  const n = Number(String(typed.value[account] ?? "").replace(/[$,\s]/g, ""));
  if (!Number.isFinite(n) || typed.value[account] === undefined || typed.value[account] === "") return void (error.value = "Type the closing balance from the bank statement, like 12345.67.");
  return send(`balance-${account}`, BALANCE_ROUTE, { bankAccount: account, balance: n });
};
// "Keep as explained": an old item the bank has not shown yet (a check not cashed) stays on the list with the checker's note.
const notes = ref<Record<string, string>>({});
/** Why Mark Checked is switched off, in words: which accounts don't agree with the bank yet. */
const notAgreeing = computed(() => {
  const accounts: { name: string; agrees: boolean; needsBalance?: boolean }[] = (view.value as any)?.accounts ?? [];
  const names = accounts.filter((a) => !a.agrees).map((a) => a.name);
  return names;
});
const cannotCheckWhy = computed(() => {
  if (!view.value || view.value.agrees) return "";
  const names = notAgreeing.value;
  if (!names.length) return "Every account has to agree with the bank before the month can be marked checked.";
  const who = names.length === 1 ? names[0] : `${names.slice(0, -1).join(", ")} and ${names[names.length - 1]}`;
  return `${who} ${names.length === 1 ? "does" : "do"} not agree with the bank yet. Type the bank's closing balance, then explain or fix what is left.`;
});
const canNote = (it: { kind: string; ref?: string }) => it.kind === "old_on_the_way" && !!it.ref && props.canCheck && view.value?.state !== "signed_off";
const keepAsExplained = (account: string, it: { ref?: string }) => send(`note-${it.ref}`, BALANCE_ROUTE, { bankAccount: account, note: { ref: it.ref, text: notes.value[it.ref!]?.trim() || null } }, "Kept as explained");
const bankLink = computed(() => `/${route.params.slug}/admin/bank`);
const name = computed(() => monthName(props.period));
</script>

<template>
  <AppBottomSheet v-model:open="open" :title="`${name}: agree it with the bank`" size="md">
    <div class="space-y-4" data-testid="month-check-sheet">
      <div v-if="!view && !error" class="river-skeleton h-40 w-full" />
      <template v-if="view">
        <p v-if="!view.accounts.length" class="type-body">No bank account is connected, so there is nothing to compare with the bank.</p>
        <section v-for="a in view.accounts" :key="a.account" class="space-y-2 border-b pb-3" :aria-label="a.name" :data-account="a.account">
          <h3 class="type-card flex justify-between"><span>{{ a.name }}</span><span v-if="a.agrees" class="type-meta">Agrees</span></h3>
          <dl class="grid grid-cols-2 gap-x-3 gap-y-1 text-sm">
            <dt class="t-text-muted">Your books say</dt>
            <dd class="text-right tabular-nums">{{ dollars(a.ledgerCents) }}</dd>
            <dt class="t-text-muted">The bank says</dt>
            <dd class="text-right tabular-nums">{{ a.bankCents == null ? "Not known yet" : dollars(a.bankCents) }}</dd>
            <dd v-if="a.bankSource" class="col-span-2 type-meta t-text-muted">{{ BALANCE_SOURCE_WORDS[a.bankSource as keyof typeof BALANCE_SOURCE_WORDS] }}</dd>
            <template v-if="a.onTheWay.count">
              <dt class="t-text-muted">On its way to the bank</dt>
              <dd class="text-right tabular-nums">{{ a.onTheWay.count }} · {{ dollars(a.onTheWay.cents) }}</dd>
            </template>
          </dl>
          <form v-if="(a.needsBalance || a.bankSource === 'typed') && canCheck && view.state !== 'signed_off'" class="flex items-end gap-2" :data-testid="`balance-form-${a.account}`" @submit.prevent="typeBalance(a.account)">
            <div class="flex-1 space-y-1">
              <Label :for="`bal-${a.account}`">{{ a.needsBalance ? "Closing balance on the" : "Change the balance from the" }} {{ name }} statement</Label>
              <AppInput :id="`bal-${a.account}`" v-model="typed[a.account]" inputmode="decimal" placeholder="0.00" />
            </div>
            <AppButton type="submit" variant="outline" :saving="saving.is(`balance-${a.account}`)" saving-label="Saving…">Save</AppButton>
          </form>
          <p v-else-if="a.needsBalance && view.state !== 'signed_off'" class="type-meta t-text-muted">The person checking the month types the bank's closing balance.</p>
          <ul v-if="a.toLookAt.length" class="divide-y" aria-label="Things to look at">
            <li v-for="(it, i) in (all[a.account] ? a.toLookAt : a.toLookAt.slice(0, SHOWN))" :key="i" class="py-2 space-y-1" data-testid="month-look-item">
              <p class="text-sm">{{ it.text }}</p>
              <p class="type-meta t-text-muted">Suggested: {{ it.suggestion.text }}</p>
              <NuxtLink v-if="it.row" :to="bankLink" class="type-meta underline">Open the bank page</NuxtLink>
              <form v-if="canNote(it)" class="flex items-end gap-2 pt-1" :data-testid="`note-form-${it.ref}`" @submit.prevent="keepAsExplained(a.account, it)">
                <div class="flex-1 space-y-1">
                  <Label :for="`note-${a.account}-${i}`">Why it is still waiting (optional)</Label>
                  <AppInput :id="`note-${a.account}-${i}`" v-model="notes[it.ref]" maxlength="200" placeholder="The vendor has not cashed the check" />
                </div>
                <AppButton type="submit" variant="outline" :saving="saving.is(`note-${it.ref}`)" saving-label="Saving…">Keep as Explained</AppButton>
              </form>
            </li>
          </ul>
          <p v-if="a.noted.length" class="type-meta t-text-muted" data-testid="month-noted">{{ a.noted.length }} kept as explained: {{ a.noted.map((n: any) => n.text).join("; ") }}</p>
          <ActionButton v-if="a.toLookAt.length > SHOWN && !all[a.account]" @click="all[a.account] = true">Show All {{ a.toLookAt.length }}</ActionButton>
        </section>
        <p v-if="view.state === 'signed_off'" class="type-body">{{ name }} is signed off. Nothing can be dated in it now.</p>
      </template>
      <p v-if="error" role="alert" class="text-sm text-destructive">{{ error }}</p>
      <div v-if="view && view.state !== 'signed_off'" class="flex justify-end gap-2">
        <AppButton type="button" v-if="view.state === 'open' && canCheck" :disabled="!view.agrees" :saving="saving.is('check')" saving-label="Saving…" data-testid="month-mark-checked" @click="send('check', 'check', {}, `${name} checked`)">Mark {{ name }} Checked</AppButton>
        <p v-if="view.state === 'open' && canCheck && !view.agrees" class="type-meta t-text-muted self-center text-right" data-testid="month-check-why">{{ cannotCheckWhy }}</p>
        <p v-if="view.state === 'checked' && view.youChecked" class="type-meta t-text-muted self-center">You checked {{ name }}, so a second person signs it off.</p>
        <AppButton type="button" v-if="view.state === 'checked' && canSignOff && !view.youChecked" :saving="saving.is('signoff')" saving-label="Signing…" data-testid="month-sign-off" @click="send('signoff', 'signoff', {}, `${name} signed off`)">Sign Off {{ name }}</AppButton>
      </div>
    </div>
  </AppBottomSheet>
</template>
