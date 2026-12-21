<script setup lang="ts">
/**
 * Reports (docs/spec-finance-levels.md §6): the writers' workspace for the
 * reference reports a community posts, the one Money pill a Records community
 * keeps. An admin, a board seat and a manager with Documents read every report
 * (drafts, withdrawn, board-only); whoever may write also gets the upload sheet,
 * publish, withdraw, delete-a-draft and the required-postings checklist (never
 * enforced). Reads GET /api/org/financial-reports; each action is a route that
 * decides the role again.
 *
 * On a phone (below 768 px) the reports are read-only (docs/plan-ux-rollout.md
 * 2.8): every report still opens, but posting, publishing, withdrawing and
 * deleting stay at the desk, behind one line "Set up reports on a computer"
 * with Copy link. No phone editor is built.
 */
import { toast } from "vue-sonner";
import ReportRow, { type ReportItem } from "~/components/Finance/ReportRow.vue";
import ReportUploadSheet from "~/components/Finance/ReportUploadSheet.vue";
import MissingRecords, { type RecordsFindings } from "~/components/Finance/MissingRecords.vue";
import BookkeeperPackCard from "~/components/Payment/BookkeeperPackCard.vue";
import { failureReason } from "#core/shared/failure-reason";

interface BooksResponse {
  shape: "books" | "owner";
  fiscalYears: number[];
  groups: Array<{ fiscalYear: number; reports: ReportItem[] }>;
  checklist: { fiscalYear: number; items: Array<{ key: string; label: string; done: boolean; report?: string }> } | null;
  records?: RecordsFindings | null;
  viewer: { canWrite: boolean };
}
const EMPTY: BooksResponse = { shape: "books", fiscalYears: [], groups: [], checklist: null, viewer: { canWrite: false } };

const { buildOrgPath } = useOrgNavigation();
const { prompt, confirm } = useConfirm();
const { selectedOrgId } = await useSelectedOrg();

const { data, status, error, refresh } = await useAsyncData(
  () => `financial-reports-${selectedOrgId.value}`,
  () => (selectedOrgId.value ? $fetch<BooksResponse>("/api/org/financial-reports", { query: { orgId: selectedOrgId.value } }) : Promise.resolve(EMPTY)),
  { server: false, watch: [selectedOrgId], default: () => EMPTY }
);
// The whole read-only branch follows the width after mount, so hydration stays clean.
const phone = usePhoneLayout();
const pending = computed(() => status.value === "idle" || status.value === "pending");
const canWrite = computed(() => !!data.value?.viewer.canWrite);
/** Report setup (post, publish, withdraw, delete) is a desk tool. */
const canEdit = computed(() => canWrite.value && !phone.value);
const checklist = computed(() => data.value?.checklist ?? null);

const year = ref("all");
const yearItems = computed(() => [{ value: "all", label: "All years" }, ...(data.value?.fiscalYears ?? []).map((y) => ({ value: String(y), label: `FY ${y}` }))]);
watch(yearItems, (items) => {
  if (!items.some((i) => i.value === year.value)) year.value = "all";
});
const groups = computed(() => (data.value?.groups ?? []).filter((g) => year.value === "all" || String(g.fiscalYear) === year.value));
const total = computed(() => (data.value?.groups ?? []).reduce((n, g) => n + g.reports.length, 0));

const { copyDeskLink } = useDeskLink();

const errorOf = (e: any) => failureReason(e, "That didn't work.");

const uploadOpen = ref(false);
const prefill = ref<{ start: string; end: string } | null>(null);
function uploadFor(period: { start: string; end: string }) {
  // A missing statement is uploaded at the desk: a phone copies the link instead.
  if (phone.value) return copyDeskLink("Upload the statement on a computer", "Open it on a computer to upload the statement.");
  prefill.value = period;
  uploadOpen.value = true;
}
watch(uploadOpen, (isOpen) => {
  if (!isOpen) prefill.value = null;
});
const saving = useSaving({ rows: true });
const rowError = reactive<Record<string, string>>({});

