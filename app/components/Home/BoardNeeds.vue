<script setup lang="ts">
/**
 * HomeBoardNeeds — band 1 for a board member: money approvals waiting, each
 * with a signature Ring (decisions so far against the number needed). Approve
 * or decline in the card; the server decides again (as on the Approvals page).
 */
import { toast } from "vue-sonner";
import { approvalHeadline } from "#core/shared/money/approval-headline";
import { waitingOnWords, type WaitingPerson } from "#core/shared/money/waiting-on";

interface Item {
  id: string;
  kind: string;
  state: string;
  needed: number;
  approvals: number;
  progress: string;
  canDecide: boolean;
  waiting_on: WaitingPerson[];
  subject: any;
}

const orgId = useState<string | null>("selectedOrgId", () => null);
const { user } = useDirectusAuth();
const { buildOrgPath } = useOrgNavigation();
const { prompt } = useConfirm();
const chargePanel = useAppSlideOver("charge");
const approvalPanel = useAppSlideOver("approval");
const busy = ref<string | null>(null);
// The record opens over the home: a charge in its own panel, anything else
// (an expense, a fund transfer) in the approval panel. The link to Approvals stays for a new tab.
const openRecord = (a: Item, e: Event) => {
  e.preventDefault();
  if (a.subject?.type === "charge") chargePanel.open(a.subject.id);
  else approvalPanel.open(a.id);
};

const { data, status, refresh } = useAsyncData(
  () => `board-home-approvals-${orgId.value}`,
  async () =>
    orgId.value
      ? await $fetch<{ approvals: Item[] }>("/api/org/money/approvals", { query: { orgId: orgId.value, view: "open" } }).catch(() => ({ approvals: [] as Item[] }))
      : { approvals: [] as Item[] },
  { watch: [orgId], server: false },
);
// server: false, so the server renders "idle": count it as loading, or the
// server's empty state and the client's first-render spinner disagree at hydration.
const pending = computed(() => status.value === "idle" || status.value === "pending");
const items = computed(() => (data.value?.approvals ?? []).slice(0, 5));
// A decision made in the approval panel shows here once the panel closes.
const route = useRoute();
watch(
  () => String(route.query.slide ?? ""),
  (now, before) => {
    if (before.startsWith("approval:") && !now.startsWith("approval:")) void refresh();
  },
);
const total = computed(() => data.value?.approvals.length ?? 0);

const decide = async (a: Item, decision: "approve" | "reject") => {
  const head = approvalHeadline(a.kind, a.subject);
  const note = await prompt({
    title: decision === "approve" ? "Approve this?" : "Reject this?",
    body: head,
    label: "Note (optional)",
    multiline: true,
    maxLength: 1000,
    confirmLabel: decision === "approve" ? "Approve" : "Reject",
    destructive: decision === "reject",
  });
  if (note === null) return;
  busy.value = a.id;
  try {
    await $fetch(`/api/org/money/approvals/${a.id}/decide`, {
      method: "POST",
      body: { orgId: orgId.value, decision, note: note || null },
    });
    toast.success(decision === "approve" ? "Approved" : "Rejected");
  } catch (e: any) {
    toast.error(e?.data?.message || e?.message || "That didn't work");
  } finally {
    busy.value = null;
    await refresh();
  }
};
</script>

<template>
  <div class="space-y-3" data-testid="home-board-approvals">
    <h2 class="t-eyebrow">Needs you</h2>
    <AppCard class="overflow-hidden py-0">
      <ul class="divide-y">
        <li v-for="a in items" :key="a.id" class="flex flex-wrap items-center gap-x-3 gap-y-2 px-4 py-3" data-testid="home-approval-row">
          <AppChartRing :value="a.approvals" :max="a.needed || 1" :size="44" :format="() => `${a.approvals}/${a.needed}`" label="Signatures" />
          <NuxtLink :to="buildOrgPath('/approvals')" class="min-w-0 flex-1 basis-40" @click="openRecord(a, $event)">
            <span class="line-clamp-2 text-sm font-medium t-text">{{ approvalHeadline(a.kind, a.subject) }}</span>
            <!-- The ring already says "0/2", so the line under the title names who
                 it waits on rather than repeating the count ("0 of 2 approvals"). -->
            <span class="line-clamp-2 text-sm t-text-muted">
              <template v-if="a.waiting_on.length">Waiting on {{ waitingOnWords(a.waiting_on, user?.id) }}</template>
              <template v-else>{{ a.progress }}</template>
            </span>
          </NuxtLink>
          <div v-if="a.canDecide" class="flex w-full justify-end gap-2 sm:w-auto">
            <AppButton size="sm" variant="outline" :disabled="busy === a.id" @click="decide(a, 'reject')">Decline</AppButton>
            <AppButton size="sm" :disabled="busy === a.id" @click="decide(a, 'approve')">Approve</AppButton>
          </div>
        </li>
        <li v-if="!items.length" class="px-4 py-3 text-sm t-text-muted">
          {{ pending ? "Loading approvals…" : "No approvals are waiting." }}
        </li>
      </ul>
    </AppCard>
    <NuxtLink v-if="total > items.length" :to="buildOrgPath('/approvals')" class="text-sm font-medium t-text-secondary">All {{ total }} waiting</NuxtLink>
  </div>
</template>
