<!--
  FundSheet — open a fund, or change one (docs/spec-funds.md §4, Q8: admins).
  Create sends POST /api/org/funds, edit PATCH /api/org/funds/[id]; the kind is
  chosen once and never changes, and Operating is made by the system. The
  opening balance and its "as of" date live here (they left Payment settings):
  rows dated before the date are inside the balance. "Class name in your books"
  names the fund in the bookkeeper's pack (docs/spec-payments-desk.md §20.2). A bottom sheet wrapping
  AppBottomSheet; nothing under app/components/ui is touched.
-->
<script setup lang="ts">
import { toast } from "vue-sonner";
import { failureReason } from "#core/shared/failure-reason";

export interface FundRecord {
  id: string;
  name: string;
  kind: string;
  status: string;
  purpose?: string | null;
  target_amount?: number | null;
  owner_visible?: boolean;
  opening_balance?: number;
  opening_balance_date?: string | null;
  accounting_class?: string | null;
}

const props = defineProps<{ orgId: string; fund: FundRecord | null }>();
const open = defineModel<boolean>("open", { default: false });
const emit = defineEmits<{ saved: [] }>();

const KINDS = [
  { value: "reserve", label: "Reserve" },
  { value: "special_assessment", label: "Special assessment" },
  { value: "other", label: "Other" },
];

const editing = computed(() => !!props.fund);
const isOperating = computed(() => props.fund?.kind === "operating");
const saving = useSaving();
const error = ref("");

const blank = () => ({
  name: "",
  kind: "reserve",
  purpose: "",
  target: null as number | null,
  ownerVisible: true,
  opening: null as number | null,
  openingDate: "",
  accountingClass: "",
});
const form = ref(blank());
// Reserve tags (docs/plan-payment-options.md §3.7), on a reserve fund already made.
const { rules, reload } = useFundRules(() => props.orgId);
const ruleRow = computed(() => rules.value.funds.find((f) => f.id === props.fund?.id));
const tagged = computed(() => rules.value.on && props.fund?.kind === "reserve");
const tags = ref({ sirs: false, shared: false });
watch(
  [ruleRow, open],
  () => (tags.value = { sirs: !!ruleRow.value?.sirs, shared: !!ruleRow.value?.shares_operating_account }),
  { immediate: true }
);
watch(open, (isOpen) => isOpen && void reload());

watch(
  () => [open.value, props.fund] as const,
  ([isOpen]) => {
    if (!isOpen) return;
    error.value = "";
    const f = props.fund;
    form.value = f
      ? {
          name: f.name,
          kind: f.kind,
          purpose: f.purpose ?? "",
          target: f.target_amount ?? null,
          ownerVisible: f.owner_visible !== false,
          opening: f.opening_balance ?? 0,
          openingDate: f.opening_balance_date ? String(f.opening_balance_date).slice(0, 10) : "",
          accountingClass: f.accounting_class ?? "",
        }
      : blank();
  },
  { immediate: true }
);

const canSave = computed(() => !!form.value.name.trim());

async function save() {
  if (!canSave.value) return;
  await saving.run(async () => {
    error.value = "";
    const f = form.value;
    const opening = { opening_balance: Number(f.opening) || 0, opening_balance_date: f.openingDate || null };
    const was = props.fund;
    // An unchanged opening is not sent: once the books are open the server refuses any opening field.
    const openingChanged = !was || opening.opening_balance !== (Number(was.opening_balance) || 0) || opening.opening_balance_date !== (was.opening_balance_date ? String(was.opening_balance_date).slice(0, 10) : null);
    const fields = {
      name: f.name.trim(),
      purpose: f.purpose.trim() || null,
      target_amount: f.target === null || (f.target as unknown) === "" ? null : Number(f.target),
      owner_visible: f.ownerVisible,
      accounting_class: f.accountingClass.trim() || null,
      ...(openingChanged ? opening : {}),
    };
    try {
      if (props.fund) {
        const reserveTags = tagged.value
          ? { shares_operating_account: tags.value.shared, ...(rules.value.law === "fl_718" ? { sirs: tags.value.sirs } : {}) }
          : {};
        await $fetch(`/api/org/funds/${props.fund.id}`, { method: "PATCH", body: { orgId: props.orgId, fund: { ...fields, ...reserveTags } } });
        toast.success("Fund saved");
      } else {
        await $fetch("/api/org/funds", { method: "POST", body: { orgId: props.orgId, fund: { ...fields, kind: f.kind } } });
        toast.success("Fund opened");
      }
      open.value = false;
      emit("saved");
    } catch (e: any) {
      error.value = failureReason(e, "That didn't save.");
    }
  });
}
</script>

