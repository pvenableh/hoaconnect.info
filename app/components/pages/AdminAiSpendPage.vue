<script setup lang="ts">
// Admins-only AI credit spend overview. Reads GET /api/org/ai-spend (which
// hard-gates to admins) and shows the wallet balance, total spend over a
// window, a per-feature breakdown, and a per-user table. Oversight only — there
// are no per-user caps at launch. Mirrors AdminActivityPage's shell.
import { CREDITS_PER_DOLLAR } from "#core/shared/ai/credits";

const { selectedOrgId } = await useSelectedOrg();
const orgId = computed(() => selectedOrgId.value);

interface SpendUser {
  userId: string | null;
  name: string;
  email: string | null;
  credits: number;
  calls: number;
  answered?: number;
}
interface SpendResponse {
  scope: "all";
  days: number;
  wallet: { balanceCredits: number; allowanceCredits: number; purchasedCredits: number };
  totals: { credits: number; calls: number };
  byFeature: Record<string, number>;
  users: SpendUser[];
  /** Questions to Ask and the assistant since P7, and how many the records answered free. */
  records?: { answered: number; questions: number };
}

// The window is a segmented control, so its value is a string like every other
// one in the app; the API wants a number, converted at the single call site.
const RANGES = [
  { value: "7", label: "7d" },
  { value: "30", label: "30d" },
  { value: "90", label: "90d" },
];

const FEATURE_LABELS: Record<string, string> = {
  draft: "Drafts",
  rewrite: "Rewrites",
  chat: "Assistant chat",
  ask: "Q&A",
  summarize: "Summaries",
  embed: "Document indexing",
  other: "Other",
};

const range = ref("30");
const loading = ref(true);
const accessDenied = ref(false);
const data = ref<SpendResponse | null>(null);

