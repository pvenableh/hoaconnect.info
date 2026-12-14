<script setup lang="ts">
/**
 * Setup › Funds (docs/spec-funds.md §6, Q8): admins open, edit and close funds,
 * set each fund's opening balance and owner visibility, publish a special
 * assessment, and move money between funds. Reads GET /api/org/funds (the
 * books view for an admin: balance per fund and "Operating owes Reserve").
 * Closing is refused by the server while a fund has open charges; its message
 * is shown as it comes.
 */
import { toast } from "vue-sonner";
import FundSheet, { type FundRecord } from "~/components/Funds/FundSheet.vue";
import FundTransfers from "~/components/Funds/FundTransfers.vue";
import AssessmentWizard from "~/components/Funds/AssessmentWizard.vue";
import PayoutMap from "~/components/Funds/PayoutMap.vue";
import SweepCard from "~/components/Funds/SweepCard.vue";

const { buildOrgPath } = useOrgNavigation();
const { confirm } = useConfirm();
const { selectedOrgId } = await useSelectedOrg();

interface FundRow extends FundRecord {
  balance: number;
  target: number | null;
  progress: number | null;
}
interface Due { from: string; fromName: string | null; to: string; toName: string | null; amount: number }

const { data, status, error, refresh } = await useAsyncData(
  () => `funds-setup-${selectedOrgId.value}`,
  () =>
    selectedOrgId.value
      ? $fetch<{ funds: FundRow[]; dueToFunds: Due[] }>("/api/org/funds", { query: { orgId: selectedOrgId.value } })
      : Promise.resolve({ funds: [] as FundRow[], dueToFunds: [] as Due[] }),
  { server: false, watch: [selectedOrgId], default: () => ({ funds: [] as FundRow[], dueToFunds: [] as Due[] }) }
);
const pending = computed(() => status.value === "idle" || status.value === "pending");
const funds = computed(() => data.value?.funds ?? []);
const dues = computed(() => (data.value?.dueToFunds ?? []).filter((d) => d.amount > 0));
const KIND_LABEL: Record<string, string> = { operating: "Operating", reserve: "Reserve", special_assessment: "Special assessment", other: "Other" };

