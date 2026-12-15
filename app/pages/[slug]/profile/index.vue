<script setup lang="ts">
import { toast } from "vue-sonner";
import { Label } from "@/components/ui/label";
import type { ChangeKind, ChangeAction, HouseholdLease } from "#core/app/composables/useChangeRequests";
import { LEASE_DOCUMENT_MAX_BYTES, leaseDay, leaseRequestLine } from "#core/shared/units/lease-requests";
import { vehicleName, vehicleSpotLabel, vehicleUnitId } from "#core/shared/spaces/vehicles";
import { failureReason } from "#core/shared/failure-reason";

const { confirm } = useConfirm();

definePageMeta({
  middleware: ["auth", "subscription"],
  layout: "auth",
});

const { selectedOrgId, currentOrg } = await useSelectedOrg();
const route = useRoute();
const { fetchHousehold, submitChange, uploadLeaseDocument, requestDocumentUrl } = useChangeRequests();
const { getAuthUrl } = useDirectusFiles();

// Vehicles / pets are optional org modules — hide their sections when the admin
// has switched them off (Settings → Modules).
const { isEnabled } = useModules();
const vehiclesEnabled = computed(() => isEnabled("vehicles"));
const petsEnabled = computed(() => isEnabled("pets"));
const leasesEnabled = computed(() => isEnabled("leases"));

const householdBlurb = computed(() => {
  const parts = ["contact details", "mailing address"];
  if (vehiclesEnabled.value) parts.push("vehicles");
  if (petsEnabled.value) parts.push("pets");
  if (parts.length === 1) return parts[0];
  return `${parts.slice(0, -1).join(", ")}, and ${parts[parts.length - 1]}`;
});

const { data, status, refresh } = await useAsyncData(
  () => `my-household-${selectedOrgId.value}`,
  () => fetchHousehold(),
  { watch: [selectedOrgId], server: false }
);
// server: false, so the server renders "idle": count it as loading, or the
// server's empty state and the client's first-render spinner disagree at hydration.
const pending = computed(() => !data.value && (status.value === "idle" || status.value === "pending"));

// Pending-review lookups so each section can show "awaiting review".
const pendingKinds = computed(
  () => new Set((data.value?.pendingRequests || []).map((r) => r.kind))
);
const pendingTargetIds = computed(
  () => new Set((data.value?.pendingRequests || []).map((r) => r.target_id).filter(Boolean))
);

const fmtAddress = (a: any) =>
  a && (a.line1 || a.city)
    ? [a.line1, a.line2, [a.city, a.state].filter(Boolean).join(", "), a.zip].filter(Boolean).join(" · ")
    : null;

const PET_TYPES = ["dog", "cat", "bird", "reptile", "other"];

// ── Single dialog driven by an `editor` descriptor ────────────────────────
interface Editor {
  kind: ChangeKind;
  action: ChangeAction;
  title: string;
  targetId?: string | null;
  /** An existing vehicle's unit: its space select lists that unit's spaces. */
  unitId?: string | null;
  fields: Record<string, any>;
}
const editor = ref<Editor | null>(null);
const note = ref("");
const saving = useSaving();
const viewSaving = useSaving();

