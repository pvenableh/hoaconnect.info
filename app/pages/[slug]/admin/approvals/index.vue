<script setup lang="ts">
import { toast } from "vue-sonner";
import { leaseRequestLine } from "#core/shared/units/lease-requests";

// A vehicle request's spot: the space chosen (its label kept on the request
// when it was filed), "no space" when it clears one, else the old free text.
const spotOf = (p: Record<string, any>): string =>
  p.space_label ? ` · ${p.space_label}` : "space" in p && p.space == null ? " · no space" : p.parking_spot ? ` · spot ${p.parking_spot}` : "";

// Light middleware so Property Managers (not just admins) can reach it; the
// server gates the data to reviewers (admin / PM-directory) and returns 403
// otherwise, which we surface as a clean "not authorized" state.
definePageMeta({
  middleware: ["auth", "subscription"],
  layout: "auth",
});

const { selectedOrgId } = await useSelectedOrg();
const { listRequests, decide, requestDocumentUrl } = useChangeRequests();
const { prompt } = useConfirm();

const denied = ref(false);
const { data, status, refresh } = await useAsyncData(
  () => `approvals-${selectedOrgId.value}`,
  async () => {
    try {
      return await listRequests("pending");
    } catch (e: any) {
      if (e?.statusCode === 403 || e?.response?.status === 403) denied.value = true;
      else throw e;
      return { scope: "pending", requests: [] };
    }
  },
  { watch: [selectedOrgId], server: false }
);
// server: false, so the server renders "idle": count it as loading, or the
// server's empty state and the client's first-render spinner disagree at hydration.
const pending = computed(() => status.value === "idle" || status.value === "pending");

const requests = computed(() => data.value?.requests || []);

const memberName = (r: any) =>
  [r.member?.first_name, r.member?.last_name].filter(Boolean).join(" ") || "A resident";

const KIND_LABEL: Record<string, string> = {
  name: "Name",
  contact: "Contact info",
  mailing_address: "Mailing address",
  vehicle: "Vehicle",
  pet: "Pet",
  lease: "Lease",
};

const summarize = (r: any): string => {
  const p = r.payload || {};
  // The current name is the membership's, which is what other members see.
  if (r.kind === "name") return `${memberName(r)} → ${[p.first_name, p.last_name].filter(Boolean).join(" ") || "—"}`;
  if (r.kind === "contact") return `Phone → ${p.phone || "—"}`;
  if (r.kind === "mailing_address") {
    const a = p.mailing_address || {};
    return [a.line1, a.line2, [a.city, a.state].filter(Boolean).join(", "), a.zip].filter(Boolean).join(" · ") || "—";
  }
  if (r.kind === "vehicle") {
    if (r.action === "delete") return "Remove this vehicle";
    return `${[p.year, p.make, p.model].filter(Boolean).join(" ")}${p.license_plate ? " · " + p.license_plate : ""}${spotOf(p)}${p.unit_number ? " · Unit " + p.unit_number : ""}`;
  }
  if (r.kind === "pet") {
    if (r.action === "delete") return "Remove this pet";
    return `${p.name || ""}${p.type ? " (" + p.type + ")" : ""}${p.breed ? " · " + p.breed : ""}${p.unit_number ? " · Unit " + p.unit_number : ""}`;
  }
  if (r.kind === "lease") return leaseRequestLine(p);
  return r.kind;
};

// A lease is reported, not added: one label is enough.
const badge = (r: any) =>
  r.kind === "lease"
    ? KIND_LABEL.lease
    : `${r.action === "create" ? "Add" : r.action === "delete" ? "Remove" : "Update"} · ${KIND_LABEL[r.kind] || r.kind}`;

const busy = ref<string | null>(null);

const approve = async (r: any) => {
  busy.value = r.id;
  try {
    const res = await decide(r.id, "approve");
    const lease = res?.lease;
    if (lease) {
      const unit = lease.unitNumber ? `Unit ${lease.unitNumber}` : "the unit";
      toast.success(`Lease recorded on ${unit}`, {
        description:
          lease.tenant === "invited"
            ? `${lease.tenantName} was sent an invitation as its tenant.`
            : lease.tenant === "already_invited"
              ? `${lease.tenantName} already has an invitation; they become its tenant when they join.`
              : `${lease.tenantName} is its tenant.`,
      });
    } else {
      toast.success("Approved");
    }
    await refresh();
  } catch (e: any) {
    toast.error(e?.data?.message || "Couldn't approve");
  } finally {
    busy.value = null;
  }
};

const reject = async (r: any) => {
  const reason = await prompt({
    title: "Reject this request?",
    body: "Your reason is shown to the resident.",
    label: "Reason (optional)",
    multiline: true,
    confirmLabel: "Reject",
    destructive: true,
  });
  if (reason === null) return;
  const note = reason || undefined;
  busy.value = r.id;
  try {
    await decide(r.id, "reject", note);
    toast.success("Rejected");
    await refresh();
  } catch (e: any) {
    toast.error(e?.data?.message || "Couldn't reject");
  } finally {
    busy.value = null;
  }
};
</script>

<template>
  <div class="min-h-screen t-bg t-text t-transition">
    <PageContainer class="space-y-6">
      <AppPageHeader
        title="Approvals"
        description="Resident-submitted changes to contact info, mailing addresses, vehicles, and pets, and owners' leases."
      />

      <div v-if="denied" class="rounded-xl border border-destructive/30 bg-destructive/10 t-text px-4 py-3 text-sm">
        You don't have access to review changes for this organization.
      </div>

      <div v-else-if="pending" class="py-16 flex justify-center"><div class="spinner-ios" /></div>

      <AppEmptyState
        v-else-if="!requests.length"
        icon="lucide:check-check"
        title="Nothing to review"
        description="Changes that need your sign-off appear here."
      />

      <ul v-else class="space-y-3">
        <li v-for="r in requests" :key="r.id" class="ios-card rounded-xl t-bg-elevated p-4">
          <div class="flex items-start justify-between gap-4">
            <div class="min-w-0">
              <div class="flex items-center gap-2 text-sm">
                <span class="font-medium">{{ memberName(r) }}</span>
                <span class="text-[11px] uppercase tracking-wide rounded-full px-2 py-0.5 t-bg-subtle t-text-muted">
                  {{ badge(r) }}
                </span>
              </div>
              <p class="mt-1.5 text-sm t-text">{{ summarize(r) }}</p>
              <p v-if="r.kind === 'lease'" class="mt-1 text-xs t-text-muted flex flex-wrap items-center gap-x-3 gap-y-1">
                <span>{{ r.payload?.tenant_email }}</span>
                <a
                  v-if="r.payload?.document"
                  :href="requestDocumentUrl(r.id)"
                  target="_blank"
                  rel="noopener"
                  class="text-blue-600 hover:underline inline-flex items-center gap-1"
                >
                  <Icon name="i-lucide-paperclip" class="size-3.5" /> {{ r.payload?.document_name || "Signed lease" }}
                </a>
              </p>
              <p v-if="r.note" class="mt-1 text-xs t-text-muted italic">“{{ r.note }}”</p>
            </div>
            <div class="flex items-center gap-2 shrink-0">
              <AppButton variant="ghost" size="sm" :disabled="busy === r.id" @click="reject(r)">Reject</AppButton>
              <AppButton size="sm" :disabled="busy === r.id" @click="approve(r)">{{ busy === r.id ? "…" : "Approve" }}</AppButton>
            </div>
          </div>
        </li>
      </ul>
    </PageContainer>
  </div>
</template>
