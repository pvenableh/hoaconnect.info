<!--
  OpsAiTurn — one AI turn in the operator console. Shut, it shows what kind of
  turn it was and none of its words; opening it reads the text, which records
  who opened it (docs/plan-ai-access.md §2.19).
-->
<script setup lang="ts">
import {
  AI_ACTIVITY_ROUTE_LABELS,
  AI_ACTIVITY_SURFACE_LABELS,
  subjectLabel,
  type ActivityRow,
  type AiActivitySurface,
} from "#core/shared/ai/activity";

const props = defineProps<{ turn: ActivityRow }>();

const open = ref(false);
const loading = ref(false);
const failed = ref(false);
const text = ref<{ question: string | null; answer: string | null; citations: any[] } | null>(null);

async function toggle() {
  open.value = !open.value;
  if (!open.value || text.value || loading.value) return;
  loading.value = true;
  failed.value = false;
  try {
    const res = await $fetch<{ turn: { question: string | null; answer: string | null; citations: any[] } }>(
      `/api/ops/ai-activity/${props.turn.id}`,
    );
    text.value = res.turn;
  } catch {
    failed.value = true;
  } finally {
    loading.value = false;
  }
}

const when = computed(() =>
  new Date(props.turn.date).toLocaleString("en-US", { month: "short", day: "numeric", hour: "numeric", minute: "2-digit" }),
);
const surface = computed(() => AI_ACTIVITY_SURFACE_LABELS[props.turn.surface as AiActivitySurface] ?? props.turn.surface);
const route = computed(() => (props.turn.route ? (AI_ACTIVITY_ROUTE_LABELS[props.turn.route] ?? props.turn.route) : ""));
</script>

<template>
  <li class="px-4 py-3" :data-turn="turn.id">
    <button type="button" class="flex w-full items-start justify-between gap-3 text-left" :aria-expanded="open" @click="toggle">
      <span class="min-w-0">
        <span class="block type-card t-text">{{ subjectLabel(turn.subject) }} · {{ surface }}</span>
        <span class="block type-meta">{{ turn.person }} · {{ turn.community }} · {{ when }}</span>
        <span class="block type-micro t-text-muted">
          {{ [route, `${turn.credits} credits`, turn.model].filter(Boolean).join(" · ") }}
        </span>
      </span>
      <Icon :name="open ? 'lucide:chevron-up' : 'lucide:chevron-down'" class="mt-1 size-4 shrink-0 t-text-muted" />
    </button>
    <div v-if="open" class="mt-3 space-y-3" data-turn-text>
      <p v-if="loading" class="type-meta">Loading…</p>
      <p v-else-if="failed" class="type-meta">Couldn't open this turn.</p>
      <template v-else-if="text">
        <p v-if="!text.question && !text.answer" class="type-meta">
          No text kept: the community turned it off, or the turn is more than 12 months old.
        </p>
        <template v-else>
          <div>
            <p class="type-micro t-text-muted">Question</p>
            <p class="type-meta t-text whitespace-pre-wrap break-words" data-turn-question>{{ text.question }}</p>
          </div>
          <div>
            <p class="type-micro t-text-muted">Answer</p>
            <p class="type-meta t-text whitespace-pre-wrap break-words" data-turn-answer>{{ text.answer || "—" }}</p>
          </div>
          <div v-if="text.citations.length">
            <p class="type-micro t-text-muted">Cited</p>
            <ul class="type-meta">
              <li v-for="(c, i) in text.citations" :key="i">{{ c.label || c.title || c.id }}</li>
            </ul>
          </div>
        </template>
      </template>
    </div>
  </li>
</template>