// The name the community has on file (hoa_members): what other members see.
// A change is a request an admin approves, like the phone number. The login's
// own name is changed on the account page.
const openName = () => {
  editor.value = {
    kind: "name",
    action: "update",
    title: "Change the name on file",
    fields: { first_name: data.value?.member?.first_name || "", last_name: data.value?.member?.last_name || "" },
  };
  note.value = "";
};
const openContact = () => {
  editor.value = { kind: "contact", action: "update", title: "Update contact info", fields: { phone: data.value?.member?.phone || "" } };
  note.value = "";
};
const openMailing = () => {
  const a = data.value?.member?.mailing_address || {};
  editor.value = {
    kind: "mailing_address",
    action: "update",
    title: "Update mailing address",
    fields: { line1: a.line1 || "", line2: a.line2 || "", city: a.city || "", state: a.state || "", zip: a.zip || "" },
  };
  note.value = "";
};
// A new pet or vehicle goes on one of the resident's units. With one unit the
// server picks it; with several the dialog asks, starting from the primary.
const myUnits = computed(() => data.value?.units || []);
const unitField = () => (myUnits.value.length > 1 ? { unit_id: myUnits.value[0]!.id } : {});
// A new vehicle may go on one of the unit's spaces (docs/spec-spaces.md):
// the resident's own spaces, from the spaces route (no member policy reads
// a space), narrowed to the unit chosen. "None" is always there.
const { list: listSpaces } = useSpaces();
const mySpaces = ref<{ id: string; label: string; unitId: string | null }[]>([]);
// Until the list is in, a chosen space is never dropped for not being in it.
const mySpacesLoaded = ref(false);
const loadMySpaces = async () => {
  mySpacesLoaded.value = false;
  try {
    const { spaces } = await listSpaces();
    mySpaces.value = spaces.map((s) => ({ id: s.id, label: s.label, unitId: s.unit?.id ?? null }));
  } catch {
    mySpaces.value = [];
  } finally {
    mySpacesLoaded.value = true;
  }
};
const vehicleSpaceOptions = computed(() => {
  const unit = editor.value?.unitId ?? editor.value?.fields?.unit_id ?? (myUnits.value.length === 1 ? myUnits.value[0]!.id : null);
  return unit ? mySpaces.value.filter((s) => s.unitId === unit) : [];
});
watch(vehicleSpaceOptions, (options) => {
  if (!mySpacesLoaded.value) return;
  const f = editor.value?.kind === "vehicle" ? editor.value.fields : null;
  if (f?.space && !options.some((o) => o.id === f.space)) f.space = "";
});
const openAddVehicle = () => {
  editor.value = {
    kind: "vehicle",
    action: "create",
    title: "Add a vehicle",
    fields: { make: "", model: "", color: "", year: "", license_plate: "", space: "", ...unitField() },
  };
  note.value = "";
  void loadMySpaces();
};
// Edit a vehicle on file (its details, or which of its unit's spaces it uses):
// a change request the board approves, as every household change is.
const openEditVehicle = (v: any) => {
  editor.value = {
    kind: "vehicle",
    action: "update",
    targetId: v.id,
    title: "Edit vehicle",
    unitId: vehicleUnitId(v),
    fields: { year: v.year ?? "", make: v.make ?? "", model: v.model ?? "", color: v.color ?? "", license_plate: v.license_plate ?? "", space: v.space?.id ?? "" },
  };
  note.value = "";
  void loadMySpaces();
};
const openAddPet = () => {
  editor.value = { kind: "pet", action: "create", title: "Add a pet", fields: { name: "", type: "dog", breed: "", weight: "", ...unitField() } };
  note.value = "";
};

// ── Leases: an owner reports that a unit is rented ───────────────────────
// One approval records the lease on the unit and invites the tenant. Owners
// see the section; a tenant sees it only for the lease they are on.
const ownedUnits = computed(() => data.value?.ownedUnits || []);
const leases = computed<HouseholdLease[]>(() => data.value?.leases || []);
const pendingLeases = computed(() => (data.value?.pendingRequests || []).filter((r) => r.kind === "lease"));
const showLeases = computed(() => leasesEnabled.value && (ownedUnits.value.length > 0 || leases.value.length > 0));
const personName = (p?: { first_name?: string | null; last_name?: string | null } | null) =>
  [p?.first_name, p?.last_name].filter(Boolean).join(" ");
const leaseTenant = (l: HouseholdLease) =>
  l.tenant?.id === data.value?.memberId ? "You" : personName(l.tenant) || (l.invited_tenant ? `${personName(l.invited_tenant)} (invited)` : "Tenant");

const openLease = () => {
  editor.value = {
    kind: "lease",
    action: "create",
    title: "Report a lease",
    fields: {
      ...(ownedUnits.value.length > 1 ? { unit_id: ownedUnits.value[0]!.id } : {}),
      tenant_first_name: "",
      tenant_last_name: "",
      tenant_email: "",
      start_date: "",
      end_date: "",
      document: null,
      document_name: "",
    },
  };
  note.value = "";
};

