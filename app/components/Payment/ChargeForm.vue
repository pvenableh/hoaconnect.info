<!--
  PaymentChargeForm — the one form for a one-off charge (plan §2.3: one form
  component per resource, in AppBottomSheet). "Who" at the top is One
  Household, or Several Homes: the same charge to every home or the chosen
  ones (POST /api/org/money/charges/bulk, docs/spec-payments-desk.md §6.1),
  which the Treasurer may post too (`canSeveral`; one household is `canOne`,
  admin or the Treasurer). Several Homes previews first, then posts "N Charges". Turning Recurring on hands over to
  the dues wizard with "One home" chosen (`recurring`; docs/spec-payments-desk.md
  §4.1). For money:bill: the page mounts it for `canBill`, and the routes
  refuse anyone else.

  A charge goes through POST /api/org/money/charges, which checks the fund on
  the server (docs/spec-funds.md Q7). A late fee always lands in Operating, so
  it shows no fund. Collection costs (spec-payments-desk §19.5) are one
  household's only, titled "Collection costs" until retitled. The charge is billed on a home (spec-payments-desk §17.2):
  the member's responsible one is preselected, and a member who has owned one
  must name it.

  Edit is not offered for charges yet; when it is, it opens this form filled in.

  While QuickBooks leads (`quickbooksLeads`; docs/spec-quickbooks.md Decided 6)
  the form makes nothing: the server refuses (409 `quickbooks_leads`) and one
  plain line says why.
-->
<script setup lang="ts">
import type { PaymentRequest, HoaMember } from "#core/types/directus";
import { everOwned, linkedOn, responsibleUnit, type UnitLink } from "#core/shared/money/unit-money";
import { toast } from "vue-sonner";
import { failureReason } from "#core/shared/failure-reason";

const props = withDefaults(defineProps<{
  orgId: string | null;
  members: HoaMember[];
  /** QuickBooks leads this community's invoices: nothing is made here. */
  quickbooksLeads?: boolean;
  /** May charge one household (admin or the Treasurer, money:bill). Default true. */
  canOne?: boolean;
  /** May charge several homes (admin or the Treasurer). */
  canSeveral?: boolean;
}>(), { canOne: true });

const emit = defineEmits<{ saved: []; recurring: [memberId: string]; cancel: [] }>();

const saving = useSaving();
const blank = () => ({
  memberId: "",
  request_type: "monthly_dues" as PaymentRequest["request_type"],
  title: "",
  amount: null as number | null,
  due_date: "",
  description: "",
  fund: "",
  unit: "",
});
const form = ref(blank());
const reset = () => {
  form.value = blank();
  who.value = startWho();
  homeChoice.value = "all";
  picked.value = [];
  search.value = "";
  ownerSplit.value = "primary";
  preview.value = null;
  previewError.value = "";
  runKey.value = crypto.randomUUID();
};

// ── Several homes ────────────────────────────────────────────────────────────
type Who = "one" | "several";
const startWho = (): Who => (props.canOne ? "one" : "several");
const who = ref<Who>(startWho());
const several = computed(() => who.value === "several" && !!props.canSeveral);
/** The Treasurer's one-household charge: collection costs only (§19.5; the route checks). */
const costsOnly = computed(() => !props.canOne && !!props.canSeveral);
const whoItems = [
  { value: "one", label: "One Household" },
  { value: "several", label: "Several Homes" },
];
/** One per opening of the sheet: posting it twice makes nothing new. */
const runKey = ref(crypto.randomUUID());
const homeChoice = ref<"all" | "chosen">("all");
const picked = ref<string[]>([]);
const search = ref("");
const ownerSplit = ref<"primary" | "ownership">("primary");

