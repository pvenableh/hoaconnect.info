<script setup lang="ts">
/**
 * One vendor (docs/spec-vendor-history.md): how to reach them and who works
 * there, what they proposed and what the board decided, the contracts, and
 * every payment with its invoice. Opens for a vendor never hired too: who was
 * called and what they quoted is the next board's head start.
 */
import { toast } from "vue-sonner";
import { money } from "~/components/Finances/money";
import { failureReason } from "#core/shared/failure-reason";
import { formatDay } from "#core/shared/ledger/entries";
import { usePaperWizardAccess } from "~/components/projects/paper-wizard-access";
import { webLink } from "#core/shared/projects/figures";
import type { VendorProfile } from "#core/server/utils/vendor-history";
import { OUTCOME_TONES, RECORD_KIND_LABELS, RECORD_OUTCOME_LABELS, REFERENCE, STANDING_LABELS, hasOutcome, priceOf, totalsOf, type VendorContact, type VendorPayment, type VendorRecord } from "#core/shared/vendors/history";
import { contractLine, contractState, type HandledAs } from "#core/shared/vendors/contract-alerts";

// Board seats read it too (docs/spec-contract-alerts.md); only admins change anything, which the server checks.
definePageMeta({ middleware: ["admin-or-board", "subscription"], layout: "auth" });

const route = useRoute();
const { selectedOrgId } = await useSelectedOrg();
const { buildOrgPath } = useOrgNavigation();
const { update: updateVendor } = useDirectusItems("hoa_vendors");
const vendorId = computed(() => String(route.params.id));
const api = computed(() => `/api/org/vendors/${encodeURIComponent(vendorId.value)}`);

const { data, status, error, refresh } = await useAsyncData(
  () => `vendor-profile-${selectedOrgId.value}-${vendorId.value}`,
  () => (selectedOrgId.value ? $fetch<VendorProfile>(api.value, { query: { orgId: selectedOrgId.value } }) : Promise.resolve(null)),
  { server: false, watch: [selectedOrgId, vendorId] },
);
const pending = computed(() => status.value === "idle" || status.value === "pending");

const does = computed(() => {
  const v = data.value?.vendor;
  if (!v) return undefined;
  const kind = v.category === "other" ? v.categoryOther : v.category?.replace(/_/g, " ");
  return v.services || (kind ? kind[0]!.toUpperCase() + kind.slice(1) : undefined);
});
const facts = computed(() => {
  const d = data.value;
  if (!d) return [];
  const last = d.payments[0];
  return [
    ...(d.totals.paid ? [{ value: money(d.totals.paid), noun: "paid" }] : []),
    ...(d.totals.received ? [{ value: money(d.totals.received), noun: "received from them" }] : []),
    ...(last ? [{ value: formatDay(last.date), noun: "last payment" }] : []),
  ];
});
const more = computed(() => {
  const d = data.value;
  if (!d) return [];
  if (!d.isAdmin) return [];
  return [
    { label: "Edit Details", icon: "lucide:pencil", to: `${buildOrgPath("/admin/vendors")}?edit=${vendorId.value}`, testid: "vendor-edit" },
    ...(d.canEdit ? [{ label: "Add Person", icon: "lucide:user-plus", onSelect: () => openContact(null) }] : []),
    ...(d.vendor.status === REFERENCE ? [{ label: "Mark as Hired", icon: "lucide:check", onSelect: hire, testid: "vendor-hire" }] : []),
  ];
});
async function hire() {
  try {
    await updateVendor(vendorId.value, { status: "active" } as any);
    toast.success("Marked as hired");
    await refresh();
  } catch (e) {
    toast.error(failureReason(e, "Couldn't change this vendor. Try again."));
  }
}

/** The main contact kept on the vendor itself, unless the people list has them. */
const mainContact = computed(() => {
  const d = data.value;
  const name = d?.vendor.company ? d.vendor.name : null;
  return name && !d!.people.some((p) => p.name.toLowerCase() === name.toLowerCase()) ? name : null;
});
const site = computed(() => webLink(data.value?.vendor.website));