async function patch(r: ReportItem, report: Record<string, unknown>, done: string) {
  await saving.run(r.id, async () => {
    delete rowError[r.id];
    try {
      await $fetch(`/api/org/financial-reports/${r.id}`, { method: "PATCH", body: { orgId: selectedOrgId.value, report } });
      toast.success(done);
      await refresh();
    } catch (e) {
      rowError[r.id] = errorOf(e);
    }
  });
}

const publish = async (r: ReportItem) => {
  const who = r.audience === "board" ? "the board" : "every member";
  const ok = await confirm({ title: `Publish ${r.title}?`, body: `It becomes readable by ${who}.`, confirmLabel: "Publish" });
  if (ok) await patch(r, { status: "published" }, "Report published");
};

async function withdraw(r: ReportItem) {
  const reason = await prompt({
    title: `Withdraw ${r.title}?`,
    body: "It stays on record but is no longer shown. The reason goes in the community ledger.",
    label: "Why is it withdrawn?",
    required: true,
    maxLength: 300,
    confirmLabel: "Withdraw",
    destructive: true,
    save: (text) => $fetch(`/api/org/financial-reports/${r.id}`, { method: "PATCH", body: { orgId: selectedOrgId.value, report: { status: "withdrawn", reason: text } } }),
  });
  if (!reason) return;
  toast.success("Report withdrawn");
  await refresh();
}

async function remove(r: ReportItem) {
  const ok = await confirm({ title: `Delete ${r.title}?`, body: "Only a draft can be deleted. This can't be undone.", confirmLabel: "Delete", destructive: true });
  if (!ok) return;
  await saving.run(r.id, async () => {
    delete rowError[r.id];
    try {
      await $fetch(`/api/org/financial-reports/${r.id}`, { method: "DELETE", query: { orgId: selectedOrgId.value } });
      toast.success("Draft deleted");
      await refresh();
    } catch (e) {
      rowError[r.id] = errorOf(e);
    }
  });
}
</script>