const fmtCredits = (n: number) => Math.round(n).toLocaleString("en-US");
const fmtUsd = (credits: number) =>
  `$${(credits / CREDITS_PER_DOLLAR).toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;

const load = async () => {
  if (!orgId.value) return;
  loading.value = true;
  accessDenied.value = false;
  try {
    data.value = await $fetch<SpendResponse>("/api/org/ai-spend", {
      query: { orgId: orgId.value, days: Number(range.value) },
    });
  } catch (err: any) {
    if (err?.statusCode === 403 || err?.response?.status === 403) accessDenied.value = true;
    data.value = null;
  } finally {
    loading.value = false;
  }
};

onMounted(load);
watch(range, load);

const stats = computed(() => {
  const d = data.value;
  return [
    { label: "Spent this period", value: d ? fmtCredits(d.totals.credits) : "—", sub: d ? fmtUsd(d.totals.credits) : "", icon: "lucide:sparkles" },
    { label: "Assistant + AI calls", value: d ? fmtCredits(d.totals.calls) : "—", sub: "", icon: "lucide:bot" },
    { label: "Balance remaining", value: d ? fmtCredits(d.wallet.balanceCredits) : "—", sub: d ? fmtUsd(d.wallet.balanceCredits) : "", icon: "lucide:wallet" },
    { label: "People using AI", value: d ? fmtCredits(d.users.length) : "—", sub: "", icon: "lucide:users-round" },
  ];
});

const features = computed(() => {
  const d = data.value;
  if (!d) return [];
  return Object.entries(d.byFeature)
    .map(([key, credits]) => ({ key, label: FEATURE_LABELS[key] || key, credits }))
    .sort((a, b) => b.credits - a.credits);
});

const userColumns = [
  { key: "person", label: "Person", sortable: true, value: (r: any) => r.name },
  { key: "calls", label: "Calls", align: "right" as const, sortable: true },
  { key: "answered", label: "From your records", align: "right" as const, sortable: true, value: (r: any) => r.answered ?? 0 },
  { key: "credits", label: "Credits", align: "right" as const, sortable: true },
  { key: "cost", label: "\u2248 Cost", align: "right" as const, value: (r: any) => r.credits },
];
// The phone row (docs/plan-ux-rollout.md 2.9 "Tables"): the person and the cost,
// then credits and calls on the meta line. The desk keeps every column.
const userPhone = { primary: "person", trailing: "cost", meta: ["credits", "calls"] };

// A phone leads with what was spent and what is left; the stat cards fold.
const phone = usePhoneLayout();
const phoneFacts = computed(() => {
  const d = data.value;
  if (!d) return undefined;
  return [
    { value: fmtUsd(d.totals.credits), noun: `spent in ${d.days} days` },
    { value: fmtCredits(d.wallet.balanceCredits), noun: "credits left" },
  ];
});
</script>

<template>
  <div class="space-y-6 p-4 sm:p-6 max-w-6xl mx-auto">
    <AppPageHeader
      title="AI spend"
      description="How the assistant and AI features are using the organization's shared credit wallet."
      :facts="phone && !loading ? phoneFacts : undefined"
    >
      <template #actions>
        <AppSegmentedControl v-model="range" :items="RANGES" size="sm" label="Time range" />
      </template>
    </AppPageHeader>

    <div v-if="accessDenied" class="rounded-xl border t-border">
      <AppEmptyState
        icon="lucide:lock"
        title="AI spend is admin-only"
        description="Spend covers the whole organization's wallet, so it's kept to admins. Ask one of yours if you need visibility."
      />
    </div>

    <template v-else>
      <!-- Stat cards: the desk's; a phone folds them under the facts sentence. -->
      <AppPhoneFold label="Summary">
      <div class="grid grid-cols-2 lg:grid-cols-4 gap-3">
        <AppStatCard
          v-for="s in stats"
          :key="s.label"
          :label="s.label"
          :value="s.value"
          :description="s.sub || undefined"
          :icon="s.icon"
          :loading="loading"
        />
      </div>
      </AppPhoneFold>

      <p v-if="!loading && data?.records?.questions" class="type-meta" data-records-answered>
        Answered from your records: {{ fmtCredits(data.records.answered) }} of {{ fmtCredits(data.records.questions) }}
        {{ data.records.questions === 1 ? "question" : "questions" }}, with no credits used.
      </p>

      <div v-if="loading" class="flex items-center justify-center py-12">
        <div class="spinner-ios" />
      </div>

      <template v-else-if="data">
        <!-- Per-feature breakdown -->
        <div v-if="features.length" class="rounded-xl border t-border t-bg p-4">
          <h2 class="type-card mb-3">By feature</h2>
          <ul class="space-y-2">
            <li v-for="f in features" :key="f.key" class="flex items-center justify-between text-sm">
              <span class="t-text-secondary">{{ f.label }}</span>
              <span class="t-text font-medium tabular-nums">{{ fmtCredits(f.credits) }} <span class="t-text-muted">credits</span></span>
            </li>
          </ul>
        </div>

        <!-- Per-user table -->
        <div class="rounded-xl border t-border t-bg overflow-hidden">
          <div class="px-4 py-3 border-b t-border">
            <h2 class="type-card">By person</h2>
            <p class="type-meta">Credits used in the last {{ data.days }} days. For oversight — there are no per-person limits.</p>
          </div>
          <AppDataTable
            class="px-2 pb-2"
            :columns="userColumns"
            :rows="data.users"
            :row-key="(r: any) => r.userId || r.name"
            :phone="userPhone"
            :phone-page-size="25"
            empty-title="No AI usage yet"
            empty-description="Nobody has spent credits in this period."
            empty-icon="lucide:sparkles"
          >
            <template #cell-person="{ row }">
              <div class="t-text">{{ row.name }}</div>
              <div v-if="row.email" class="hidden sm:block type-micro t-text-muted normal-case tracking-normal">{{ row.email }}</div>
              <!-- A phone row holds two facts on line two, so this one goes under the name. -->
              <div v-if="row.answered" class="sm:hidden type-meta">{{ fmtCredits(row.answered) }} from your records</div>
            </template>
            <!-- The unit words show only on the phone row's meta line (below 640 px); the desk has headers. -->
            <template #cell-calls="{ value }">
              <span class="tabular-nums">{{ fmtCredits(value as number) }}<span class="sm:hidden"> calls</span></span>
            </template>
            <template #cell-answered="{ value }">
              <span class="tabular-nums">{{ fmtCredits(value as number) }}</span>
            </template>
            <template #cell-credits="{ value }">
              <span class="t-text font-medium tabular-nums">{{ fmtCredits(value as number) }}<span class="sm:hidden"> credits</span></span>
            </template>
            <template #cell-cost="{ value }"><span class="tabular-nums">{{ fmtUsd(value as number) }}</span></template>
          </AppDataTable>
        </div>
      </template>
    </template>
  </div>
</template>