const contactOpen = ref(false);
const contact = ref<VendorContact | null>(null);
function openContact(c: VendorContact | null) {
  contact.value = c;
  contactOpen.value = true;
}
/** A contract or proposal from this vendor becomes a project (docs/plan-contract-to-project.md). Board seats have it too. */
const paperAccess = usePaperWizardAccess();
const paperOpen = ref(false);
const paperVendor = computed(() => (data.value ? { id: data.value.vendor.id, label: data.value.vendor.label } : null));
const adds = computed(() => [
  ...(data.value?.canEdit ? [{ label: "Add Document", icon: "lucide:plus", onSelect: () => openRecord(null), testid: "record-add" }] : []),
  ...(data.value && paperAccess.may.value ? [{ label: "Start a Project", icon: "lucide:file-plus", description: "From a contract or proposal", onSelect: () => (paperOpen.value = true), testid: "paper-add" }] : []),
]);
const recordOpen = ref(false);
const record = ref<VendorRecord | null>(null);
function openRecord(r: VendorRecord | null) {
  record.value = r;
  recordOpen.value = true;
}
/** Where each contract that went ahead stands today, and what was decided about it. */
const today = new Date().toLocaleDateString("en-CA");
interface ContractStanding { id: string; line: string; note: string; handled: HandledAs | null; decide: boolean; due: boolean }
const standings = computed(() => {
  const out: Record<string, ContractStanding[]> = {};
  for (const r of data.value?.contractAlerts ? data.value.records : []) {
    const s = r.kind === "contract" && r.outcome === "accepted" ? contractState(r, today) : null;
    if (s) out[r.id] = [{ id: r.id, line: contractLine(s, r.renewal), note: s.handled ? DECIDED[s.handled] : "", handled: s.handled, decide: s.decide, due: !!s.stage }];
  }
  return out;
});
const DECIDED: Record<HandledAs, string> = { kept: "You are keeping it for the next term.", notice: "", done: "Marked as handled." };
const marking = useSaving();
async function mark(r: VendorRecord, as: HandledAs | null) {
  await marking.run(`${r.id}:${as}`, async () => {
    try {
      await $fetch(`${api.value}/records/${encodeURIComponent(r.id)}/handled`, { method: "POST", body: { orgId: selectedOrgId.value, as } });
      toast.success(as ? "Saved. Alerts stop for this term" : "Taken back. Alerts are on again");
      await refresh();
    } catch (e) {
      toast.error(failureReason(e, "Couldn't save. Try again."));
    }
  });
}
const paymentsOpen = ref(false);
function openPayments(r: VendorRecord) {
  record.value = r;
  paymentsOpen.value = true;
}

const SECTIONS = [
  { key: "agreements", title: "Proposals and Contracts", empty: "No proposals or contracts yet." },
  { key: "papers", title: "Other Documents", empty: "" },
] as const;
/** The admin project page turns away a board member who isn't an admin; theirs is the community's. */
const projectPath = (id: string) => buildOrgPath(`${data.value?.isAdmin ? "/admin" : ""}/projects/${id}`);
const recordsIn = (key: string) => (data.value?.records ?? []).filter((r) => hasOutcome(r.kind) === (key === "agreements"));
const term = (r: VendorRecord) =>
  r.startsOn && r.endsOn ? `${formatDay(r.startsOn)} to ${formatDay(r.endsOn)}` : r.endsOn ? `Ends ${formatDay(r.endsOn)}` : r.startsOn ? `From ${formatDay(r.startsOn)}` : null;
