<script setup lang="ts">
/**
 * The Ask box for someone without the assistant (docs/plan-ai-access.md §3.4):
 * the same box, searching the community's records. Quick answers and quoted
 * passages with their citations, from GET /api/search. No model, no credits.
 */
import type { Answer } from "#core/shared/search/intents";
import type { Passage } from "#core/shared/search/passages";
import type { SearchGroupResult } from "#core/shared/search";
import type { AiPrompt } from "#core/shared/ai/prompts";

// `prompts`: the person's suggested prompts; the fixed examples without any.
const props = withDefaults(defineProps<{ slug: string; initial?: string; prompts?: AiPrompt[] }>(), {
  initial: "",
  prompts: () => [],
});

interface Found {
  answers: Answer[];
  passages: Passage[];
  groups: SearchGroupResult[];
}

const EXAMPLES = ["When is the next meeting?", "What do I owe?", "What do the rules say about pets?"];

const question = ref(props.initial);
const searching = ref(false);
const found = ref<Found | null>(null);
const error = ref<string | null>(null);
const { run: runPrompt } = useAiPrompts();
const chips = computed(() =>
  props.prompts.length
    ? props.prompts.map((p) => ({ key: p.id, text: p.text, pick: () => void runPrompt(p, { model: null, search }) }))
    : EXAMPLES.map((text) => ({ key: text, text, pick: () => void search(text) })),
);
const canSearch = computed(() => question.value.trim().length > 1 && !searching.value);

const search = async (text?: string) => {
  const q = (text ?? question.value).trim();
  if (q.length < 2 || searching.value) return;
  question.value = q;
  searching.value = true;
  error.value = null;
  found.value = null;
  try {
    found.value = await $fetch<Found>("/api/search", { query: { slug: props.slug, q } });
  } catch (e: any) {
    error.value = (e?.statusCode ?? e?.response?.status) === 403 ? "This community's records are for its members." : "That didn't work. Try again in a moment.";
  } finally {
    searching.value = false;
  }
};

// Carried over from a question the assistant could not take (out of credits).
onMounted(() => {
  if (props.initial) void search();
});

const records = computed(() => (found.value?.groups ?? []).flatMap((g) => g.items.map((i) => ({ ...i, group: g.label }))).slice(0, 5));
const nothing = computed(() => !!found.value && !found.value.answers.length && !found.value.passages.length && !records.value.length);
const href = (to: string) => `/${props.slug}${to === "/" ? "" : to}`;
</script>

<template>
  <div class="ios-card overflow-hidden" data-record-search>
    <div class="p-4 sm:p-5">
      <div class="flex items-start gap-3">
        <span class="mt-0.5 shrink-0 inline-flex items-center justify-center w-8 h-8 rounded-full t-bg-accent/15 t-text-accent">
          <Icon name="i-lucide-search" class="w-4 h-4" />
        </span>
        <div class="min-w-0 flex-1">
          <p class="t-text font-medium">Search your community's records</p>
          <p class="text-xs t-text-muted mt-0.5">Rules, documents, announcements and the ledger, quoted as written.</p>
          <!-- Someone may take an "AI" box to cost credits: this one reads the records and never does. -->
          <p class="mt-1"><AiFreeMark /></p>
        </div>
      </div>

      <form class="mt-3 flex items-center gap-2" @submit.prevent="search()">
        <AppInput v-model="question" :disabled="searching" placeholder="e.g. When is the next meeting?" class="flex-1" />
        <AppButton type="submit" class="rounded-full shrink-0" :disabled="!canSearch">
          <Icon v-if="searching" name="i-lucide-loader-2" class="w-4 h-4 animate-spin" />
          <span v-else>Search</span>
        </AppButton>
      </form>

      <div v-if="!found && !searching && !error" class="mt-2.5 flex flex-wrap gap-1.5">
        <!-- allow-raw-button: an example chip, already a capsule -->
        <!-- allow-pill: an example question to run, as the Ask box offers it -->
        <button
          v-for="c in chips"
          :key="c.key"
          type="button"
          class="px-2.5 py-1 text-[11px] rounded-full t-bg-subtle t-text-secondary hover:t-bg transition-colors"
          data-record-prompt
          @click="c.pick()"
        >
          {{ c.text }}
        </button>
      </div>
    </div>

    <div v-if="error" class="border-t t-border px-4 sm:px-5 py-3">
      <p class="text-sm t-text-secondary">{{ error }}</p>
    </div>

    <div v-else-if="found" class="border-t t-border px-4 sm:px-5 py-4 space-y-3">
      <NuxtLink v-for="a in found.answers" :key="a.intent" :to="href(a.to)" class="block" data-record-answer>
        <span class="block text-sm t-text font-medium">{{ a.title }}</span>
        <span class="block text-sm t-text-secondary">{{ a.text }}</span>
      </NuxtLink>

      <ul v-if="found.passages.length" class="space-y-3">
        <li v-for="p in found.passages" :key="`${p.kind}:${p.id}`" data-record-passage>
          <NuxtLink :to="href(p.to)" class="block">
            <span class="block text-sm t-text font-medium">{{ p.title }}</span>
            <span class="block text-sm t-text-secondary">{{ p.text }}</span>
            <span class="mt-0.5 flex items-center gap-1.5 text-[11px] t-text-muted">
              <Icon name="i-lucide-link" class="w-3 h-3 shrink-0" />
              {{ p.citation }}
            </span>
          </NuxtLink>
        </li>
      </ul>

      <ul v-if="records.length" class="space-y-1">
        <li v-for="r in records" :key="`${r.group}:${r.id}`">
          <NuxtLink :to="href(r.to)" class="text-xs t-text-secondary hover:t-text">
            <span class="font-medium">{{ r.name }}</span>
            <span class="t-text-muted"> · {{ r.group }}</span>
          </NuxtLink>
        </li>
      </ul>

      <p v-if="nothing" class="text-sm t-text-secondary">Nothing in your community's records matched. Your board or property manager can help.</p>
    </div>
  </div>
</template>