<template>
  <AppBottomSheet v-model:open="open" :title="editing ? `Edit ${fund?.name}` : 'Open a fund'" size="md">
    <form :ref="saving.root" class="space-y-4" novalidate data-testid="fund-sheet" @submit.prevent="save">
      <div class="space-y-1.5">
        <Label for="fund-name">Name</Label>
        <AppInput id="fund-name" v-model="form.name" maxlength="80" placeholder="e.g. Roof Reserve" />
      </div>

      <div v-if="!editing" class="space-y-1.5">
        <Label for="fund-kind">Kind</Label>
        <select id="fund-kind" v-model="form.kind" class="w-full px-3 py-2 border rounded-md bg-background">
          <option v-for="k in KINDS" :key="k.value" :value="k.value">{{ k.label }}</option>
        </select>
      </div>

      <div class="space-y-1.5">
        <Label for="fund-purpose">What it is for</Label>
        <AppInput id="fund-purpose" v-model="form.purpose" maxlength="500" placeholder="One sentence owners will read" />
      </div>

      <div class="grid gap-4 sm:grid-cols-2">
        <div class="space-y-1.5">
          <Label for="fund-opening">Opening balance</Label>
          <div class="flex items-center gap-1.5">
            <span class="t-text-muted">$</span>
            <AppInput id="fund-opening" v-model.number="form.opening" type="number" step="0.01" placeholder="0.00" class="flex-1" />
          </div>
          <p class="text-xs t-text-muted">Cash in this fund when books started here. May be negative.</p>
        </div>
        <div class="space-y-1.5">
          <Label for="fund-opening-date">As of</Label>
          <DateInput id="fund-opening-date" v-model="form.openingDate" />
          <p class="text-xs t-text-muted">Rows dated before this are already inside the balance.</p>
        </div>
      </div>

      <div v-if="!isOperating" class="space-y-1.5">
        <Label for="fund-target">Target (optional)</Label>
        <div class="flex items-center gap-1.5">
          <span class="t-text-muted">$</span>
          <AppInput id="fund-target" v-model.number="form.target" type="number" min="0" step="0.01" placeholder="Reserve goal or assessment total" class="flex-1" />
        </div>
      </div>

      <div class="space-y-1.5">
        <Label for="fund-class">Class name in your books</Label>
        <AppInput id="fund-class" v-model="form.accountingClass" maxlength="100" :placeholder="form.name.trim() || 'Reserve'" data-testid="fund-class" />
        <p class="text-xs t-text-muted">The class or location your bookkeeper uses for this fund. Blank uses the fund's name in the bookkeeper's pack.</p>
      </div>

      <label class="flex items-center justify-between gap-3 text-sm">
        <span>
          <span class="font-medium t-text">Owners can see this fund</span>
          <span class="block text-xs t-text-muted">Its balance and target show on the owners' payments page.</span>
        </span>
        <AppSwitch v-model="form.ownerVisible" />
      </label>

      <template v-if="tagged">
        <label v-if="rules.law === 'fl_718'" class="flex items-center justify-between gap-3 text-sm">
          <span>
            <span class="font-medium t-text">Structural-integrity reserve</span>
            <span class="block text-xs t-text-muted">Its money can't be moved to any other use (718.112(2)(f)).</span>
          </span>
          <AppSwitch v-model="tags.sirs" />
        </label>
        <label class="flex items-center justify-between gap-3 text-sm">
          <span>
            <span class="font-medium t-text">Kept in the operating account</span>
            <span class="block text-xs t-text-muted">You are warned if that account holds less than this reserve.</span>
          </span>
          <AppSwitch v-model="tags.shared" />
        </label>
      </template>

      <p v-if="error" role="alert" class="text-sm text-destructive" data-testid="fund-sheet-error">{{ error }}</p>

      <div class="flex justify-end gap-2">
        <AppButton type="button" variant="outline" class="rounded-md" @click="open = false">Cancel</AppButton>
        <AppButton type="submit" class="rounded-md" :saving="saving.is()" :disabled="!canSave">
          {{ editing ? "Save" : "Open fund" }}
        </AppButton>
      </div>
    </form>
  </AppBottomSheet>
</template>