const meta = (r: VendorRecord) => [RECORD_KIND_LABELS[r.kind], r.datedOn ? formatDay(r.datedOn) : null, priceOf(r), term(r)].filter(Boolean).join(" · ");
const paidUnder = (r: VendorRecord) => {
  const mine = (data.value?.payments ?? []).filter((p) => r.payments.includes(p.id));
  const t = totalsOf(mine);
  return `${mine.length} ${mine.length === 1 ? "payment" : "payments"}${t.paid ? `, ${money(t.paid)} paid` : ""}${t.received ? `, ${money(t.received)} received` : ""}`;
};
const recordFile = (r: VendorRecord) => `${api.value}/records/${encodeURIComponent(r.id)}/file?orgId=${encodeURIComponent(selectedOrgId.value ?? "")}`;
const paymentFile = (id: string) => `/api/org/past-books/files/${encodeURIComponent(id)}/file?orgId=${encodeURIComponent(selectedOrgId.value ?? "")}`;
const under = (p: VendorPayment) => (data.value?.records ?? []).filter((r) => r.payments.includes(p.id)).map((r) => r.title).join(", ");

const years = computed(() => {
  const by = new Map<string, VendorPayment[]>();
  for (const p of data.value?.payments ?? []) by.set(p.date.slice(0, 4), [...(by.get(p.date.slice(0, 4)) ?? []), p]);
  return [...by].map(([year, payments]) => ({ year, payments, totals: totalsOf(payments) }));
});
</script>