interface SetupUnit { id: string; label: string; owners: Array<{ memberId: string; name: string; primary: boolean }> }
const owned = ref<SetupUnit[]>([]);
const unitsState = ref<"idle" | "loading" | "failed" | "loaded">("idle");
async function loadUnits() {
  if (!props.orgId || unitsState.value === "loading" || unitsState.value === "loaded") return;
  unitsState.value = "loading";
  try {
    const data = await $fetch<{ units: SetupUnit[] }>("/api/org/money/schedules/setup", { query: { orgId: props.orgId } });
    owned.value = data.units.filter((u) => u.owners.length);
    unitsState.value = "loaded";
  } catch {
    unitsState.value = "failed";
  }
}
watch(several, (on) => on && loadUnits(), { immediate: true });
const matching = computed(() => {
  const q = search.value.trim().toLowerCase();
  return q ? owned.value.filter((u) => `unit ${u.label} ${u.owners.map((o) => o.name).join(" ")}`.toLowerCase().includes(q)) : owned.value;
});
const ownersOf = (u: SetupUnit) => u.owners.map((o) => o.name).join(", ");
const toggleAll = () => {
  picked.value = picked.value.length === owned.value.length ? [] : owned.value.map((u) => u.id);
};
const nonePicked = computed(() => homeChoice.value === "chosen" && !picked.value.length);

interface Preview {
  count: number;
  homes: number;
  totalCents: number;
  fund: { id: string; name: string };
  skipped: string[];
  drafts: Array<{ unitId: string; memberId: string; cents: number; unit: string; member: string }>;
}
const preview = ref<Preview | null>(null);
const previewing = ref(false);
const previewError = ref("");
const usd = (cents: number) => new Intl.NumberFormat("en-US", { style: "currency", currency: "USD" }).format(cents / 100);
const charges = (n: number) => `${n.toLocaleString("en-US")} ${n === 1 ? "charge" : "charges"}`;
const postLabel = computed(() => (preview.value ? `Post ${preview.value.count} ${preview.value.count === 1 ? "Charge" : "Charges"}` : ""));

const bulkBody = (isPreview: boolean) => ({
  orgId: props.orgId,
  runKey: runKey.value,
  units: homeChoice.value === "all" ? "all" : picked.value,
  charge: {
    request_type: form.value.request_type,
    title: form.value.title.trim(),
    amount: form.value.amount,
    due_date: form.value.due_date || null,
    description: form.value.description || null,
    fund: form.value.fund || null,
  },
  co_owner_split: ownerSplit.value,
  ...(isPreview ? { preview: true } : {}),
});

const canPreview = computed(
  () => !props.quickbooksLeads && !!form.value.title.trim() && (form.value.amount || 0) > 0 && !nonePicked.value && unitsState.value !== "loading",
);
// The preview answers these; a change to any of them asks again.
let asked = 0;
watch([form, homeChoice, picked, ownerSplit, who], () => {
  asked++;
  preview.value = null;
  previewError.value = "";
}, { deep: true });
watch(who, (w) => {
  if (w === "several" && ["late_fee", "collection_cost"].includes(String(form.value.request_type))) form.value.request_type = "assessment";
  else if (w === "one" && costsOnly.value) form.value.request_type = "collection_cost";
});

// Collection costs title themselves; a title the admin typed stays (§19.5).
const COSTS_TITLE = "Collection costs";
watch(
  () => form.value.request_type,
  (type) => {
    if (type === "collection_cost" && !form.value.title.trim()) form.value.title = COSTS_TITLE;
    else if (type !== "collection_cost" && form.value.title === COSTS_TITLE) form.value.title = "";
  },
);

async function review() {
  if (!canPreview.value || previewing.value) return;
  previewing.value = true;
  previewError.value = "";
  const mine = asked;
  try {
    const answer = await $fetch<Preview>("/api/org/money/charges/bulk", { method: "POST", body: bulkBody(true) });
    // Changed while it was worked out: this count and total are for the old form.
    if (mine === asked) preview.value = answer;
  } catch (e: any) {
    if (mine === asked) previewError.value = failureReason(e, "Could not work out the charges.");
  } finally {
    previewing.value = false;
  }
}