// allow-saving-state: the lease PDF uploading, not the request
const uploading = ref(false);
const leaseFileInput = ref<HTMLInputElement | null>(null);
const onLeaseFile = async (e: Event) => {
  const input = e.target as HTMLInputElement;
  const file = input.files?.[0];
  input.value = "";
  if (!file || !editor.value) return;
  if (file.type !== "application/pdf") {
    toast.error("The signed lease has to be a PDF.");
    return;
  }
  if (file.size > LEASE_DOCUMENT_MAX_BYTES) {
    toast.error("That PDF is over 4 MB. Save a smaller copy and try again.");
    return;
  }
  uploading.value = true;
  try {
    const res = await uploadLeaseDocument(file);
    editor.value.fields.document = res.id;
    editor.value.fields.document_name = res.filename;
  } catch (err: any) {
    toast.error(failureReason(err, "Couldn't upload the lease"));
  } finally {
    uploading.value = false;
  }
};

const canSave = computed(() => {
  const e = editor.value;
  if (!e || uploading.value) return false;
  if (e.kind === "name") return !!(e.fields.first_name?.trim() || e.fields.last_name?.trim());
  if (e.kind !== "lease") return true;
  const f = e.fields;
  return !!(f.tenant_first_name?.trim() && f.tenant_last_name?.trim() && f.tenant_email?.trim() && f.start_date && f.end_date && f.document);
});

const payloadFor = (e: Editor): Record<string, any> => {
  if (e.kind === "mailing_address") return { mailing_address: { ...e.fields } };
  if (e.kind === "vehicle" && e.action === "update") return { ...e.fields, space: e.fields.space || null };
  if (e.kind === "vehicle" && !e.fields.space) {
    // A new vehicle on no space: nothing to say about spaces.
    const rest = { ...e.fields };
    delete rest.space;
    return rest;
  }
  if (e.kind === "lease") {
    const rest = { ...e.fields };
    delete rest.document_name;
    return rest;
  }
  return { ...e.fields };
};

const save = async () => {
  const e = editor.value;
  if (!e) return;
  const isLease = e.kind === "lease";
  await saving.run(async () => {
    try {
      await submitChange({
        kind: e.kind,
        action: e.action,
        targetId: e.targetId,
        payload: payloadFor(e),
        note: note.value || undefined,
      });
      editor.value = null;
      toast.success("Submitted for review", {
        description: isLease
          ? "Once it's approved, the lease is on your unit and your tenant gets an invitation."
          : "Your community manager will review this change shortly.",
      });
      await refresh();
    } catch (err: any) {
      toast.error(failureReason(err, "Couldn't submit your change"));
    }
  });
};

// ── The settings shape's helpers ──────────────────────────────────────────
const nameOnFile = computed(() => [data.value?.member?.first_name, data.value?.member?.last_name].filter(Boolean).join(" ") || "No name on file");
const pendingFacts = computed(() => {
  const n = data.value?.pendingRequests?.length || 0;
  return n ? [{ value: n, noun: n === 1 ? "change awaiting review" : "changes awaiting review", tone: "warn" as const }] : [];
});

// The Email sheet; the footer's "Preferences" link (and the unsubscribe page)
// land on #email, which opens it.
const emailOpen = ref(false);
if (import.meta.client) {
  onMounted(() => {
    if (route.hash === "#email") emailOpen.value = true;
  });
  watch(() => route.hash, (h) => { if (h === "#email") emailOpen.value = true; });
}