<template>
  <div class="min-h-screen t-bg t-text">
    <PageContainer class="space-y-8">
      <AppPageHeader
        :title="data?.vendor.label ?? 'Vendor'"
        :description="does"
        :back-to="buildOrgPath(data?.isAdmin === false ? '/vendors' : '/admin/vendors')"
        :back-label="data?.isAdmin === false ? 'Vendors' : 'Vendors & management'"
        :facts="facts"
        :primary="adds.length ? adds : undefined"
        :more="more"
      />

      <div v-if="pending && !data" class="py-16 flex justify-center">
        <span class="spinner-ios" role="status" aria-label="Loading this vendor" />
      </div>
      <div v-else-if="!data" class="ios-card">
        <AppEmptyState icon="lucide:store" title="This vendor can't be shown" :description="failureReason(error, 'Check your connection and try again.')" size="sm">
          <template #actions><AppButton variant="outline" @click="refresh()">Try again</AppButton></template>
        </AppEmptyState>
      </div>

      <template v-else>
        <section class="ios-card p-4 space-y-3" aria-label="Details" data-testid="vendor-details">
          <AppStatusDot :tone="data.standing === 'hired' ? 'good' : 'neutral'" :label="data.vendor.status === 'archived' ? 'Archived' : STANDING_LABELS[data.standing]" data-testid="vendor-standing" />
          <dl class="grid gap-x-6 gap-y-3 text-sm sm:grid-cols-2">
            <div v-if="data.vendor.phone"><dt class="type-meta">Phone</dt><dd><a :href="`tel:${data.vendor.phone}`" class="underline">{{ data.vendor.phone }}</a></dd></div>
            <div v-if="data.vendor.email"><dt class="type-meta">Email</dt><dd class="break-words"><a :href="`mailto:${data.vendor.email}`" class="underline">{{ data.vendor.email }}</a></dd></div>
            <div v-if="site"><dt class="type-meta">Website</dt><dd class="break-words"><a :href="site" target="_blank" rel="noopener" class="underline">{{ data.vendor.website }}</a></dd></div>
            <div v-if="data.vendor.address"><dt class="type-meta">Address</dt><dd>{{ data.vendor.address }}</dd></div>
            <div v-if="data.vendor.referredBy"><dt class="type-meta">Suggested by</dt><dd>{{ data.vendor.referredBy }}</dd></div>
            <div v-if="data.vendor.contractEnd"><dt class="type-meta">Contract or cover ends</dt><dd>{{ formatDay(data.vendor.contractEnd) }}</dd></div>
          </dl>
          <p v-if="data.vendor.notes" class="text-sm whitespace-pre-line" data-testid="vendor-notes">{{ data.vendor.notes }}</p>
        </section>

        <section class="space-y-2" aria-label="People" data-testid="vendor-people">
          <h2 class="type-card px-4">People</h2>
          <AppGroupedList>
            <div v-if="mainContact" class="px-4 py-3">
              <p class="type-body">{{ mainContact }}</p>
              <p class="type-meta">Main contact</p>
            </div>
            <div v-for="p in data.people" :key="p.id" class="flex flex-wrap items-center gap-x-4 gap-y-1 px-4 py-3" data-testid="vendor-person">
              <div class="min-w-0 flex-1 basis-48">
                <p class="type-body">{{ p.name }}</p>
                <p v-if="p.role || p.note" class="type-meta">{{ [p.role, p.note].filter(Boolean).join(" · ") }}</p>
              </div>
              <a v-if="p.phone" :href="`tel:${p.phone}`" class="text-sm underline">{{ p.phone }}</a>
              <a v-if="p.email" :href="`mailto:${p.email}`" class="text-sm underline break-all">{{ p.email }}</a>
              <AppButton v-if="data.canEdit" variant="ghost" size="icon-sm" :aria-label="`Change ${p.name}`" @click="openContact(p)"><Icon name="lucide:pencil" class="h-4 w-4" /></AppButton>
            </div>
            <AppGroupedRow v-if="data.canEdit" button accent icon="lucide:plus" title="Add Person" data-testid="contact-add" @click="openContact(null)" />
            <AppEmptyState v-else-if="!mainContact && !data.people.length" icon="lucide:contact" title="No one listed yet" description="An admin can add the people to call or email." size="sm" />
          </AppGroupedList>
        </section>

        <template v-for="s in SECTIONS" :key="s.key">
          <section v-if="s.empty || recordsIn(s.key).length" class="space-y-2" :aria-label="s.title" :data-testid="`vendor-${s.key}`">
            <h2 class="type-card px-4">{{ s.title }}</h2>
            <AppGroupedList as="ul">
              <li v-for="r in recordsIn(s.key)" :key="r.id" class="px-4 py-3 space-y-1.5" data-testid="vendor-record">
                <div class="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1">
                  <h3 class="type-body break-words">{{ r.title }}</h3>
                  <AppStatusDot v-if="hasOutcome(r.kind)" :tone="OUTCOME_TONES[r.outcome]" :label="RECORD_OUTCOME_LABELS[r.outcome]" />
                </div>
                <p class="type-meta">{{ meta(r) }}</p>
                <div v-for="c in standings[r.id] ?? []" :key="c.id" class="space-y-1.5" data-testid="contract-standing">
                  <p class="text-sm" :class="c.due ? 'font-medium' : ''">{{ c.line }}</p>
                  <p v-if="c.note" class="type-meta">{{ c.note }}</p>
                  <div v-if="data.canEdit && (c.decide || c.handled)" class="flex flex-wrap gap-2">
                    <AppButton v-if="c.handled" variant="ghost" size="sm" :saving="marking.is(`${r.id}:null`)" data-testid="contract-undo" @click="mark(r, null)">Undo</AppButton>
                    <template v-else-if="r.renewal === 'renews'">
                      <AppButton variant="outline" size="sm" :saving="marking.is(`${r.id}:kept`)" data-testid="contract-keep" @click="mark(r, 'kept')">Keep It</AppButton>
                      <AppButton variant="outline" size="sm" :saving="marking.is(`${r.id}:notice`)" data-testid="contract-notice" @click="mark(r, 'notice')">Notice Given</AppButton>
                    </template>
                    <AppButton v-else variant="outline" size="sm" :saving="marking.is(`${r.id}:done`)" data-testid="contract-done" @click="mark(r, 'done')">Handled</AppButton>
                  </div>
                </div>
                <p v-if="r.summary" class="text-sm whitespace-pre-line">{{ r.summary }}</p>
                <p v-if="r.project" class="text-sm">For <NuxtLink :to="projectPath(r.project.id)" class="underline">{{ r.project.title }}</NuxtLink></p>
                <p v-if="r.payments.length" class="type-meta tabular-nums" data-testid="record-paid">{{ paidUnder(r) }}</p>
                <div class="flex flex-wrap items-center gap-x-4 gap-y-1 text-sm">
                  <a v-if="r.file" :href="recordFile(r)" target="_blank" rel="noopener" class="inline-flex min-h-11 items-center underline sm:min-h-0" data-testid="record-open">Open document</a>
                  <AppButton v-if="data.canEdit && data.payments.length" variant="ghost" size="sm" data-testid="record-payments" @click="openPayments(r)">{{ r.payments.length ? "Change Payments" : "Connect Payments" }}</AppButton>
                  <AppButton v-if="data.canEdit" variant="ghost" size="sm" data-testid="record-edit" @click="openRecord(r)">Edit</AppButton>
                </div>
              </li>
              <li v-if="!recordsIn(s.key).length" class="px-4 py-3 text-sm t-text-muted">{{ s.empty }}</li>
            </AppGroupedList>
          </section>
        </template>

        <section v-if="data.projects.length" class="space-y-2" aria-label="Projects">
          <h2 class="type-card px-4">Projects</h2>
          <AppGroupedList>
            <AppGroupedRow v-for="p in data.projects" :key="p.id" :title="p.title" :meta="p.role ?? undefined" :to="projectPath(p.id)" />
          </AppGroupedList>
        </section>

        <section v-for="y in years" :key="y.year" class="space-y-2" :aria-label="`Payments in ${y.year}`" data-testid="vendor-payments">
          <div class="flex items-baseline justify-between gap-3 px-4">
            <h2 class="type-card">Payments in {{ y.year }}</h2>
            <p class="type-meta tabular-nums">{{ [y.totals.paid ? `Paid ${money(y.totals.paid)}` : "", y.totals.received ? `Received ${money(y.totals.received)}` : ""].filter(Boolean).join(" · ") }}</p>
          </div>
          <AppGroupedList as="ul">
            <li v-for="p in y.payments" :key="p.id" class="flex items-baseline justify-between gap-3 px-4 py-3" data-testid="vendor-payment">
              <span class="min-w-0">
                <span class="type-body block">{{ formatDay(p.date) }}<template v-if="p.amount < 0"> · received from them</template></span>
                <span class="type-meta block break-words">{{ under(p) || p.name }}</span>
                <span v-if="p.files.length" class="flex flex-wrap gap-x-4 text-sm">
                  <a v-for="f in p.files" :key="f.id" :href="paymentFile(f.id)" target="_blank" rel="noopener" class="inline-flex min-h-11 items-center underline sm:min-h-0">{{ f.label }}</a>
                </span>
              </span>
              <span class="type-body tabular-nums shrink-0">{{ money(Math.abs(p.amount)) }}</span>
            </li>
          </AppGroupedList>
        </section>
      </template>
    </PageContainer>

    <!-- Outside the admins' sheets: a board seat may start a project here too. -->
    <ProjectsPaperWizard v-if="data && selectedOrgId && paperAccess.may.value" v-model:open="paperOpen" :org-id="selectedOrgId" :access="paperAccess" :vendor="paperVendor" @made="refresh()" />
    <template v-if="data?.canEdit && selectedOrgId">
      <VendorsContactSheet v-model:open="contactOpen" :org-id="selectedOrgId" :vendor-id="vendorId" :contact="contact" @done="refresh()" />
      <VendorsRecordSheet v-model:open="recordOpen" :org-id="selectedOrgId" :vendor-id="vendorId" :record="record" :projects="data.projectChoices" :people="data.tellChoices" :alerts="data.contractAlerts" @done="refresh()" />
      <VendorsRecordPaymentsSheet v-model:open="paymentsOpen" :org-id="selectedOrgId" :vendor-id="vendorId" :record="record" :payments="data.payments" :records="data.records" @done="refresh()" />
    </template>
  </div>
</template>