const { confirm } = useConfirm();
async function postSeveral() {
  const p = preview.value;
  if (!p || saving.active.value) return;
  const ok = await confirm({
    title: `Post ${charges(p.count)}?`,
    body: `${usd(p.totalCents)} in all, into ${p.fund.name}. Each owner is told.`,
    confirmLabel: postLabel.value,
  });
  if (!ok) return;
  await saving.run(async () => {
    try {
      const res = await $fetch<{ created: number }>("/api/org/money/charges/bulk", { method: "POST", body: bulkBody(false) });
      toast.success(res.created ? `${charges(res.created)} posted` : "Those charges were already posted");
      emit("saved");
      reset();
    } catch (e: any) {
      console.error("Failed to post charges:", e);
      toast.error(failureReason(e, "Failed to post the charges"));
    }
  });
}

// ── The member's homes ───────────────────────────────────────────────────────
const { list: listLinks } = useDirectusItems("hoa_member_units");
const links = ref<Array<UnitLink & { unit_id?: { id: string; unit_number?: string | null } | null }>>([]);
const homesLoading = ref(false);
const today = () => new Date().toLocaleDateString("en-CA");
const lockNote = useLockNotice(() => props.orgId, () => form.value.due_date);
watch(
  () => form.value.memberId,
  async (memberId) => {
    links.value = [];
    form.value.unit = "";
    if (!memberId) return;
    homesLoading.value = true;
    try {
      const rows = (await listLinks({
        fields: ["member_id", "start_date", "end_date", "is_primary_unit", "member_type", "status", "unit_id.id", "unit_id.unit_number"],
        filter: { member_id: { _eq: memberId } },
        limit: -1,
      } as any)) as unknown as typeof links.value;
      if (form.value.memberId !== memberId) return;
      links.value = rows ?? [];
      form.value.unit = responsibleUnit(links.value, memberId, today()) ?? "";
    } catch {
      // No read of unit links: the server still asks for the home where one is needed.
    } finally {
      if (form.value.memberId === memberId) homesLoading.value = false;
    }
  },
);
const homes = computed(() => {
  const by = new Map<string, { id: string; label: string; current: boolean }>();
  for (const l of links.value) {
    const u = l.unit_id;
    if (!u?.id) continue;
    const current = linkedOn(l, today()) || !!by.get(u.id)?.current;
    by.set(u.id, { id: u.id, label: u.unit_number ? `Unit ${u.unit_number}` : "A home", current });
  }
  return [...by.values()].sort((a, b) => a.label.localeCompare(b.label, undefined, { numeric: true }));
});
const needsHome = computed(() => everOwned(links.value, form.value.memberId));

const canSave = computed(
  () =>
    !props.quickbooksLeads &&
    !!form.value.memberId &&
    !homesLoading.value &&
    (!needsHome.value || !!form.value.unit) &&
    !!form.value.title.trim() &&
    (form.value.amount || 0) > 0,
);

const startRecurring = (on: boolean) => {
  if (!on || props.quickbooksLeads) return;
  const { memberId } = form.value;
  reset();
  emit("recurring", memberId);
};

const save = async () => {
  if (several.value) return preview.value ? postSeveral() : review();
  if (!canSave.value || !props.orgId) return;
  await saving.run(async () => {
    try {
      await $fetch("/api/org/money/charges", {
        method: "POST",
        body: {
          orgId: props.orgId,
          charge: {
            member: form.value.memberId,
            request_type: form.value.request_type,
            title: form.value.title.trim(),
            amount: form.value.amount,
            due_date: form.value.due_date || null,
            description: form.value.description || null,
            fund: form.value.request_type === "late_fee" ? null : form.value.fund || null,
            unit: form.value.unit || null,
          },
        },
      });
      toast.success("Charge created");
      emit("saved");
      reset();
    } catch (e: any) {
      console.error("Failed to create charge:", e);
      toast.error(failureReason(e, "Failed to create charge"));
    }
  });
};

const cancel = () => {
  reset();
  emit("cancel");
};

const memberName = (m: HoaMember) =>
  [m.first_name, m.last_name].filter(Boolean).join(" ") || m.email || "—";
</script>

