<!--
  QuickBooksSettings — Setup › QuickBooks (docs/spec-quickbooks.md §6). One
  component for three doors: the admin's Setup page, a billing manager's
  /manage/quickbooks and the Money hub's /admin/quickbooks (board seats read). What each person may do comes from the status answer's
  `access` (§3), not from which door they used: connect, disconnect and fund
  mapping are the admin's; matching and Sync now are the admin's and a billing
  manager's; everyone else here reads.

  Before the QuickBooks schema is applied (or below the Track level) the routes
  say so, and the page says it calmly: nothing to click, no error wall. With no
  Intuit keys on the server, Connect answers 503 and the page says so in a line.
-->
<script setup lang="ts">
import { toast } from "vue-sonner";
import {
  LINK_STATUS, NOT_CONFIGURED_TEXT, OFF_TEXT, connectErrorText, errorOf, fdate, ftime, qboOff, reasonOf, runSummary,
  type QboStatus,
} from "./quickbooks";

const props = withDefaults(defineProps<{ backTo?: string; backLabel?: string }>(), { backTo: "/admin/settings", backLabel: "Settings" });

const { selectedOrgId, currentOrg } = await useSelectedOrg();
const { buildOrgPath } = useOrgNavigation();
const { confirm } = useConfirm();
const route = useRoute();
const router = useRouter();
const phone = usePhoneLayout();

interface Loaded { off: "schema" | "level" | null; status: QboStatus | null }
const { data, status: loadState, error, refresh } = await useAsyncData<Loaded>(
  () => `qbo-status-${selectedOrgId.value}`,
  async () => {
    if (!selectedOrgId.value) return { off: null, status: null };
    try {
      const realm = typeof route.query.realm === "string" ? route.query.realm : undefined;
      return { off: null, status: await $fetch<QboStatus>("/api/org/quickbooks", { query: { orgId: selectedOrgId.value, ...(realm ? { realm } : {}) } }) };
    } catch (e) {
      const off = qboOff(e);
      if (off) return { off, status: null };
      throw e;
    }
  },
  { server: false, watch: [selectedOrgId], default: () => ({ off: null, status: null }) },
);
// Only the first read: a reread after a match or a sync must not unmount the open tab.
const pending = useFirstLoad(
  computed(() => loadState.value === "idle" || loadState.value === "pending"),
  () => selectedOrgId.value,
);
const off = computed(() => data.value?.off ?? null);
const qbo = computed(() => data.value?.status ?? null);
const link = computed(() => qbo.value?.link ?? null);
const live = computed(() => !!link.value && link.value.status !== "frozen");
const access = computed(() => qbo.value?.access);
// Writing to QuickBooks, when this server does it (spec-quickbooks-push §8).
const push = computed(() => qbo.value?.push ?? null);
const community = computed(() => (currentOrg.value as any)?.organization?.name ?? "your community");
const confirming = computed(() => link.value?.status === "confirming");
const showPush = computed(() => !!push.value && live.value && !confirming.value);

const notLiveText = computed(() => {
  if (link.value) return `${link.value.companyName ?? "The company"} was disconnected. Everything copied from it is kept, read-only.`;
  // With writing on, who sends the bills is chosen after connecting: "copies" would be wrong where we bill.
  return push.value
    ? "Connect your QuickBooks Online company, so its books and HOA Connect show the same invoices and payments. You choose which customer is which unit."
    : "Connect your QuickBooks Online company and HOA Connect copies its invoices and payments. You choose which customer is which unit.";
});

// ── Notices from the return trip: ?connected=1 and ?error=<reason> ───────────
const notice = ref<{ kind: "ok" | "error"; text: string } | null>(null);
onMounted(() => {
  const { connected, error: reason, realm: _realm, ...rest } = route.query;
  // With writing on, the sign-in ends at "is this your company?", not at a connection.
  if (connected === "1" && push.value) return void router.replace({ query: rest });
  if (reason === "company_linked") {
    const other = push.value?.linkedTo;
    notice.value = { kind: "error", text: `This QuickBooks company is already linked to ${other ?? "another community"}.` };
  } else if (connected === "1") notice.value = { kind: "ok", text: "QuickBooks is connected. The first copy is starting; customers wait on you to match them." };
  else if (typeof reason === "string" && reason) notice.value = { kind: "error", text: connectErrorText(reason) };
  else return;
  void router.replace({ query: rest });
});