interface Viewing {
  kind: ChangeKind;
  id: string;
  title: string;
  label: string;
  pending: boolean;
  fields: { label: string; value: string }[];
}
const viewing = ref<Viewing | null>(null);
const openPetView = (p: any) => {
  viewing.value = {
    kind: "pet",
    id: p.id,
    title: p.name || "Pet",
    label: p.name || "this pet",
    pending: pendingTargetIds.value.has(p.id),
    fields: [
      { label: "Type", value: p.type ? p.type[0].toUpperCase() + p.type.slice(1) : "—" },
      { label: "Breed", value: p.breed || "—" },
      { label: "Weight", value: p.weight || "—" },
    ],
  };
};
// A vehicle with a change already waiting cannot be edited again (as before):
// its row shows what is on file and keeps removal.
const openVehicleView = (v: any) => {
  viewing.value = {
    kind: "vehicle",
    id: v.id,
    title: vehicleName(v) || "Vehicle",
    label: vehicleName({ color: v.color, make: v.make, model: v.model }) || "this vehicle",
    pending: true,
    fields: [
      { label: "License plate", value: v.license_plate || "—" },
      { label: "Space", value: vehicleSpotLabel(v) || "None" },
    ],
  };
};
const removeViewing = async () => {
  const v = viewing.value;
  if (!v) return;
  if (await requestRemoval(viewSaving, v.kind, v.id, v.label)) viewing.value = null;
};
const removeEditing = async () => {
  const e = editor.value;
  if (!e?.targetId) return;
  const label = vehicleName({ color: e.fields.color, make: e.fields.make, model: e.fields.model }) || "this vehicle";
  if (await requestRemoval(saving, e.kind, e.targetId, label)) editor.value = null;
};

const requestRemoval = async (sheet: ReturnType<typeof useSaving>, kind: ChangeKind, targetId: string, label: string) => {
  if (!(await confirm({ title: `Request removal of ${label}?`, body: "An admin will review it.", confirmLabel: "Request Removal", destructive: true }))) return false;
  return sheet.run("remove", async () => {
    try {
      await submitChange({ kind, action: "delete", targetId });
      toast.success("Removal submitted for review");
      await refresh();
      return true;
    } catch (e: any) {
      toast.error(failureReason(e, "Couldn't submit removal"));
      return false;
    }
  });
};
</script>