<template>
  <div class="min-h-screen t-bg t-text">
    <PageContainer class="space-y-6">
      <AppPageHeader
        :back-to="buildOrgPath('/admin/payments')"
        back-label="Money"
        title="Reports"
        description="Budgets, statements, reserve studies and audits, filed by fiscal year. Owners read what you publish for them; drafts and board-only reports stay with the board."
      >
        <template #actions>
          <GuidePanel screen="reports" />
          <template v-if="canEdit">
            <AppButton size="sm" data-testid="new-report" @click="uploadOpen = true">
              <Icon name="lucide:upload" class="w-4 h-4 mr-1.5" /> Post a report
            </AppButton>
          </template>
        </template>
      </AppPageHeader>

      <div v-if="pending && !total" class="py-16 flex justify-center">
        <span class="spinner-ios" role="status" aria-label="Loading reports" />
      </div>
      <div v-else-if="error" class="ios-card">
        <AppEmptyState icon="lucide:file-chart-column" title="Reports aren't available" :description="errorOf(error)" size="sm">
          <template #actions><AppButton variant="outline" @click="refresh()">Try again</AppButton></template>
        </AppEmptyState>
      </div>

      <template v-else>
        <section v-if="checklist" class="ios-card p-4 sm:p-5 space-y-2" aria-labelledby="postings-title" data-testid="required-postings">
          <h2 id="postings-title" class="type-card t-text">Usually posted for owners</h2>
          <p class="text-sm t-text-muted">A checklist for FY {{ checklist.fiscalYear }}, from published reports. Your state may ask for more or less; nothing here is enforced.</p>
          <ul class="space-y-1.5">
            <li v-for="p in checklist.items" :key="p.key" class="flex items-start gap-2 text-sm" :data-posting="p.key" :data-done="p.done">
              <Icon :name="p.done ? 'lucide:circle-check' : 'lucide:circle'" class="w-4 h-4 mt-0.5 shrink-0" :class="p.done ? 'text-success' : 't-text-muted'" aria-hidden="true" />
              <span class="t-text">{{ p.label }}<span v-if="p.report" class="t-text-muted"> · {{ p.report }}</span></span>
              <span class="sr-only">{{ p.done ? "posted" : "not posted yet" }}</span>
            </li>
          </ul>
        </section>

        <MissingRecords v-if="data?.records" :records="data.records" @upload="uploadFor" />

        <!-- The bookkeeper's pack (docs/spec-payments-desk.md §20.4): hides itself for whoever may not download it. -->
        <BookkeeperPackCard v-if="selectedOrgId && data?.shape === 'books'" :org-id="selectedOrgId" />

        <div v-if="!total" class="ios-card">
          <AppEmptyState
            icon="lucide:file-chart-column"
            title="No reports yet"
            :description="canEdit ? 'Post your budget, year-end statements or reserve study as a PDF. You choose whether every member or only the board reads it.' : 'Nothing has been posted yet.'"
            size="sm"
          >
            <template v-if="canEdit" #actions>
              <AppButton data-testid="empty-new-report" @click="uploadOpen = true">Post a Report</AppButton>
            </template>
          </AppEmptyState>
        </div>

        <template v-else>
          <AppSegmentedControl v-model="year" :items="yearItems" label="Fiscal year" />
          <section v-for="g in groups" :key="g.fiscalYear" class="ios-card p-4 sm:p-6 space-y-3" :aria-labelledby="`fy-${g.fiscalYear}`">
            <h2 :id="`fy-${g.fiscalYear}`" class="type-card t-text">Fiscal year {{ g.fiscalYear }}</h2>
            <ul class="divide-y rounded-xl border" :data-year="g.fiscalYear">
              <template v-for="r in g.reports" :key="r.id">
                <ReportRow :report="r" books>
                  <template v-if="canEdit && r.status !== 'withdrawn'" #actions>
                    <DropdownMenu>
                      <DropdownMenuTrigger as-child>
                        <AppButton variant="ghost" size="icon-sm" :aria-label="`More actions for ${r.title}`" :data-more="r.id">
                          <Icon name="lucide:ellipsis" />
                        </AppButton>
                      </DropdownMenuTrigger>
                      <AppDropdownMenuContent align="end">
                        <DropdownMenuItem v-if="r.status === 'draft'" :disabled="saving.is(r.id)" @select="publish(r)">
                          <Icon name="lucide:send" class="w-4 h-4 mr-2" /> Publish
                        </DropdownMenuItem>
                        <DropdownMenuItem v-if="r.status === 'published'" class="text-destructive" :disabled="saving.is(r.id)" @select="withdraw(r)">
                          <Icon name="lucide:undo-2" class="w-4 h-4 mr-2" /> Withdraw
                        </DropdownMenuItem>
                        <DropdownMenuItem v-if="r.status === 'draft'" class="text-destructive" :disabled="saving.is(r.id)" @select="remove(r)">
                          <Icon name="lucide:trash-2" class="w-4 h-4 mr-2" /> Delete draft
                        </DropdownMenuItem>
                      </AppDropdownMenuContent>
                    </DropdownMenu>
                  </template>
                </ReportRow>
                <li v-if="rowError[r.id]" role="alert" class="px-4 pb-3 text-sm text-destructive">{{ rowError[r.id] }}</li>
              </template>
            </ul>
          </section>
        </template>
      </template>

      <!-- Phone: the reports read-only; setting them up is a desk tool (§2.8). -->
      <AppDeskOnly
        v-if="phone && canWrite && !error"
        label="Set up reports on a computer"
        hint="Open it on a computer to set up reports."
        data-testid="reports-desk-only"
      />

      <ReportUploadSheet v-if="selectedOrgId && canEdit" v-model:open="uploadOpen" :org-id="selectedOrgId" :prefill="prefill" @saved="refresh()" />
    </PageContainer>
  </div>
</template>
