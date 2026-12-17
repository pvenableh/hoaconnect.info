<script setup lang="ts">
/**
 * "Ask the HOA" — the owner-facing question box.
 *
 * Sits above the ledger feed, where an owner already is when they have a
 * question about the community's record. Everything it renders comes from
 * `POST /api/ai/ask`, including the citations: the route returns them as
 * structured data precisely so this component never has to parse the model's
 * prose to find out what the answer leaned on.
 *
 * **The refusal is a first-class state, not an error.** When the community's
 * records don't answer the question, the route replies with `grounded: false`
 * and charges nothing — and this shows that reply plainly rather than dressing
 * it as a failure. A product whose promise is "cited from your own records" has
 * to be visibly comfortable saying "not in them".
 */

// `examples`: the suggested questions are all about Ledger entries, so a viewer
// whose Ledger is empty (a tenant, a new community) would spend a credit to be
// told the records don't say. The page turns them off then.
import type { OwnerBalance } from "#core/shared/money/owner-balance";

const props = withDefaults(defineProps<{ slug: string; examples?: boolean }>(), { examples: true });

import { promptSpends, type AiPrompt } from "#core/shared/ai/prompts";
import type { AiRoute, RecordsCitation } from "#core/shared/ai/route";
import { failureReason } from "#core/shared/failure-reason";

/** The asker's own balance, answered without the model (spec-payments-owner §5A.5). */
interface AccountCitation {
  kind: "account";
  label: string;
  href: string;
}

interface AskResponse {
  answer: string;
  grounded: boolean;
  citations: Array<RecordsCitation | AccountCitation>;
  credits: number;
  balanceCredits?: number;
  balance?: OwnerBalance;
  /** "records" / "cache": answered from the records with no model call (P7). */
  source?: "records" | "cache" | "model";
  route?: AiRoute;
}

const { can, ready } = useAiAccess();
// Without the assistant (switched off, outside the audience, or out of credits)
// the box searches the records instead (AiRecordSearch).
const outOfCredits = ref(false);
const askOn = computed(() => can("ask") && !outOfCredits.value);
const question = ref("");
const asking = ref(false);
const answer = ref<AskResponse | null>(null);
const account = computed(() => answer.value?.citations.find((c): c is AccountCitation => c.kind === "account"));
const sourceCitations = computed(() => (answer.value?.citations ?? []).filter((c): c is RecordsCitation => c.kind !== "account"));
const error = ref<string | null>(null);

// The questions this actually answers well, so the first thing an owner sees is
// a working example rather than an empty box daring them to guess the format.
// Each holds for any community with a Ledger: paid expenses and published
// documents are what every Ledger records, where a question about a manager
// change or one decision has nothing behind it in most communities. Not "what's
// happened lately?": recent entries ride along as context but never make a
// question answerable on their own (`relevantCount` in ask.ts), so it refuses.
const EXAMPLES = [
  "What has the community spent money on?",
  "What did we pay for maintenance?",
  "Which documents were published recently?",
];

const placeholder = computed(() =>
  props.examples ? "e.g. What has the community spent money on?" : "Ask about the community's documents"
);

// The community's suggested prompts (core/shared/ai/prompts), ahead of the
// Ledger examples.
const { prompts, load: loadPrompts, run: runPrompt } = useAiPrompts();
const orgId = useState<string | null>("selectedOrgId", () => null);
watch(orgId, () => void loadPrompts("dashboard"), { immediate: import.meta.client });
const pickPrompt = (p: AiPrompt) => void runPrompt(p, { model: "ask", ask: (text) => void ask(text) });

const canAsk = computed(() => question.value.trim().length > 2 && !asking.value);

// A records answer (plan §2.14) is labelled as one; the model is one tap away.
// The own-balance answer is the asker's account, not a records answer: no "From your records" line and no "Ask anyway".
const fromRecords = computed(() => answer.value?.grounded === true && answer.value.credits === 0 && answer.value.source !== "model" && !account.value);

const ask = async (text?: string, opts: { route?: "reason" } = {}) => {
  const q = (text ?? question.value).trim();
  if (!q || asking.value) return;
  question.value = q;
  asking.value = true;
  error.value = null;
  answer.value = null;
  try {
    answer.value = await $fetch<AskResponse>("/api/ai/ask", {
      method: "POST",
      body: { slug: props.slug, question: q, ...(opts.route ? { route: opts.route } : {}) },
    });
  } catch (e: any) {
    const status = e?.statusCode ?? e?.response?.status;
    outOfCredits.value = status === 402;
    error.value =
      status === 403
          ? "This community's records are for its members."
          : failureReason(e, "That didn't work. Try again in a moment.");
  } finally {
    asking.value = false;
  }
};

const reset = () => {
  answer.value = null;
  error.value = null;
  question.value = "";
};
</script>

