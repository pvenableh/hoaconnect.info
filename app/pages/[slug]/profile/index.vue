<script setup lang="ts">
import { toast } from "vue-sonner";
import { Label } from "@/components/ui/label";
import type { ChangeKind, ChangeAction, HouseholdLease } from "#core/app/composables/useChangeRequests";
import { LEASE_DOCUMENT_MAX_BYTES, leaseDay, leaseRequestLine } from "#core/shared/units/lease-requests";
import { vehicleName, vehicleSpotLabel, vehicleUnitId } from "#core/shared/spaces/vehicles";

const { confirm } = useConfirm();

definePageMeta({
  middleware: ["auth", "subscription"],
  layout: "auth",
});

const { selectedOrgId, currentOrg } = await useSelectedOrg();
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
const pending = computed(() => status.value === "idle" || status.value === "pending");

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
const saving = ref(false);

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
    toast.error(err?.data?.message || "Couldn't upload the lease");
  } finally {
    uploading.value = false;
  }
};

const canSave = computed(() => {
  const e = editor.value;
  if (!e || saving.value || uploading.value) return false;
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
  if (!editor.value) return;
  saving.value = true;
  const isLease = editor.value.kind === "lease";
  try {
    await submitChange({
      kind: editor.value.kind,
      action: editor.value.action,
      targetId: editor.value.targetId,
      payload: payloadFor(editor.value),
      note: note.value || undefined,
    });
    editor.value = null;
    toast.success("Submitted for review", {
      description: isLease
        ? "Once it's approved, the lease is on your unit and your tenant gets an invitation."
        : "Your community manager will review this change shortly.",
    });
    await refresh();
  } catch (e: any) {
    toast.error(e?.data?.message || e?.message || "Couldn't submit your change");
  } finally {
    saving.value = false;
  }
};

const requestRemoval = async (kind: ChangeKind, targetId: string, label: string) => {
  if (!(await confirm({ title: `Request removal of ${label}?`, body: "An admin will review it.", confirmLabel: "Request Removal", destructive: true }))) return;
  try {
    await submitChange({ kind, action: "delete", targetId });
    toast.success("Removal submitted for review");
    await refresh();
  } catch (e: any) {
    toast.error(e?.data?.message || "Couldn't submit removal");
  }
};
</script>

<template>
  <div class="min-h-screen t-bg t-text t-transition">
    <PageContainer class="space-y-6">
      <header class="space-y-1">
        <h1 class="text-2xl font-semibold t-text">My household</h1>
        <p class="t-text-muted text-sm">
          Keep your {{ householdBlurb }} up to date.
          Changes are sent to your community manager for review.
        </p>
      </header>

      <div
        v-if="data?.pendingRequests?.length"
        class="rounded-xl border border-warning/30 bg-warning/10 t-text px-4 py-3 text-sm flex items-center gap-2"
      >
        <Icon name="i-lucide-clock" class="size-4 text-warning shrink-0" />
        You have {{ data.pendingRequests.length }} change{{ data.pendingRequests.length > 1 ? "s" : "" }} awaiting review.
      </div>

      <div v-if="pending" class="t-text-muted text-sm">Loading…</div>

      <template v-else>
        <!-- Name on file -->
        <section class="ios-card rounded-xl t-bg-elevated p-5" data-profile-name>
          <div class="flex items-start justify-between gap-4">
            <div>
              <h2 class="font-medium flex items-center gap-2">
                Name
                <span v-if="pendingKinds.has('name')" class="type-micro text-warning">· pending review</span>
              </h2>
              <!-- allow-bare-empty: a field value on the profile, not an empty collection -->
              <p class="t-text-muted text-sm mt-1">
                {{ [data?.member?.first_name, data?.member?.last_name].filter(Boolean).join(" ") || "No name on file." }}
              </p>
              <p class="t-text-muted text-xs mt-1">The name your neighbors see in this community.</p>
            </div>
            <AppButton variant="outline" size="sm" @click="openName">Edit</AppButton>
          </div>
        </section>

        <!-- Contact -->
        <section class="ios-card rounded-xl t-bg-elevated p-5">
          <div class="flex items-start justify-between gap-4">
            <div>
              <h2 class="font-medium flex items-center gap-2">
                Contact
                <span v-if="pendingKinds.has('contact')" class="text-[11px] uppercase tracking-wide text-amber-600">· pending review</span>
              </h2>
              <p class="t-text-muted text-sm mt-1">
                {{ data?.member?.email }}<span v-if="data?.member?.phone"> · {{ data.member.phone }}</span>
              </p>
            </div>
            <AppButton variant="outline" size="sm" @click="openContact">Edit</AppButton>
          </div>
        </section>

        <!-- Mailing address -->
        <section class="ios-card rounded-xl t-bg-elevated p-5">
          <div class="flex items-start justify-between gap-4">
            <div>
              <h2 class="font-medium flex items-center gap-2">
                Mailing address
                <span v-if="pendingKinds.has('mailing_address')" class="text-[11px] uppercase tracking-wide text-amber-600">· pending review</span>
              </h2>
              <p class="t-text-muted text-sm mt-1">
                {{ fmtAddress(data?.member?.mailing_address) || "No separate mailing address on file." }}
              </p>
            </div>
            <AppButton variant="outline" size="sm" @click="openMailing">Edit</AppButton>
          </div>
        </section>

        <!-- Vehicles -->
        <section v-if="vehiclesEnabled" class="ios-card rounded-xl t-bg-elevated p-5">
          <div class="flex items-center justify-between gap-4 mb-3">
            <h2 class="font-medium">Vehicles</h2>
            <AppButton variant="outline" size="sm" @click="openAddVehicle">
              <Icon name="i-lucide-plus" class="size-4" /> Add vehicle
            </AppButton>
          </div>
          <ul v-if="data?.vehicles?.length" class="divide-y t-border">
            <li v-for="v in data.vehicles" :key="v.id" class="py-2.5 flex items-center justify-between gap-3">
              <div class="text-sm">
                <span class="font-medium">{{ vehicleName(v) || "Vehicle" }}</span>
                <span class="t-text-muted"
                  ><template v-if="v.license_plate"> · {{ v.license_plate }}</template
                  ><template v-if="vehicleSpotLabel(v)"> · {{ vehicleSpotLabel(v) }}</template></span
                >
                <span v-if="pendingTargetIds.has(v.id)" class="text-[11px] uppercase tracking-wide text-amber-600"> · pending</span>
              </div>
              <span class="flex shrink-0 gap-1">
                <AppButton variant="ghost" size="sm" :disabled="pendingTargetIds.has(v.id)" @click="openEditVehicle(v)">Edit</AppButton>
                <AppButton variant="ghost" size="sm" @click="requestRemoval('vehicle', v.id, vehicleName({ color: v.color, make: v.make, model: v.model }) || 'this vehicle')">Remove</AppButton>
              </span>
            </li>
          </ul>
          <p v-else class="t-text-muted text-sm">No vehicles on file.</p>
        </section>

        <!-- Pets -->
        <section v-if="petsEnabled" class="ios-card rounded-xl t-bg-elevated p-5">
          <div class="flex items-center justify-between gap-4 mb-3">
            <h2 class="font-medium">Pets</h2>
            <AppButton variant="outline" size="sm" @click="openAddPet">
              <Icon name="i-lucide-plus" class="size-4" /> Add pet
            </AppButton>
          </div>
          <ul v-if="data?.pets?.length" class="divide-y t-border">
            <li v-for="p in data.pets" :key="p.id" class="py-2.5 flex items-center justify-between gap-3">
              <div class="text-sm">
                <span class="font-medium">{{ p.name || "Pet" }}</span>
                <span class="t-text-muted"
                  ><template v-if="p.type"> · {{ p.type }}</template
                  ><template v-if="p.breed"> · {{ p.breed }}</template></span
                >
                <span v-if="pendingTargetIds.has(p.id)" class="text-[11px] uppercase tracking-wide text-amber-600"> · pending</span>
              </div>
              <AppButton variant="ghost" size="sm" @click="requestRemoval('pet', p.id, p.name || 'this pet')">Remove</AppButton>
            </li>
          </ul>
          <p v-else class="t-text-muted text-sm">No pets on file.</p>
        </section>

        <!-- Leases -->
        <section v-if="showLeases" class="ios-card rounded-xl t-bg-elevated p-5">
          <div class="flex items-center justify-between gap-4 mb-3">
            <h2 class="font-medium">Leases</h2>
            <AppButton v-if="ownedUnits.length" variant="outline" size="sm" @click="openLease">
              <Icon name="i-lucide-plus" class="size-4" /> Report a lease
            </AppButton>
          </div>
          <ul v-if="leases.length || pendingLeases.length" class="divide-y t-border">
            <li v-for="l in leases" :key="l.id" class="py-2.5 flex items-center justify-between gap-3">
              <div class="text-sm min-w-0">
                <span class="font-medium">Unit {{ l.unit?.unit_number || "—" }}</span>
                <span class="t-text-muted"> · {{ leaseTenant(l) }} · {{ leaseDay(l.start_date) }}<template v-if="l.end_date"> – {{ leaseDay(l.end_date) }}</template></span>
              </div>
              <a
                v-if="l.document"
                :href="getAuthUrl(l.document) || ''"
                target="_blank"
                rel="noopener"
                class="text-xs text-blue-600 hover:underline shrink-0 inline-flex items-center gap-1"
              >
                <Icon name="i-lucide-paperclip" class="size-3.5" /> Lease
              </a>
            </li>
            <li v-for="r in pendingLeases" :key="r.id" class="py-2.5 flex items-center justify-between gap-3">
              <div class="text-sm min-w-0">
                <span class="font-medium">{{ leaseRequestLine(r.payload) }}</span>
                <span class="type-micro text-amber-600"> · pending review</span>
              </div>
              <a
                :href="requestDocumentUrl(r.id)"
                target="_blank"
                rel="noopener"
                class="text-xs text-blue-600 hover:underline shrink-0 inline-flex items-center gap-1"
              >
                <Icon name="i-lucide-paperclip" class="size-3.5" /> Lease
              </a>
            </li>
          </ul>
          <p v-else class="t-text-muted text-sm">
            Renting out your unit? Report the lease here. Once it's approved, it's on your unit and your tenant is invited to join.
          </p>
        </section>
      </template>

      <!-- Email: community mail, bounces, what's always sent, notifications.
           The footer's "Preferences" link lands here (#email). -->
      <ProfileEmailPreferences :org-id="selectedOrgId" :org-name="currentOrg?.organization?.name" />
    </PageContainer>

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
        <form v-if="editor" id="profile-section-form" class="space-y-3" @submit.prevent="save">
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
          <AppButton type="button" variant="ghost" @click="editor = null">Cancel</AppButton>
          <AppButton type="submit" form="profile-section-form" :disabled="!canSave">{{ saving ? "Submitting…" : "Submit for review" }}</AppButton>
        </template>
    </AppBottomSheet>
  </div>
</template>
