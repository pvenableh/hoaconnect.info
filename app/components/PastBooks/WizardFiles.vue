<!--
  WizardFiles — step 1 of the upload wizard: the files of the drop under their
  account, and everything that can be settled before a credit is spent.
-->
<script setup lang="ts">
import { PDF_READ_CREDITS, inStatementOrder } from "#core/shared/bank/statement-batch";
import { accountLabel } from "~/components/Bank/bank";
import WizardQuestion from "./WizardQuestion.vue";
import { monthRuns, plural, type StatementWizard } from "./statement-wizard";

const props = defineProps<{ orgId: string; wizard: StatementWizard }>();
const emit = defineEmits<{ choose: []; open: [id: number]; "account-added": [] }>();

const groups = computed(() =>
  props.wizard.accounts
    .map((account) => ({
      account,
      files: inStatementOrder(props.wizard.items.filter((i) => !i.leftOut && props.wizard.accountOf(i) === account.id)),
      missing: props.wizard.namedMissing(account.id),
    }))
    .filter((g) => g.files.length),
);
const loose = computed(() => props.wizard.loose);
const credits = computed(() => Math.round(props.wizard.unread.length * PDF_READ_CREDITS).toLocaleString("en-US"));
</script>

<template>
  <div class="space-y-4 text-sm t-text" data-testid="wizard-files">
    <div class="space-y-2">
      <p>Drop all your monthly PDFs here, for every account at once.</p>
      <AppButton type="button" size="sm" variant="outline" data-testid="wizard-choose" @click="emit('choose')">Choose Files</AppButton>
      <p class="type-meta t-text-muted">The assistant reads each PDF, leaving out account and reference numbers. You check it before anything imports.</p>
    </div>

    <WizardQuestion v-for="q in wizard.questions" :key="q.key" :org-id="orgId" :wizard="wizard" :question="q" @account-added="emit('account-added')" />

    <section v-for="g in groups" :key="g.account.id" class="space-y-1" :data-account="g.account.id">
      <h3 class="font-medium">{{ accountLabel(g.account) }}</h3>
      <ul class="divide-y t-border">
        <li v-for="i in g.files" :key="i.id" class="flex items-center gap-3 py-1" data-testid="wizard-file">
          <div class="min-w-0 flex-1">
            <p class="truncate">{{ i.name }}</p>
            <p v-if="i.note" class="t-text-muted">{{ i.note }}</p>
          </div>
          <AppButton type="button" size="sm" variant="ghost" :aria-label="`Remove ${i.name}`" @click="wizard.remove(i)">Remove</AppButton>
        </li>
      </ul>
      <p v-for="r in monthRuns(g.missing)" :key="r.from" class="text-warning" data-testid="wizard-no-file">No file for {{ r.words }}. Add {{ r.many ? "them" : "it" }} now, or carry on.</p>
    </section>

    <section v-if="loose.length" class="space-y-1" data-testid="wizard-later">
      <h3 class="font-medium">We'll find the account when we read these</h3>
      <ul class="divide-y t-border">
        <li v-for="i in loose" :key="i.id" class="flex items-center gap-3 py-1" data-testid="wizard-file">
          <p class="min-w-0 flex-1 truncate">{{ i.name }}</p>
          <AppButton type="button" size="sm" variant="ghost" :aria-label="`Remove ${i.name}`" @click="wizard.remove(i)">Remove</AppButton>
        </li>
      </ul>
    </section>

    <section v-if="wizard.notRead.length" class="space-y-1">
      <h3 class="font-medium">Not read</h3>
      <ul class="divide-y t-border">
        <li v-for="i in wizard.notRead" :key="i.id" class="flex items-center gap-3 py-1" data-testid="wizard-file">
          <div class="min-w-0 flex-1">
            <p class="truncate">{{ i.name }}</p>
            <p class="t-text-muted">{{ i.note }}</p>
          </div>
          <AppButton type="button" size="sm" variant="ghost" :aria-label="`Remove ${i.name}`" @click="wizard.remove(i)">Remove</AppButton>
        </li>
      </ul>
    </section>

    <section v-if="wizard.downloads.length" class="space-y-1" data-testid="wizard-downloads">
      <h3 class="font-medium">Bank downloads</h3>
      <ul class="divide-y t-border">
        <li v-for="d in wizard.downloads" :key="d.id" class="flex items-center gap-3 py-1">
          <p class="min-w-0 flex-1 truncate">{{ d.file.name }}</p>
          <AppButton type="button" size="sm" variant="outline" data-testid="wizard-open" @click="emit('open', d.id)">Open</AppButton>
          <AppButton type="button" size="sm" variant="ghost" :aria-label="`Remove ${d.file.name}`" @click="wizard.removeDownload(d.id)">Remove</AppButton>
        </li>
      </ul>
    </section>

    <div v-if="wizard.unusable.length" class="space-y-2" data-testid="wizard-unusable">
      <p class="text-warning">
        {{ plural(wizard.unusable.length, "file") }} {{ wizard.unusable.length === 1 ? "looks like a month" : "look like months" }} that can't take statements: after your books start, or in a closed or shared year.
      </p>
      <AppButton type="button" size="sm" variant="outline" @click="wizard.removeUnusable()">Remove Them</AppButton>
    </div>

    <p v-if="wizard.unread.length" class="flex items-center gap-2" data-testid="wizard-cost">
      <AiSpendMark />
      <span>{{ plural(wizard.unread.length, "statement") }} to read, about {{ credits }} AI credits. Longer ones cost more.</span>
    </p>
  </div>
</template>