<template>
  <!-- The question asked carries over whatever turned Ask off mid-question: an
       empty wallet, or the monthly limit (whose 402 the refusal plugin acts on
       before this component's catch runs). -->
  <AiRecordSearch v-if="ready && !askOn" :slug="props.slug" :initial="question" :prompts="prompts" />
  <div v-else-if="askOn" class="ios-card overflow-hidden">
    <div class="p-4 sm:p-5">
      <div class="flex items-start gap-3">
        <span class="mt-0.5 shrink-0 inline-flex items-center justify-center w-8 h-8 rounded-full t-bg-accent/15 t-text-accent">
          <Icon name="i-lucide-sparkles" class="w-4 h-4" />
        </span>
        <div class="min-w-0 flex-1">
          <p class="t-text font-medium">Ask your community</p>
          <p class="text-xs t-text-muted mt-0.5">
            Answered only from this community's documents and ledger, with the entries
            it used. If the records don't say, it will tell you that instead of guessing.
          </p>
        </div>
      </div>

      <form class="mt-3 flex items-center gap-2" @submit.prevent="ask()">
        <AppInput
          v-model="question"
          :disabled="asking"
          :placeholder="placeholder"
          class="flex-1"
        />
        <AiSpendMark />
        <AppButton type="submit" class="rounded-full shrink-0" :disabled="!canAsk">
          <Icon v-if="asking" name="i-lucide-loader-2" class="w-4 h-4 animate-spin" />
          <span v-else>Ask</span>
        </AppButton>
      </form>

      <div v-if="!answer && !asking && !error && (prompts.length || props.examples)" class="mt-2.5 flex flex-wrap gap-1.5">
        <span v-for="p in prompts" :key="p.id" class="inline-flex items-center gap-1">
          <!-- allow-raw-button: a suggested prompt chip, already a capsule -->
          <!-- allow-pill: a suggested question to run -->
          <button
            type="button"
            class="px-2.5 py-1 text-[11px] rounded-full t-bg-subtle t-text-secondary hover:t-bg transition-colors"
            data-ask-prompt
            @click="pickPrompt(p)"
          >
            {{ p.text }}
          </button>
          <!-- Only a prompt that asks the model spends; a page, a fact or a search is free. -->
          <AiSpendMark v-if="promptSpends(p, 'ask')" />
        </span>
        <span v-for="ex in props.examples ? EXAMPLES : []" :key="ex" class="inline-flex items-center gap-1">
          <!-- allow-raw-button: an example prompt chip, already a capsule -->
          <button
            type="button"
            class="px-2.5 py-1 text-[11px] rounded-full t-bg-subtle t-text-secondary hover:t-bg transition-colors"
            @click="ask(ex)"
          >
            {{ ex }}
          </button>
          <AiSpendMark />
        </span>
      </div>
    </div>

    <div v-if="error" class="border-t t-border px-4 sm:px-5 py-3">
      <p class="text-sm t-text-secondary">{{ error }}</p>
    </div>

    <div v-else-if="answer" class="border-t t-border px-4 sm:px-5 py-4 space-y-3">
      <p v-if="fromRecords" class="text-xs t-text-muted" data-records-answer>
        <AiFreeMark />
      </p>
      <p class="text-sm t-text whitespace-pre-line">{{ answer.answer }}</p>

      <PaymentBalanceLines v-if="answer.balance?.everCharged && account" :balance="answer.balance" :href="account.href" compact />
      <NuxtLink v-if="account" :to="account.href" class="flex w-fit items-center gap-1.5 text-xs t-text-accent underline-offset-2 hover:underline" data-testid="ask-account">
        <Icon name="i-lucide-link" class="w-3 h-3 shrink-0" />
        {{ account.label }}
      </NuxtLink>

      <div v-if="sourceCitations.length" class="space-y-1.5">
        <p class="text-[11px] uppercase tracking-ultra-wide t-text-muted">Sources</p>
        <ul class="space-y-1">
          <li v-for="(c, ci) in sourceCitations" :key="ci">
            <NuxtLink
              :to="`/${props.slug}${c.to}`"
              class="text-xs t-text-secondary hover:t-text inline-flex items-center gap-1.5"
            >
              <Icon name="i-lucide-link" class="w-3 h-3 shrink-0" />
              <span class="font-medium">{{ c.title }}</span>
              <span v-if="c.label !== c.title" class="t-text-muted">{{ c.label }}</span>
            </NuxtLink>
          </li>
        </ul>
      </div>

      <!-- No citations and not grounded: the honest "not in the records" case.
           Said out loud rather than left looking like an empty result. -->
      <p v-else-if="!answer.grounded && !account" class="text-xs t-text-muted italic">
        Nothing in the community's records matched this question.
      </p>

      <div class="flex flex-wrap gap-x-4 gap-y-1">
        <!-- allow-raw-button: a text link under a records answer -->
        <span v-if="fromRecords" class="inline-flex items-center gap-1.5">
          <button type="button" class="text-xs underline t-text-muted" @click="ask(question, { route: 'reason' })">
            Ask the assistant anyway
          </button>
          <AiSpendMark />
        </span>
        <!-- allow-raw-button: a text link under the answer -->
        <button type="button" class="text-xs underline t-text-muted" @click="reset">
          Ask something else
        </button>
      </div>
    </div>
  </div>
</template>