// ── Tabs ─────────────────────────────────────────────────────────────────────
const tab = ref("status");
const tabs = computed(() => {
  const items: Array<{ value: string; label: string; count?: number }> = [{ value: "status", label: "Status" }];
  if (link.value) {
    // A board seat reads the status, funds and log; the customer list is the matchers' (§3).
    if (access.value?.canMatchCustomers) items.push({ value: "customers", label: "Customers", count: qbo.value?.unmatched ?? 0 });
    items.push({ value: "funds", label: "Funds", count: qbo.value?.unmapped ?? 0 });
    items.push({ value: "runs", label: "Sync log" });
  }
  return items;
});
watch(tabs, (t) => {
  if (!t.some((x) => x.value === tab.value)) tab.value = "status";
});

// ── Connect ──────────────────────────────────────────────────────────────────
// "quickbooks", "demo" (the two Connects), "sync" or "disconnect".
const saving = useSaving();
const connectError = ref("");
const notConfigured = ref(false);

async function connect(provider: "quickbooks" | "demo") {
  if (!selectedOrgId.value) return;
  await saving.run(provider, async () => {
    connectError.value = "";
    notConfigured.value = false;
    try {
      const r = await $fetch<{ url?: string }>("/api/org/quickbooks/connect", { method: "POST", body: { orgId: selectedOrgId.value, provider } });
      if (provider === "quickbooks" && r.url) {
        // Intuit's authorize page; the callback brings the admin back here.
        window.location.assign(r.url);
        return;
      }
      toast.success("Sample company connected");
      await refresh();
    } catch (e) {
      if (qboOff(e) && reasonOf(e) === "quickbooks_not_available") await refresh();
      else if (reasonOf(e) === "not_configured") notConfigured.value = true;
      else connectError.value = errorOf(e);
    }
  });
}

// ── Sync now, disconnect ─────────────────────────────────────────────────────
const runsKey = ref(0);
async function syncNow() {
  if (!selectedOrgId.value) return;
  await saving.run("sync", async () => {
    try {
      const r = await $fetch<{ run: { outcome: string | null; counts: Record<string, unknown> | null; more: boolean; error: string | null } }>("/api/org/quickbooks/sync", {
        method: "POST",
        body: { orgId: selectedOrgId.value },
      });
      if (r.run.outcome === "failed") toast.error(r.run.error ?? "The sync didn't finish.");
      else toast.success(r.run.more ? "Synced part of QuickBooks. Sync again to continue." : `Synced. ${runSummary(r.run.counts)}.`);
      runsKey.value++;
      await refresh();
    } catch (e) {
      toast.error(reasonOf(e) === "sync_running" ? "A sync is already running. Try again in a minute." : errorOf(e));
    }
  });
}

async function disconnect() {
  const ok = await confirm({
    title: `Disconnect ${link.value?.companyName ?? "QuickBooks"}?`,
    body: "Everything copied from QuickBooks stays, read-only: invoices, payments and your matching. Nothing new comes in until you connect again, and you can't change those rows here.",
    confirmLabel: "Disconnect",
    destructive: true,
  });
  if (!ok || !selectedOrgId.value) return;
  await saving.run("disconnect", async () => {
    try {
      await $fetch("/api/org/quickbooks/disconnect", { method: "POST", body: { orgId: selectedOrgId.value } });
      toast.success("QuickBooks disconnected");
      await refresh();
    } catch (e) {
      toast.error(errorOf(e));
    }
  });
}
</script>

