<!--
  WizardQuestion — which account a statement is of, asked by the upload wizard:
  an account that isn't here yet (add it, or choose one), or a file name and a
  statement that disagree. It is asked, never guessed: any statement adds up in
  an empty account.
-->
<script setup lang="ts">
import { accountLabel } from "~/components/Bank/bank";
import AddAccountForm from "./AddAccountForm.vue";
import type { PastAccount } from "./past-books";
import type { StatementWizard } from "./statement-wizard";

const props = defineProps<{ orgId: string; wizard: StatementWizard; question: StatementWizard["questions"][number] }>();
const emit = defineEmits<{ "account-added": [] }>();
const phone = usePhoneLayout();

const adding = ref(false);
const picked = ref(props.question.placement.ask === "which" ? props.question.placement.start : "");
/** The digits a new account starts with: the file name's, else the statement's. */
const digits = computed(() => {
  const p = props.question.placement;
  return p.ask === "no_account" ? p.last4 : (p.named ?? p.printed ?? "");
});
/** Read, and not in the file's name: digits can be misread, and a new account would keep them. */
const readOnly = computed(() => props.question.placement.ask === "no_account" && props.question.files.some((f) => f.status === "read") && !props.question.files.some((f) => f.name.includes(digits.value)));
/** Nothing has been paid for yet, so a file that doesn't belong can still be taken out. */
const removable = computed(() => props.question.files.every((f) => f.status === "new"));
const names = computed(() => props.question.files.map((f) => f.name).join(", "));
const text = computed(() => {
  const p = props.question.placement;
  if (p.ask === "no_account") return `Account ending ${p.last4} isn't here yet.`;
  if (p.named && p.printed && p.named !== p.printed) {
    // No account here ends in what was read, and one ends in the name's digits.
    const known = (digits: string) => props.wizard.accounts.some((a) => a.mask?.slice(-4) === digits);
    return !known(p.printed) && known(p.named)
      ? `The statement reads ••${p.printed}, this account is ••${p.named}. Is it this account?`
      : `The file name says ${p.named} but the statement says ${p.printed}. Which account is this?`;
  }
  return "Which account is this?";
});

function use(accountId: string) {
  const p = props.question.placement;
  if (!accountId) return;
  if (p.ask === "no_account") props.wizard.answer(p.last4, accountId);
  else if (p.named && p.printed) props.wizard.confirmPair(p.named, p.printed, props.question.files, accountId);
  else props.wizard.choose(props.question.files[0]!, accountId);
}
function added(account: PastAccount | null) {
  adding.value = false;
  if (account) {
    props.wizard.accountAdded(account);
    use(account.id);
  }
  emit("account-added");
}
const selectClass = "w-full px-3 py-2 border rounded-md bg-background";
</script>

<template>
  <div class="space-y-2 text-sm t-text" data-testid="wizard-question" data-sheet-no-dirty>
    <p class="font-medium">{{ text }}</p>
    <p class="t-text-muted break-words">{{ names }}</p>
    <div v-if="removable">
      <AppButton v-if="removable" type="button" size="sm" variant="ghost" :aria-label="`Remove ${names}`" data-testid="wizard-question-remove" @click="question.files.forEach((f) => wizard.remove(f))">{{ question.files.length === 1 ? "Remove It" : "Remove Them" }}</AppButton>
    </div>
    <p v-if="readOnly" data-testid="wizard-check-digits">Check that number on the statement before you add the account.</p>
    <template v-if="question.placement.ask === 'no_account' || !wizard.accounts.length || (question.placement.named && !wizard.accounts.some((a) => a.mask?.slice(-4) === digits))">
      <p v-if="phone" class="t-text-muted">Add this account on a computer.</p>
      <template v-else>
        <AddAccountForm v-if="adding" :org-id="orgId" :initial-mask="digits" @added="added" @cancel="adding = false" />
        <AppButton v-else type="button" size="sm" variant="outline" data-testid="wizard-add-account" @click="adding = true">Add This Account</AppButton>
      </template>
    </template>
    <div v-if="!adding && wizard.accounts.length" class="flex flex-wrap items-center gap-2">
      <select v-model="picked" :class="[selectClass, 'sm:!w-auto']" :aria-label="question.placement.ask === 'no_account' ? 'Or choose the account it is' : 'Account'" data-testid="wizard-pick">
        <option value="">{{ question.placement.ask === "no_account" ? "Or choose the account it is" : "Choose the account" }}</option>
        <option v-for="a in wizard.accounts" :key="a.id" :value="a.id">{{ accountLabel(a) }}</option>
      </select>
      <AppButton type="button" size="sm" variant="outline" :disabled="!picked" data-testid="wizard-use-account" @click="use(picked)">Use This Account</AppButton>
    </div>
  </div>
</template>