<template>
  <!-- A form so the sheet's ⌘↩ and Enter in a field submit it. novalidate: canSave is the check. -->
  <form :ref="saving.root" class="space-y-4" novalidate @submit.prevent="save">
    <p v-if="quickbooksLeads" role="status" class="rounded-xl border p-3 text-sm t-text-muted" data-testid="charge-form-quickbooks-leads">
      QuickBooks leads this community's invoices. Make charges and recurring charges in QuickBooks; they show here after the next sync.
    </p>
    <template v-else>
      <AppSegmentedControl v-if="canSeveral" v-model="who" :items="whoItems" fill label="Who" data-testid="charge-who" />
      <label v-if="!several && !costsOnly" class="flex items-center justify-end gap-2 text-sm t-text-muted">
        Recurring
        <AppSwitch :model-value="false" aria-label="Recurring" @update:model-value="startRecurring" />
      </label>
    </template>

    <div v-if="several && !quickbooksLeads" class="space-y-3" data-testid="charge-homes">
      <fieldset class="flex flex-wrap gap-x-5 gap-y-1">
        <legend class="sr-only">Which homes</legend>
        <label class="flex min-h-11 items-center gap-2 text-sm">
          <input v-model="homeChoice" type="radio" value="all" />
          All homes<span v-if="unitsState === 'loaded'" class="t-text-muted tabular-nums">({{ owned.length }})</span>
        </label>
        <label class="flex min-h-11 items-center gap-2 text-sm">
          <input v-model="homeChoice" type="radio" value="chosen" />
          Chosen homes<span v-if="homeChoice === 'chosen'" class="t-text-muted tabular-nums">({{ picked.length }} picked)</span>
        </label>
      </fieldset>
      <p v-if="unitsState === 'failed'" role="alert" class="text-sm text-destructive">The homes could not be loaded. Close this and try again.</p>
      <div v-else-if="homeChoice === 'chosen'" class="space-y-2">
        <div class="flex items-center gap-2">
          <AppInput v-model="search" type="search" placeholder="Search homes" aria-label="Search homes" />
          <AppButton type="button" variant="outline" size="sm" data-testid="charge-homes-all" @click="toggleAll">
            {{ picked.length === owned.length ? "Clear All" : "Select All" }}
          </AppButton>
        </div>
        <ul class="max-h-48 divide-y overflow-y-auto rounded-xl border" :aria-busy="unitsState === 'loading'">
          <li v-for="u in matching" :key="u.id">
            <label class="flex min-h-11 cursor-pointer items-center gap-3 px-3 py-2">
              <input v-model="picked" type="checkbox" :value="u.id" />
              <span class="whitespace-nowrap">Unit {{ u.label }}</span>
              <span class="truncate text-sm t-text-muted">{{ ownersOf(u) }}</span>
            </label>
          </li>
        </ul>
      </div>
      <p v-if="nonePicked" class="text-sm t-text-muted">Pick at least one home.</p>
    </div>

    <div class="grid grid-cols-1 md:grid-cols-2 gap-4">
      <div v-if="!several" class="space-y-1.5">
        <Label>Member</Label>
        <select v-model="form.memberId" class="w-full px-3 py-2 border rounded-md bg-background">
          <option value="" disabled>Select a member…</option>
          <option v-for="m in members" :key="m.id" :value="m.id">{{ memberName(m) }}</option>
        </select>
      </div>

      <div v-if="!several && homes.length" class="space-y-1.5">
        <Label for="charge-home">Home</Label>
        <select id="charge-home" v-model="form.unit" class="w-full px-3 py-2 border rounded-md bg-background" data-testid="charge-home">
          <option value="" :disabled="needsHome">{{ needsHome ? "Select a home…" : "No home" }}</option>
          <option v-for="h in homes" :key="h.id" :value="h.id">{{ h.label }}{{ h.current ? "" : " (former)" }}</option>
        </select>
      </div>

      <div class="space-y-1.5">
        <Label>Type</Label>
        <select v-model="form.request_type" class="w-full px-3 py-2 border rounded-md bg-background">
          <template v-if="several || !costsOnly">
            <option value="monthly_dues">Monthly Dues</option>
            <option value="assessment">Assessment</option>
            <option v-if="!several" value="late_fee">Late Fee</option>
          </template>
          <option v-if="!several" value="collection_cost">Collection costs</option>
          <option v-if="several || !costsOnly" value="other">Other</option>
        </select>
      </div>

      <div v-if="form.request_type !== 'late_fee'" class="space-y-1.5 md:col-span-2">
        <Label>Fund</Label>
        <FundsFundSelect v-model="form.fund" :org-id="orgId" />
      </div>

      <div class="space-y-1.5 md:col-span-2">
        <Label>Title</Label>
        <AppInput v-model="form.title" placeholder="e.g. October Dues" />
      </div>

      <div class="space-y-1.5">
        <Label>{{ several ? "Amount per home" : "Amount" }}</Label>
        <div class="relative">
          <span class="absolute left-3 top-1/2 -translate-y-1/2 t-text-muted">$</span>
          <AppInput v-model.number="form.amount" type="number" min="0" step="0.01" placeholder="0.00" class="pl-7" />
        </div>
      </div>

      <div class="space-y-1.5">
        <Label>Due date</Label>
        <DateInput v-model="form.due_date" />
        <p v-if="lockNote" class="type-meta t-text-muted" data-testid="lock-notice">{{ lockNote }}</p>
      </div>

      <div class="space-y-1.5 md:col-span-2">
        <Label>Description (optional)</Label>
        <AppInput v-model="form.description" :placeholder="form.request_type === 'collection_cost' ? 'Attorney\'s letter, Dec 3' : 'Add a note for the member…'" />
      </div>

      <div v-if="several" class="space-y-1.5 md:col-span-2">
        <Label for="charge-co-owners">When a home has more than one owner</Label>
        <select id="charge-co-owners" v-model="ownerSplit" class="w-full px-3 py-2 border rounded-md bg-background">
          <option value="primary">The primary owner pays</option>
          <option value="ownership">Split by ownership share</option>
        </select>
      </div>
    </div>

    <section v-if="several && preview" class="space-y-2" data-testid="charge-preview" aria-live="polite">
      <p class="type-card tabular-nums" data-testid="charge-preview-total">{{ charges(preview.count) }} · {{ usd(preview.totalCents) }} · {{ preview.fund.name }}</p>
      <p v-if="preview.skipped.length" class="text-sm t-text-muted">
        Left out, no owner: {{ preview.skipped.map((u) => `Unit ${u}`).join(", ") }}.
      </p>
      <ul class="max-h-48 divide-y overflow-y-auto rounded-xl border">
        <li v-for="d in preview.drafts" :key="`${d.unitId}:${d.memberId}`" class="flex items-center gap-3 px-3 py-2 text-sm">
          <span class="whitespace-nowrap">Unit {{ d.unit }}</span>
          <span class="min-w-0 flex-1 truncate t-text-muted">{{ d.member }}</span>
          <span class="tabular-nums">{{ usd(d.cents) }}</span>
        </li>
      </ul>
    </section>
    <p v-if="several && previewError" role="alert" class="text-sm text-destructive">{{ previewError }}</p>

    <div class="flex justify-end gap-2">
      <AppButton type="button" variant="outline" class="rounded-md" @click="cancel">Cancel</AppButton>
      <AppButton v-if="several" type="submit" class="rounded-md" :saving="saving.is()" saving-label="Posting…" :disabled="(preview ? false : !canPreview) || previewing" data-testid="charge-several-submit">
        <Icon v-if="previewing" name="lucide:loader-2" class="w-4 h-4 mr-1.5 animate-spin" />
        {{ preview ? postLabel : "Review Charges" }}
      </AppButton>
      <AppButton v-else type="submit" class="rounded-md" :saving="saving.is()" :disabled="!canSave">
        Create charge
      </AppButton>
    </div>
  </form>
</template>