<template>
  <div class="min-h-screen t-bg t-text">
    <PageContainer class="space-y-6">
      <AppPageHeader
        :back-to="buildOrgPath(props.backTo)"
        :back-label="props.backLabel"
        title="QuickBooks"
        :description="push
          ? 'Each record has one owner: what HOA Connect makes is written to QuickBooks once, and what QuickBooks makes is copied here.'
          : 'QuickBooks keeps the invoices and payments; HOA Connect copies them so owners and the board see them here. Nothing is sent back to QuickBooks.'">
        <template #actions><GuidePanel screen="quickbooks" /></template>
      </AppPageHeader>

      <GuideHandoffButtons />

      <p v-if="notice" :role="notice.kind === 'error' ? 'alert' : 'status'" class="rounded-xl border p-3 text-sm" :class="notice.kind === 'error' ? 'text-destructive' : 't-text'" data-testid="qbo-notice">{{ notice.text }}</p>

      <div v-if="pending" class="py-16 flex justify-center"><span class="spinner-ios" role="status" aria-label="Loading QuickBooks" /></div>
      <div v-else-if="off" class="ios-card" data-testid="qbo-off">
        <AppEmptyState icon="lucide:book-open-check" :title="OFF_TEXT[off].title" :description="OFF_TEXT[off].body" size="sm" />
      </div>
      <div v-else-if="error" class="ios-card">
        <AppEmptyState icon="lucide:book-open-check" title="QuickBooks isn't available" :description="errorOf(error)" size="sm">
          <template #actions><AppButton variant="outline" @click="refresh()">Try Again</AppButton></template>
        </AppEmptyState>
      </div>

      <AppDeskOnly v-else-if="qbo && selectedOrgId && phone" label="Manage QuickBooks on a computer" hint="Open QuickBooks on a computer to connect, match customers or map funds." data-testid="qbo-phone">
        <AppGroupedList as="dl">
          <AppGroupedField label="Connection" :value="link ? `${link.companyName ?? 'QuickBooks'} · ${LINK_STATUS[link.status]?.label ?? link.status}` : 'Not connected'" />
          <AppGroupedField label="Last sync" :value="qbo.lastRun?.at ? ftime(qbo.lastRun.at) : 'Not yet'" />
          <AppGroupedField v-if="qbo.lastRun" label="Copied" :value="runSummary(qbo.lastRun.counts)" />
          <AppGroupedField v-if="link" label="Customers to match"><span class="tabular-nums">{{ qbo.unmatched }}</span></AppGroupedField>
          <AppGroupedField v-if="link" label="Unmapped lines"><span class="tabular-nums">{{ qbo.unmapped }}</span></AppGroupedField>
        </AppGroupedList>
        <p v-if="link?.lastError" role="alert" class="rounded-xl border p-3 text-sm text-destructive" data-testid="qbo-last-error">{{ link.lastError }}</p>
      </AppDeskOnly>

      <template v-else-if="qbo && selectedOrgId">
        <AppTabLine v-if="tabs.length > 1" v-model="tab" :items="tabs" label="QuickBooks sections" />

        <template v-if="tab === 'status'">
          <QuickBooksConfirm
            v-if="confirming"
            :org-id="selectedOrgId"
            :company="link?.companyName ?? 'QuickBooks'"
            :community="community"
            :can-connect="access?.canConnect === true"
            @changed="refresh()"
          />

          <!-- Not connected -->
          <section v-if="!live" class="ios-card p-4 sm:p-6 space-y-4" data-testid="qbo-connect-card">
            <AppEmptyState
              icon="lucide:book-open-check"
              :title="link ? 'QuickBooks is disconnected' : 'QuickBooks is not connected'"
              :description="notLiveText"
              size="sm"
            />
            <p v-if="push && access?.canConnect" class="text-sm t-text-muted text-center" data-testid="qbo-shared-file">
              This works when {{ community }} has its own QuickBooks company. If your bookkeeper keeps several associations in one company,
              <NuxtLink v-if="props.backTo !== '/manage'" :to="buildOrgPath('/admin/settings/ways-to-pay')" class="underline">use Another system for now</NuxtLink>
              <template v-else>ask an admin to choose Another system for now</template>.
            </p>
            <div v-if="access?.canConnect" class="flex flex-wrap items-center justify-center gap-2">
              <AppButton :saving="saving.is('quickbooks')" saving-label="Connecting…" :disabled="saving.active.value" data-testid="qbo-connect" @click="connect('quickbooks')">
                <Icon name="lucide:plug" class="w-4 h-4 mr-1.5" />
                Connect to QuickBooks
              </AppButton>
              <AppButton v-if="qbo.sampleOffered" variant="outline" :saving="saving.is('demo')" saving-label="Connecting…" :disabled="saving.active.value" data-testid="qbo-connect-sample" @click="connect('demo')">
                Use the sample company
              </AppButton>
            </div>
            <p v-else class="text-sm t-text-muted text-center">An admin connects QuickBooks.</p>
            <p v-if="!qbo.configured && access?.canConnect && !notConfigured" class="text-xs t-text-muted text-center">{{ NOT_CONFIGURED_TEXT }}</p>
            <p v-if="notConfigured" role="status" class="text-sm t-text-muted text-center" data-testid="qbo-not-configured">{{ NOT_CONFIGURED_TEXT }}</p>
            <p v-if="connectError" role="alert" class="text-sm text-destructive text-center" data-testid="qbo-connect-error">{{ connectError }}</p>
          </section>

          <!-- Connected -->
          <section v-if="link && !confirming" class="ios-card p-4 sm:p-6 space-y-4" data-testid="qbo-status" :aria-labelledby="'qbo-company'">
            <div class="flex items-start gap-3">
              <div class="min-w-0 flex-1 space-y-1">
                <h2 id="qbo-company" class="type-card t-text flex flex-wrap items-center gap-2">
                  <span class="truncate">{{ link.companyName ?? "QuickBooks" }}</span>
                  <span class="rounded-md px-2 py-0.5 text-xs font-medium" :class="LINK_STATUS[link.status]?.cls ?? 't-bg-subtle t-text-muted'">{{ LINK_STATUS[link.status]?.label ?? link.status }}</span>
                </h2>
                <p class="text-xs t-text-muted">
                  {{ push?.bills === "app" ? "HOA Connect bills" : "QuickBooks leads" }}<template v-if="link.environment === 'demo'"> · Sample company</template><template v-else-if="link.environment === 'sandbox'"> · Test company</template>
                  <template v-if="link.connectedAt"> · Connected {{ fdate(link.connectedAt) }}</template>
                </p>
              </div>
              <AppButton v-if="live && access?.canSync" size="sm" :saving="saving.is('sync')" saving-label="Syncing…" :disabled="saving.active.value" data-testid="qbo-sync" @click="syncNow">
                <Icon name="lucide:refresh-cw" class="w-4 h-4 mr-1.5" />
                Sync now
              </AppButton>
            </div>

            <dl class="grid gap-3 sm:grid-cols-3 text-sm">
              <div>
                <dt class="text-xs t-text-muted">Last sync</dt>
                <dd class="t-text">{{ qbo.lastRun?.at ? ftime(qbo.lastRun.at) : "Not yet" }}</dd>
                <dd v-if="qbo.lastRun" class="text-xs t-text-muted">{{ runSummary(qbo.lastRun.counts) }}</dd>
              </div>
              <div>
                <dt class="text-xs t-text-muted">Customers to match</dt>
                <dd class="t-text" data-testid="qbo-unmatched">{{ qbo.unmatched }}</dd>
              </div>
              <div>
                <dt class="text-xs t-text-muted">Unmapped lines (in Operating)</dt>
                <dd class="t-text">{{ qbo.unmapped }}</dd>
              </div>
            </dl>

            <p v-if="showPush" class="text-sm font-medium" data-testid="qbo-needs-you">
              {{ push!.needsYou ? `${push!.needsYou} ${push!.needsYou === 1 ? "thing needs" : "things need"} you` : "Nothing is waiting" }}
            </p>
            <p v-if="link.lastError" role="alert" class="rounded-xl border p-3 text-sm text-destructive" data-testid="qbo-last-error">{{ link.lastError }}</p>
            <p v-if="live && !access?.canSync" class="text-xs t-text-muted">You can read this; an admin or billing manager syncs.</p>
            <p v-if="link.status === 'frozen'" class="text-sm t-text-muted">The rows copied from this company are kept, read-only.</p>

            <div v-if="live && (access?.canDisconnect ?? access?.canConnect)" class="border-t pt-4">
              <AppButton variant="outline" size="sm" class="text-destructive" :saving="saving.is('disconnect')" saving-label="Disconnecting…" :disabled="saving.active.value" data-testid="qbo-disconnect" @click="disconnect">
                <Icon name="lucide:unplug" class="w-4 h-4 mr-1.5" /> Disconnect
              </AppButton>
            </div>
          </section>

          <template v-if="showPush">
            <QuickBooksWaiting :org-id="selectedOrgId" :company="link?.companyName ?? 'QuickBooks'" :can-settle="access?.canSettle === true" @changed="refresh()" />
            <QuickBooksChoices :org-id="selectedOrgId" :bills="push!.bills" :records="push!.records" :can-choose="access?.canChoose === true" @changed="refresh()" />
            <QuickBooksAccountMapping v-if="access?.canMapAccounts" :org-id="selectedOrgId" @changed="refresh()" />
            <QuickBooksWriting v-if="access?.canChoose" :org-id="selectedOrgId" :state="push!.state" :from="push!.from" @changed="refresh()" />
          </template>
        </template>

        <QuickBooksCustomerMatching v-else-if="tab === 'customers'" :org-id="selectedOrgId" :can-match="access?.canMatchCustomers === true" :can-add="showPush" @changed="refresh()" />
        <QuickBooksFundMapping v-else-if="tab === 'funds'" :org-id="selectedOrgId" @changed="refresh()" />
        <QuickBooksSyncRuns v-else-if="tab === 'runs'" :org-id="selectedOrgId" :refresh-key="runsKey" />
      </template>
    </PageContainer>
  </div>
</template>
