<!--
  AccountMapping — which QuickBooks account or item each thing posts to, one
  question per role (docs/spec-quickbooks-push.md §2.3, §8). Admin only.
-->
<script setup lang="ts">
import { toast } from "vue-sonner";
import { questionsAsText, type AccountQuestion } from "#core/shared/quickbooks/accounts";
import { errorOf } from "./quickbooks";

const props = defineProps<{ orgId: string }>();
const emit = defineEmits<{ changed: [] }>();

const questions = ref<AccountQuestion[]>([]);
const draft = ref<Record<string, string>>({});
const loadError = ref("");

async function load() {
  loadError.value = "";
  try {
    const r = await $fetch<{ questions: AccountQuestion[] }>("/api/org/quickbooks/accounts", { query: { orgId: props.orgId } });
    questions.value = r.questions;
    draft.value = Object.fromEntries(r.questions.map((q) => [q.key, q.value ?? q.suggestion ?? ""]));
  } catch (e) {
    loadError.value = errorOf(e);
  }
}
onMounted(load);
watch(() => props.orgId, load);

// A suggestion shown but not saved counts as a change.
const answers = computed(() => questions.value.filter((q) => (draft.value[q.key] ?? "") !== (q.value ?? "")).map((q) => ({ key: q.key, qboId: draft.value[q.key] || null })));

const saving = useSaving();
async function save() {
  await saving.run(async () => {
    try {
      await $fetch("/api/org/quickbooks/accounts", { method: "PUT", body: { orgId: props.orgId, answers: answers.value } });
      toast.success("Accounts saved");
      await load();
      emit("changed");
    } catch (e) {
      toast.error(errorOf(e));
    }
  });
}

async function copyQuestions() {
  await navigator.clipboard.writeText(questionsAsText(questions.value));
  toast.success("Questions copied");
}
</script>

<template>
  <section class="ios-card p-4 sm:p-6 space-y-4" data-testid="qbo-accounts" aria-labelledby="qbo-accounts-title">
    <div class="flex flex-wrap items-center justify-between gap-2">
      <h3 id="qbo-accounts-title" class="type-card t-text">Accounts</h3>
      <AppButton v-if="questions.length" size="sm" variant="outline" data-testid="qbo-ask" @click="copyQuestions">Ask Your Bookkeeper</AppButton>
    </div>
    <p v-if="loadError" role="alert" class="text-sm text-destructive">{{ loadError }}</p>
    <div v-for="q in questions" :key="q.key" class="space-y-1">
      <label :for="`qbo-account-${q.key}`" class="text-sm font-medium">{{ q.label }}<span v-if="!q.required" class="t-text-muted"> (optional)</span></label>
      <select :id="`qbo-account-${q.key}`" v-model="draft[q.key]" class="w-full px-3 py-2 border rounded-md bg-background text-sm">
        <option value="">Choose…</option>
        <option v-for="o in q.options" :key="o.id" :value="o.id">{{ o.name }}</option>
      </select>
      <GuideHint id="qb-clearing" v-if="q.key.startsWith('clearing:')" />
    </div>
    <AppButton v-if="questions.length" :saving="saving.is()" :disabled="!answers.length" data-testid="qbo-accounts-save" @click="save">Save Accounts</AppButton>
  </section>
</template>