const money = (v: number | null | undefined) => (v ?? 0).toLocaleString("en-US", { style: "currency", currency: "USD" });
const fdate = (d?: string | null) => (d ? new Date(`${String(d).slice(0, 10)}T12:00:00`).toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric" }) : "");
const errorOf = (e: any) => e?.data?.message || e?.statusMessage || e?.message || "That didn't work.";

// ── Open / edit ──────────────────────────────────────────────────────────────
const sheetOpen = ref(false);
const editing = ref<FundRecord | null>(null);
const openFund = (f: FundRecord | null) => {
  editing.value = f;
  sheetOpen.value = true;
};

// ── Close ────────────────────────────────────────────────────────────────────
const rowBusy = ref<string | null>(null);
const rowError = reactive<Record<string, string>>({});
async function closeFund(f: FundRow) {
  const ok = await confirm({
    title: `Close ${f.name}?`,
    body: `It holds ${money(f.balance)}. A closed fund takes no new charges, schedules or expenses, and cannot be reopened.`,
    confirmLabel: "Close fund",
    destructive: true,
  });
  if (!ok) return;
  rowBusy.value = f.id;
  delete rowError[f.id];
  try {
    await $fetch(`/api/org/funds/${f.id}`, { method: "PATCH", body: { orgId: selectedOrgId.value, fund: { status: "closed" } } });
    toast.success("Fund closed");
    await refresh();
  } catch (e) {
    rowError[f.id] = errorOf(e);
  } finally {
    rowBusy.value = null;
  }
}

// ── Special assessment ───────────────────────────────────────────────────────
const wizardOpen = ref(false);
function published(r: { fund: { name: string }; created: number; replayed: boolean }) {
  wizardOpen.value = false;
  toast.success(r.replayed ? "That assessment was already published" : `Assessment published: ${r.created} charge${r.created === 1 ? "" : "s"} for ${r.fund.name}`);
  void refresh();
}

// ── Transfers ────────────────────────────────────────────────────────────────
const transfers = ref<InstanceType<typeof FundTransfers> | null>(null);
const transferFunds = computed(() => funds.value.map((f) => ({ id: f.id, name: f.name, kind: f.kind, status: f.status })));
const proposeFor = (d: Due) => transfers.value?.startPropose({ from: d.from, to: d.to, amount: d.amount });
// "Operating owes Reserve" is money that landed in Operating for another fund: Operating pays it over.

// On a phone (plan 2.8) the funds read; opening, closing, transfers and assessments stay at the desk.
const phone = usePhoneLayout();
const fundMeta = (f: FundRow) =>
  [KIND_LABEL[f.kind] ?? f.kind, f.status === "closed" ? "Closed" : !f.owner_visible ? "Board only" : null, f.target ? `of ${money(f.target)}` : null]
    .filter(Boolean)
    .join(" · ");
</script>

<template>
  <div class="min-h-screen t-bg t-text">
    <PageContainer class="space-y-6">
      <AppPageHeader
        :back-to="buildOrgPath('/admin/settings')"
        back-label="Settings"
        title="Funds"
        description="Operating, reserves and special assessments. Each charge and expense lands in one fund, and each fund's balance is its opening balance plus what came in, less what went out, plus what was moved."
      >
        <template v-if="!phone" #actions>
          <AppButton variant="outline" size="sm" data-testid="new-assessment" @click="wizardOpen = true">
            <Icon name="lucide:receipt" class="w-4 h-4 mr-1.5" /> Special assessment
          </AppButton>
          <AppButton size="sm" data-testid="new-fund" @click="openFund(null)">
            <Icon name="lucide:plus" class="w-4 h-4 mr-1.5" /> Open a fund
          </AppButton>
        </template>
      </AppPageHeader>

      <!-- What to move between the community's own bank accounts (spec-fund-routing §6). -->
      <SweepCard v-if="selectedOrgId && !error && funds.length" :org-id="selectedOrgId" @moved="refresh()" />

      <div v-if="pending && !funds.length" class="py-16 flex justify-center">
        <span class="spinner-ios" role="status" aria-label="Loading funds" />
      </div>
      <div v-else-if="error" class="ios-card">
        <AppEmptyState icon="lucide:piggy-bank" title="Funds aren't available" :description="errorOf(error)" size="sm">
          <template #actions><AppButton variant="outline" @click="refresh()">Try again</AppButton></template>
        </AppEmptyState>
      </div>

      <AppDeskOnly v-else-if="phone" label="Set up funds on a computer" hint="Open it on a computer to open funds, move money or publish an assessment.">
        <AppGroupedList v-if="dues.length" as="dl" data-testid="due-to-funds-phone">
          <AppGroupedField v-for="d in dues" :key="`${d.from}-${d.to}`" :label="`${d.fromName ?? 'Operating'} owes ${d.toName ?? 'a fund'}`" :value="money(d.amount)" strong />
        </AppGroupedList>
        <AppGroupedList v-if="!funds.length" empty empty-icon="lucide:piggy-bank" empty-title="No funds yet" />
        <AppGroupedList v-else as="ul" aria-label="Funds" data-testid="funds-list-phone">
          <li v-for="f in funds" :key="f.id" :data-fund="f.id">
            <AppGroupedRow :title="f.name" :meta="fundMeta(f)" :trailing="money(f.balance)" />
          </li>
        </AppGroupedList>
      </AppDeskOnly>

      <template v-else>
        <section v-if="dues.length" class="ios-card p-4 sm:p-5 space-y-2" data-testid="due-to-funds">
          <h2 class="type-card t-text">Money held for other funds</h2>
          <p v-for="d in dues" :key="`${d.from}-${d.to}`" class="flex flex-wrap items-center justify-between gap-2 text-sm">
            <span class="t-text">{{ d.fromName ?? "Operating" }} owes {{ d.toName ?? "a fund" }} <strong class="tabular-nums">{{ money(d.amount) }}</strong></span>
            <AppButton size="sm" variant="outline" @click="proposeFor(d)">Propose a transfer</AppButton>
          </p>
        </section>

        <section class="ios-card p-4 sm:p-6 space-y-4" aria-labelledby="funds-list-title">
          <h2 id="funds-list-title" class="type-card t-text">Funds</h2>
          <ul class="divide-y rounded-xl border" data-testid="funds-list">
            <li v-for="f in funds" :key="f.id" class="p-3 sm:p-4 space-y-2" :data-fund="f.id">
              <div class="flex items-start gap-3">
                <div class="min-w-0 flex-1 space-y-0.5">
                  <p class="font-medium t-text flex flex-wrap items-center gap-2">
                    <span class="truncate">{{ f.name }}</span>
                    <span v-if="(KIND_LABEL[f.kind] ?? f.kind) !== f.name" class="type-meta t-text-muted">{{ KIND_LABEL[f.kind] ?? f.kind }}</span>
                    <AppStatusDot v-if="f.status === 'closed'" tone="neutral" label="Closed" />
                    <span v-else-if="!f.owner_visible" class="type-meta t-text-muted">Board only</span>
                  </p>
                  <p v-if="f.purpose" class="text-sm t-text-muted">{{ f.purpose }}</p>
                  <p class="hidden md:block text-xs t-text-muted" :data-class="f.id">Class in your books: {{ f.accounting_class || f.name }}</p>
                  <p v-if="f.opening_balance || f.opening_balance_date" class="text-xs t-text-muted">
                    Opening {{ money(f.opening_balance) }}<template v-if="f.opening_balance_date"> as of {{ fdate(f.opening_balance_date) }}</template>
                  </p>
                </div>
                <div class="text-right shrink-0">
                  <p class="text-lg font-semibold tabular-nums t-text" :data-balance="f.id">{{ money(f.balance) }}</p>
                  <p v-if="f.target" class="text-xs t-text-muted tabular-nums">of {{ money(f.target) }}<template v-if="f.progress != null"> · {{ Math.round(f.progress * 100) }}%</template></p>
                </div>
                <DropdownMenu v-if="f.status !== 'closed'">
                  <DropdownMenuTrigger as-child>
                    <AppButton variant="ghost" size="icon-sm" :aria-label="`More actions for ${f.name}`" :data-more="f.id">
                      <Icon name="lucide:ellipsis" />
                    </AppButton>
                  </DropdownMenuTrigger>
                  <AppDropdownMenuContent align="end">
                    <DropdownMenuItem @select="openFund(f)"><Icon name="lucide:pencil" class="w-4 h-4 mr-2" /> Edit</DropdownMenuItem>
                    <template v-if="f.kind !== 'operating'">
                      <DropdownMenuSeparator />
                      <DropdownMenuItem class="text-destructive" :disabled="rowBusy === f.id" @select="closeFund(f)">
                        <Icon name="lucide:archive" class="w-4 h-4 mr-2" /> Close fund
                      </DropdownMenuItem>
                    </template>
                  </AppDropdownMenuContent>
                </DropdownMenu>
              </div>
              <p v-if="rowError[f.id]" role="alert" class="text-sm text-destructive">{{ rowError[f.id] }}</p>
            </li>
          </ul>
        </section>

        <FundTransfers v-if="selectedOrgId" ref="transfers" :org-id="selectedOrgId" :funds="transferFunds" @changed="refresh()" />
      </template>

      <!-- Where each fund's money goes (docs/spec-fund-routing.md §5): reads on a phone, changes at the desk. -->
      <PayoutMap v-if="selectedOrgId && !error && funds.length" :org-id="selectedOrgId" />

      <FundSheet v-if="selectedOrgId" v-model:open="sheetOpen" :org-id="selectedOrgId" :fund="editing" @saved="refresh()" />

      <AppBottomSheet v-model:open="wizardOpen" title="Special assessment" size="lg">
        <AssessmentWizard v-if="selectedOrgId" :org-id="selectedOrgId" @published="published" />
      </AppBottomSheet>
    </PageContainer>
  </div>
</template>
