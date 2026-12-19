<!--
  MemberPanel — one member's record (/admin/members/:id; docs/plan-ux-rollout.md
  W8.3, 2.9 "Records"). On a phone the roster's row opens it as a page. It
  leads with how to reach them (Call · Text · Email), then their details, their
  units, what they owe (money:read), their open requests and their board terms.
  Each group edits in a sheet: contact details, status, a board term (the
  roster's BoardTermSheets). Units, role and an owner's representative stay in
  the roster's full editor ("Edit all details"), which this links to.

  One route read (GET /api/org/members/:id/record: one batched request with the
  access check, one for requests), made when the record opens.
-->
<script setup lang="ts">
import { toast } from "vue-sonner";
import type { FlipFromPayload } from "#core/app/composables/useFlipFromRow";
import type { MemberRecord } from "#core/shared/members/record";
import { endReasonLabel, officeLabel } from "#core/shared/responsibilities/config";
import { MEMBER_STATUSES, memberStatusTone } from "#core/shared/members/roster-filters";
import type { HeaderMoreItem, RecordVerb } from "~/components/App/header-types";
import type { BoardTermAction, BoardTermForSheet } from "~/components/Members/BoardTermSheets.vue";
import { failureReason } from "#core/shared/failure-reason";

const props = defineProps<{
  id: string;
  mode?: string;
  flipFrom?: FlipFromPayload | null;
  page?: string | null;
}>();
defineEmits<{ (e: "close"): void }>();

const { selectedOrgId } = await useSelectedOrg();
const { buildOrgPath } = useOrgNavigation();
const { can } = useCapabilities();
const { confirm } = useConfirm();
const { update: updateMember } = useDirectusItems("hoa_members");

const { data: record, refresh, status } = await useAsyncData(
  () => `member-record-${props.id}`,
  () =>
    selectedOrgId.value
      ? $fetch<MemberRecord>(`/api/org/members/${props.id}/record`, { query: { orgId: selectedOrgId.value } })
      : Promise.resolve(null),
  { watch: [selectedOrgId], server: false },
);
const loading = computed(() => !record.value && (status.value === "idle" || status.value === "pending"));

const money = (n: number) => n.toLocaleString("en-US", { style: "currency", currency: "USD" });
const day = (iso: string | null | undefined) => {
  if (!iso) return "";
  const [y, m, d] = String(iso).slice(0, 10).split("-").map(Number);
  return new Date(y!, m! - 1, d).toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric" });
};
const statusWord = (s: string | null) => (s ? s.charAt(0).toUpperCase() + s.slice(1) : "—");
const DOT = { good: "ok", warn: "warn", neutral: "neutral" } as const;

// ── Contact details: a sheet ────────────────────────────────────────────────
const crediting = ref(false);
const contactOpen = ref(false);
const contact = reactive({ email: "", phone: "", company: "" });
const contactSaving = useSaving();

// Someone else editing this member, and the save-time check (plan §3.1, §3.2):
// while the contact or status sheet is open.
const statusOpen = ref(false);
const { others: editors } = useEditingPresence("hoa_members", () => props.id, () => contactOpen.value || statusOpen.value, () => selectedOrgId.value);
const guard = useSaveGuard({
  reload: () => refresh(),
  mine: () => (contactOpen.value ? `${contact.email}\n${contact.phone}\n${contact.company}` : nextStatus.value),
});
watch(() => record.value?.date_updated, (d) => (guard.stamp.value = d ?? null), { immediate: true });
function editContact() {
  const r = record.value;
  if (!r) return;
  contact.email = r.email ?? "";
  contact.phone = r.phone ?? "";
  contact.company = r.company ?? "";
  contactOpen.value = true;
}
async function saveContact() {
  await contactSaving.run(async () => {
    try {
      const done = await guard.save((expect) =>
        updateMember(props.id, { email: contact.email.trim(), phone: contact.phone.trim(), company: contact.company.trim() || null }, { fields: ["id", "date_updated"] }, expect)
      );
      // "Review theirs" read the record again; nothing was saved.
      if (!done) return;
      toast.success("Contact details saved");
      contactOpen.value = false;
      await refresh();
    } catch (e: any) {
      toast.error(failureReason(e, "Couldn't save the details"));
    }
  });
}

// ── Status: a sheet (standing in the community, not app usage) ─────────────
const nextStatus = ref<string>("active");
const statusSaving = useSaving();
function editStatus() {
  nextStatus.value = record.value?.status ?? "active";
  statusOpen.value = true;
}
async function saveStatus() {
  const r = record.value;
  if (!r || nextStatus.value === r.status) return void (statusOpen.value = false);
  if (nextStatus.value === "archived" && !(await confirm({ title: `Archive ${r.name}?`, body: "They stay on record as a former resident and can be restored.", confirmLabel: "Archive", destructive: true }))) return;
  await statusSaving.run(async () => {
    try {
      const done = await guard.save((expect) => updateMember(props.id, { status: nextStatus.value }, { fields: ["id", "date_updated"] }, expect));
      if (!done) return;
      // Archiving changes who counts as a member: the org's member_count follows.
      await $fetch("/api/hoa/recompute-member-count", { method: "POST", body: { organizationId: selectedOrgId.value } }).catch(() => {});
      toast.success("Status saved");
      statusOpen.value = false;
      await refresh();
    } catch (e: any) {
      toast.error(failureReason(e, "Couldn't change the status"));
    }
  });
}

// ── Requests: the latest three, Show all ───────────────────────────────────
const allRequests = ref(false);
const requests = computed(() => (allRequests.value ? record.value?.requests : record.value?.requests.slice(0, 3)) ?? []);

// ── Board terms: the roster's sheets ───────────────────────────────────────
const termAction = ref<BoardTermAction | null>(null);
const termFor = ref<BoardTermForSheet | null>(null);
const isOpenTerm = (t: any) => !t.end_reason && (!t.term_end || String(t.term_end).slice(0, 10) >= new Date().toLocaleDateString("en-CA"));
const termActions = (t: any): HeaderMoreItem[] => [
  ...(isOpenTerm(t)
    ? [
        { label: "End term", icon: "lucide:calendar-x", onSelect: () => startTerm("end", t) },
        { label: "Change office", icon: "lucide:repeat", onSelect: () => startTerm("change-office", t) },
      ]
    : []),
  { label: "Correct", icon: "lucide:pencil", onSelect: () => startTerm("correct", t) },
];
function startTerm(action: BoardTermAction, t: any) {
  termFor.value = t;
  termAction.value = action;
}
const termLine = (t: any) =>
  [t.term_start ? `${day(t.term_start)} – ${t.term_end ? day(t.term_end) : "Present"}` : t.term_end ? `Until ${day(t.term_end)}` : "", t.end_reason ? endReasonLabel(t.end_reason) : "", t.status !== "published" ? t.status : ""]
    .filter(Boolean)
    .join(" · ");

// ── The verb and ⋯ ─────────────────────────────────────────────────────────
const { startDirectMessage } = useDirectMessages();
const { isEnabled: moduleEnabled } = useModules();
const fullEditor = () => navigateTo(`${buildOrgPath("/admin/members")}?member=${encodeURIComponent(props.id)}`);
const verb = computed<RecordVerb | null>(() => (record.value ? { label: "Edit", icon: "lucide:pencil", testid: "member-record-edit", onSelect: editContact } : null));
const more = computed<HeaderMoreItem[]>(() => {
  const r = record.value;
  if (!r) return [];
  return [
    ...(r.userId && moduleEnabled("channels") ? [{ label: "Message", icon: "lucide:message-circle", onSelect: () => startDirectMessage(r.userId!) }] : []),
    { label: "Change status", icon: "lucide:circle-dot", onSelect: editStatus },
    { label: "Edit all details", icon: "lucide:user-cog", testid: "member-record-full-edit", onSelect: fullEditor },
  ];
});
</script>

<template>
  <AppSlideOverShell :title="record?.name || 'Member'" :subtitle="record?.residency ?? null" :page="page" :verb="verb" :more="more" @close="$emit('close')">
    <div v-if="loading" class="py-12 flex justify-center"><span class="spinner-ios" /></div>
    <AppEmptyState v-else-if="!record" icon="lucide:user-x" title="Member not found" description="They may have been deleted, or belong to another community." />
    <div v-else class="member-record" data-testid="member-record">
      <AppContactActions :name="record.name" :phone="record.phone" :email="record.email" />

      <section class="member-record__group" aria-labelledby="member-details">
        <h2 id="member-details" class="type-section">Details</h2>
        <AppGroupedList as="ul">
          <li>
            <AppGroupedRow
              button
              title="Status"
              :trailing="statusWord(record.status)"
              :status="DOT[memberStatusTone(record.status) as keyof typeof DOT]"
              :status-label="record.status ?? ''"
              data-testid="member-record-status"
              @click="editStatus"
            />
          </li>
          <li>
            <AppGroupedRow
              button
              title="Contact"
              :meta="[record.email, record.phone, record.company].filter(Boolean).join(' · ') || 'Add an email or phone'"
              data-testid="member-record-contact"
              @click="editContact"
            />
          </li>
          <li v-if="record.residency"><AppGroupedRow title="Residency" :trailing="record.residency" /></li>
        </AppGroupedList>
      </section>

      <section class="member-record__group" aria-labelledby="member-units">
        <h2 id="member-units" class="type-section">Units</h2>
        <AppGroupedList as="ul" :empty="!record.units.length" empty-icon="lucide:building" empty-title="No unit linked" empty-description="Link one in Edit all details.">
          <li v-for="u in record.units" :key="u.id">
            <AppGroupedRow :title="`Unit ${u.number}`" :meta="u.primary ? 'Primary' : undefined" :to="buildOrgPath(`/admin/units/${u.unitId}`)" />
          </li>
        </AppGroupedList>
      </section>

      <!-- What they owe: money:read only (admins and every board seat). -->
      <section v-if="can('money:read')" class="member-record__group" aria-labelledby="member-balance" data-testid="member-record-balance">
        <h2 id="member-balance" class="type-section">Balance</h2>
        <AppGroupedList as="ul">
          <li>
            <AppGroupedRow
              title="Owed on open charges"
              :trailing="record.balance > 0 ? money(record.balance) : 'Nothing owed'"
              :to="buildOrgPath('/admin/payments')"
            />
          </li>
          <!-- A credit goes to the board first (4.4a): admins and board seats ask. -->
          <li v-if="can('money:enter')">
            <AppGroupedRow button title="Issue a Credit" meta="The board approves it first" data-testid="member-credit" @click="crediting = true" />
          </li>
        </AppGroupedList>
        <PaymentCreditSheet v-if="can('money:enter')" v-model:open="crediting" :org-id="selectedOrgId ?? null" :member-id="id" :name="record.name" />
      </section>

      <section class="member-record__group" aria-labelledby="member-requests">
        <h2 id="member-requests" class="type-section">Open requests</h2>
        <AppGroupedList as="ul" :empty="!record.requests.length" empty-icon="lucide:inbox" empty-title="No open requests">
          <li v-for="r in requests" :key="r.id">
            <AppGroupedRow :title="r.title" :meta="[r.type, day(r.date_created)].filter(Boolean).join(' · ')" :to="buildOrgPath(`/admin/requests/${r.id}`)" />
          </li>
        </AppGroupedList>
        <AppButton v-if="record.requests.length > 3" variant="link" size="sm" class="px-0" @click="allRequests = !allRequests">
          {{ allRequests ? "Show fewer" : `Show all ${record.requests.length}` }}
        </AppButton>
      </section>

      <!-- Who may use the assistant: admin or account owner only (the route refuses anyone else). -->
      <MembersAiAccess v-if="selectedOrgId" :key="id" :org-id="selectedOrgId" :member="id" />

      <section v-if="record.terms.length" class="member-record__group" aria-labelledby="member-board">
        <h2 id="member-board" class="type-section">Board</h2>
        <AppGroupedList as="ul">
          <li v-for="t in record.terms" :key="t.id" class="flex items-center pr-2" data-testid="member-record-term">
            <div class="min-w-0 flex-1">
              <AppGroupedRow :title="officeLabel(t.title)" :meta="termLine(t)" :status="t.current ? 'ok' : 'neutral'" :status-label="t.current ? 'In office' : 'Not in office'" />
            </div>
            <DropdownMenu>
              <DropdownMenuTrigger as-child>
                <AppButton variant="ghost" size="icon-sm" :aria-label="`Change the ${officeLabel(t.title)} term`">
                  <Icon name="lucide:ellipsis" />
                </AppButton>
              </DropdownMenuTrigger>
              <AppDropdownMenuContent align="end">
                <DropdownMenuItem v-for="a in termActions(t)" :key="a.label" @select="a.onSelect?.()">
                  <Icon :name="a.icon!" class="w-4 h-4 mr-2" /> {{ a.label }}
                </DropdownMenuItem>
              </AppDropdownMenuContent>
            </DropdownMenu>
          </li>
        </AppGroupedList>
      </section>
    </div>

    <AppBottomSheet v-model:open="contactOpen" title="Contact details" size="md">
      <form id="member-contact-form" :ref="contactSaving.root" class="grid gap-4 py-2" novalidate @submit.prevent="saveContact">
        <div class="grid gap-2">
          <Label for="member-record-email">Email</Label>
          <AppInput id="member-record-email" v-model="contact.email" type="email" autocomplete="off" />
        </div>
        <div class="grid gap-2">
          <Label for="member-record-phone">Phone</Label>
          <AppInput id="member-record-phone" v-model="contact.phone" type="tel" autocomplete="off" />
        </div>
        <div class="grid gap-2">
          <Label for="member-record-company">Company</Label>
          <AppInput id="member-record-company" v-model="contact.company" placeholder="Optional - for property managers" />
        </div>
      </form>
      <template #footer>
        <AppEditingPresence :others="editors" class="mr-auto" />
        <AppButton variant="outline" type="button" @click="contactOpen = false">Cancel</AppButton>
        <AppButton type="submit" form="member-contact-form" :saving="contactSaving.is()">Save</AppButton>
      </template>
    </AppBottomSheet>

    <AppBottomSheet v-model:open="statusOpen" title="Status" description="Standing in the community, not app usage. A member who has never signed in is still active." size="sm">
      <div :ref="statusSaving.root" class="grid gap-2 py-2">
        <Label for="member-record-status-select">Status</Label>
        <select id="member-record-status-select" v-model="nextStatus" class="p-2 border rounded min-h-11">
          <option v-for="s in MEMBER_STATUSES" :key="s" :value="s">{{ statusWord(s) }}</option>
        </select>
      </div>
      <template #footer>
        <AppEditingPresence :others="editors" class="mr-auto" />
        <AppButton variant="outline" @click="statusOpen = false">Cancel</AppButton>
        <AppButton :saving="statusSaving.is()" data-testid="member-record-status-save" @click="saveStatus">Save</AppButton>
      </template>
    </AppBottomSheet>

    <MembersBoardTermSheets v-if="selectedOrgId" v-model:action="termAction" :org-id="selectedOrgId" :term="termFor" @saved="refresh" />
  </AppSlideOverShell>
</template>

<style scoped>
.member-record {
  display: grid;
  gap: 1.25rem;
}
.member-record__group {
  display: grid;
  gap: 0.5rem;
}
</style>