<template>
  <div class="min-h-screen t-bg t-text t-transition">
    <!-- The settings shape (plan-ux-rollout D5): grouped inset rows, each opening
         the sheet that changes it. Every change is still a request the board reviews. -->
    <PageContainer class="space-y-6">
      <AppPageHeader
        title="My household"
        :description="`Keep your ${householdBlurb} up to date. Changes are sent to your community manager for review.`"
        :facts="pendingFacts"
        :more="[{ label: 'Account settings', icon: 'lucide:user-cog', to: '/account' }]"
      />

      <div v-if="pending" class="py-16 flex justify-center"><span class="spinner-ios" role="status" aria-label="Loading your household" /></div>

      <template v-else>
        <!-- On file: name, contact, mailing address -->
        <section class="space-y-2" aria-labelledby="profile-on-file">
          <h2 id="profile-on-file" class="type-meta px-4">On file</h2>
          <AppGroupedList as="ul">
            <li data-profile-name>
              <AppGroupedRow
                button
                title="Name"
                :meta="pendingKinds.has('name') ? `${nameOnFile} · Pending review` : `${nameOnFile} · What your neighbors see`"
                @click="openName"
              />
            </li>
            <li>
              <AppGroupedRow
                button
                title="Contact"
                :meta="[data?.member?.email, data?.member?.phone, pendingKinds.has('contact') ? 'Pending review' : null].filter(Boolean).join(' · ')"
                @click="openContact"
              />
            </li>
            <li>
              <AppGroupedRow
                button
                title="Mailing address"
                :meta="[fmtAddress(data?.member?.mailing_address) || 'No separate mailing address', pendingKinds.has('mailing_address') ? 'Pending review' : null].filter(Boolean).join(' · ')"
                @click="openMailing"
              />
            </li>
          </AppGroupedList>
        </section>

        <!-- Vehicles -->
        <section v-if="vehiclesEnabled" class="space-y-2" aria-labelledby="profile-vehicles">
          <h2 id="profile-vehicles" class="type-meta px-4">Vehicles</h2>
          <AppGroupedList as="ul">
            <li v-for="v in data?.vehicles || []" :key="v.id" :data-vehicle="v.id">
              <AppGroupedRow
                button
                :title="vehicleName(v) || 'Vehicle'"
                :meta="[v.license_plate, vehicleSpotLabel(v), pendingTargetIds.has(v.id) ? 'Pending review' : null].filter(Boolean).join(' · ') || undefined"
                @click="pendingTargetIds.has(v.id) ? openVehicleView(v) : openEditVehicle(v)"
              />
            </li>
            <li>
              <AppGroupedRow button accent icon="lucide:plus" title="Add a vehicle" @click="openAddVehicle" />
            </li>
          </AppGroupedList>
        </section>

        <!-- Pets -->
        <section v-if="petsEnabled" class="space-y-2" aria-labelledby="profile-pets">
          <h2 id="profile-pets" class="type-meta px-4">Pets</h2>
          <AppGroupedList as="ul">
            <li v-for="p in data?.pets || []" :key="p.id" :data-pet="p.id">
              <AppGroupedRow
                button
                :title="p.name || 'Pet'"
                :meta="[p.type, p.breed, pendingTargetIds.has(p.id) ? 'Pending review' : null].filter(Boolean).join(' · ') || undefined"
                @click="openPetView(p)"
              />
            </li>
            <li>
              <AppGroupedRow button accent icon="lucide:plus" title="Add a pet" @click="openAddPet" />
            </li>
          </AppGroupedList>
        </section>

        <!-- Leases: an owner reports that a unit is rented -->
        <section v-if="showLeases" class="space-y-2" aria-labelledby="profile-leases">
          <h2 id="profile-leases" class="type-meta px-4">Leases</h2>
          <AppGroupedList as="ul">
            <li v-for="l in leases" :key="l.id">
              <AppGroupedRow
                :title="`Unit ${l.unit?.unit_number || '—'}`"
                :meta="`${leaseTenant(l)} · ${leaseDay(l.start_date)}${l.end_date ? ` – ${leaseDay(l.end_date)}` : ''}`"
              >
                <template v-if="l.document" #trailing>
                  <a :href="getAuthUrl(l.document) || ''" target="_blank" rel="noopener" class="profile-lease-link type-meta t-text-accent">
                    <Icon name="i-lucide-paperclip" class="size-3.5" /> Lease
                  </a>
                </template>
              </AppGroupedRow>
            </li>
            <li v-for="r in pendingLeases" :key="r.id">
              <AppGroupedRow :title="leaseRequestLine(r.payload)" meta="Pending review">
                <template #trailing>
                  <a :href="requestDocumentUrl(r.id)" target="_blank" rel="noopener" class="profile-lease-link type-meta t-text-accent">
                    <Icon name="i-lucide-paperclip" class="size-3.5" /> Lease
                  </a>
                </template>
              </AppGroupedRow>
            </li>
            <li v-if="ownedUnits.length">
              <AppGroupedRow button accent icon="lucide:plus" title="Report a lease" @click="openLease" />
            </li>
          </AppGroupedList>
          <p v-if="ownedUnits.length && !leases.length && !pendingLeases.length" class="type-meta px-4">
            Renting out your unit? Report the lease here. Once it's approved, it's on your unit and your tenant is invited to join.
          </p>
        </section>
      </template>

      <!-- Email: community mail, bounces, what's always sent, notifications.
           The footer's "Preferences" link lands here (#email) and opens the sheet. -->
      <section class="space-y-2" aria-labelledby="profile-email">
        <h2 id="profile-email" class="type-meta px-4">Email</h2>
        <AppGroupedList as="ul">
          <li>
            <AppGroupedRow
              button
              title="Email and notifications"
              meta="Community email, what's always sent, notifications"
              data-testid="profile-email-open"
              @click="emailOpen = true"
            />
          </li>
        </AppGroupedList>
      </section>
    </PageContainer>

    <AppBottomSheet
      v-model:open="emailOpen"
      title="Email"
      :description="`What ${currentOrg?.organization?.name || 'your community'} sends you, and what you're notified about.`"
      size="md"
      :confirm-discard="false"
      close-button
    >
      <ProfileEmailPreferences :org-id="selectedOrgId" :org-name="currentOrg?.organization?.name" />
    </AppBottomSheet>

    <!-- A pet, or a vehicle with a change waiting: what is on file, and removal -->
    <AppBottomSheet
      :open="!!viewing"
      :title="viewing?.title"
      size="sm"
      :confirm-discard="false"
      @update:open="(v) => { if (!v) viewing = null; }"
    >
      <AppGroupedList v-if="viewing" :ref="viewSaving.root" as="dl">
        <AppGroupedField v-for="f in viewing.fields" :key="f.label" :label="f.label" :value="f.value" />
      </AppGroupedList>
      <p v-if="viewing?.pending" class="type-meta mt-3">A change to this is waiting for review.</p>
      <template #footer>
        <AppButton type="button" variant="ghost" @click="viewing = null">Close</AppButton>
        <AppButton v-if="viewing" type="button" variant="destructive" :saving="viewSaving.is('remove')" saving-label="Submitting…" @click="removeViewing">Request removal</AppButton>
      </template>
    </AppBottomSheet>

    <!-- Edit / add dialog -->
    <AppBottomSheet
      :open="!!editor"
      :title="editor?.title"
      :description="
        editor?.kind === 'lease'
          ? 'Your community manager checks it, records it on your unit and invites your tenant.'
          : 'This will be sent to your community manager for review.'
      "
      size="sm"
      @update:open="(v) => { if (!v) editor = null; }"
    >
        <form v-if="editor" id="profile-section-form" :ref="saving.root" class="space-y-3" @submit.prevent="save">
          <!-- Name on file -->
          <template v-if="editor.kind === 'name'">
            <div class="grid grid-cols-2 gap-2">
              <div class="space-y-1.5"><Label>First name</Label><AppInput v-model="editor.fields.first_name" autocomplete="given-name" /></div>
              <div class="space-y-1.5"><Label>Last name</Label><AppInput v-model="editor.fields.last_name" autocomplete="family-name" /></div>
            </div>
          </template>

          <!-- Contact -->
          <template v-else-if="editor.kind === 'contact'">
            <div class="space-y-1.5">
              <Label>Phone</Label>
              <AppInput v-model="editor.fields.phone" type="tel" placeholder="(305) 555-0123" />
            </div>
          </template>

          <!-- Mailing -->
          <template v-else-if="editor.kind === 'mailing_address'">
            <div class="space-y-1.5"><Label>Address line 1</Label><AppInput v-model="editor.fields.line1" /></div>
            <div class="space-y-1.5"><Label>Address line 2</Label><AppInput v-model="editor.fields.line2" /></div>
            <div class="grid grid-cols-3 gap-2">
              <div class="space-y-1.5 col-span-2"><Label>City</Label><AppInput v-model="editor.fields.city" /></div>
              <div class="space-y-1.5"><Label>State</Label><AppInput v-model="editor.fields.state" /></div>
            </div>
            <div class="space-y-1.5"><Label>ZIP</Label><AppInput v-model="editor.fields.zip" /></div>
          </template>

          <!-- Vehicle -->
          <template v-else-if="editor.kind === 'vehicle'">
            <div class="grid grid-cols-3 gap-2">
              <div class="space-y-1.5"><Label>Year</Label><AppInput v-model="editor.fields.year" /></div>
              <div class="space-y-1.5"><Label>Make</Label><AppInput v-model="editor.fields.make" /></div>
              <div class="space-y-1.5"><Label>Model</Label><AppInput v-model="editor.fields.model" /></div>
            </div>
            <div class="grid grid-cols-2 gap-2">
              <div class="space-y-1.5"><Label>Color</Label><AppInput v-model="editor.fields.color" /></div>
              <div class="space-y-1.5"><Label>License plate</Label><AppInput v-model="editor.fields.license_plate" /></div>
              <div class="space-y-1.5">
                <Label>Space</Label>
                <select v-model="editor.fields.space" class="w-full h-9 rounded-md px-2 text-sm">
                  <option value="">None</option>
                  <option v-for="s in vehicleSpaceOptions" :key="s.id" :value="s.id">{{ s.label }}</option>
                </select>
              </div>
            </div>
          </template>

          <!-- Pet -->
          <template v-else-if="editor.kind === 'pet'">
            <div class="space-y-1.5"><Label>Name</Label><AppInput v-model="editor.fields.name" /></div>
            <div class="grid grid-cols-2 gap-2">
              <div class="space-y-1.5">
                <Label>Type</Label>
                <select v-model="editor.fields.type" class="w-full h-9 rounded-md px-2 text-sm capitalize">
                  <option v-for="t in PET_TYPES" :key="t" :value="t" class="capitalize">{{ t }}</option>
                </select>
              </div>
              <div class="space-y-1.5"><Label>Breed</Label><AppInput v-model="editor.fields.breed" /></div>
            </div>
            <div class="space-y-1.5"><Label>Weight</Label><AppInput v-model="editor.fields.weight" placeholder="e.g. 30 lbs" /></div>
          </template>

          <!-- Lease -->
          <template v-else-if="editor.kind === 'lease'">
            <div v-if="ownedUnits.length > 1" class="space-y-1.5">
              <Label>Unit</Label>
              <select v-model="editor.fields.unit_id" class="w-full h-9 rounded-md px-2 text-sm">
                <option v-for="u in ownedUnits" :key="u.id" :value="u.id">Unit {{ u.unit_number || "—" }}</option>
              </select>
            </div>
            <div class="grid grid-cols-2 gap-2">
              <div class="space-y-1.5"><Label>Tenant's first name</Label><AppInput v-model="editor.fields.tenant_first_name" autocomplete="off" /></div>
              <div class="space-y-1.5"><Label>Last name</Label><AppInput v-model="editor.fields.tenant_last_name" autocomplete="off" /></div>
            </div>
            <div class="space-y-1.5">
              <Label>Tenant's email</Label>
              <AppInput v-model="editor.fields.tenant_email" type="email" autocomplete="off" placeholder="We'll invite them to join" />
            </div>
            <div class="grid grid-cols-2 gap-2">
              <div class="space-y-1.5"><Label>Starts</Label><DateInput v-model="editor.fields.start_date" /></div>
              <div class="space-y-1.5"><Label>Ends</Label><DateInput v-model="editor.fields.end_date" /></div>
            </div>
            <div class="space-y-1.5">
              <Label>Signed lease (PDF)</Label>
              <div class="flex items-center gap-2 min-w-0">
                <AppButton type="button" variant="outline" size="sm" class="shrink-0" :disabled="uploading" @click="leaseFileInput?.click()">
                  <Icon :name="uploading ? 'i-lucide-loader-2' : 'i-lucide-paperclip'" class="size-4" :class="{ 'animate-spin': uploading }" />
                  {{ editor.fields.document ? "Replace" : "Choose the PDF" }}
                </AppButton>
                <span class="text-sm t-text-muted truncate">{{ uploading ? "Uploading…" : editor.fields.document_name || "No file chosen" }}</span>
                <input ref="leaseFileInput" type="file" accept="application/pdf" class="hidden" @change="onLeaseFile" />
              </div>
            </div>
          </template>

          <div
            v-if="(editor.kind === 'vehicle' || editor.kind === 'pet') && editor.action === 'create' && myUnits.length > 1"
            class="space-y-1.5"
          >
            <Label>Unit</Label>
            <select v-model="editor.fields.unit_id" class="w-full h-9 rounded-md px-2 text-sm">
              <option v-for="u in myUnits" :key="u.id" :value="u.id">Unit {{ u.unit_number || "—" }}</option>
            </select>
          </div>

          <div class="space-y-1.5">
            <Label>Note for the reviewer <span class="t-text-muted">(optional)</span></Label>
            <AppTextarea v-model="note" rows="2" />
          </div>
        </form>

        <template #footer>
          <AppButton
            v-if="editor?.kind === 'vehicle' && editor.action === 'update' && editor.targetId"
            type="button"
            variant="ghost"
            class="text-destructive mr-auto"
            :saving="saving.is('remove')"
            saving-label="Submitting…"
            @click="removeEditing"
          >
            Request removal
          </AppButton>
          <AppButton type="button" variant="ghost" @click="editor = null">Cancel</AppButton>
          <AppButton type="submit" form="profile-section-form" :saving="saving.is()" saving-label="Submitting…" :disabled="!canSave">Submit for review</AppButton>
        </template>
    </AppBottomSheet>
  </div>
</template>

<style scoped>
.profile-lease-link {
  display: inline-flex;
  align-items: center;
  gap: 0.25rem;
  flex-shrink: 0;
}
</style>
