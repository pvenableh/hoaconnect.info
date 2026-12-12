<!--
  PaymentStatementSheet — a statement for a period (docs/spec-payments-owner.md
  §5.4): From, To, Unit and Fund when there are several, Download Statement.
  The PDF is drawn in the browser from My account's lines (D-11).
-->
<script setup lang="ts">
import { toast } from "vue-sonner";
import type { AccountOption } from "#core/shared/money/my-account";

const props = defineProps<{
  open: boolean;
  orgId?: string | null;
  orgName?: string | null;
  units: AccountOption[];
  funds: Array<{ id: string; name: string }>;
  /** The owner being managed, when one is. */
  payer?: string;
}>();
const emit = defineEmits<{ close: [] }>();

const ALL = "all";
const today = () => new Date().toLocaleDateString("en-CA");
const from = ref(`${new Date().getFullYear()}-01-01`);
const to = ref(today());
const unit = ref(ALL);
const fund = ref(ALL);
watch(
  () => props.payer,
  () => {
    unit.value = ALL;
    fund.value = ALL;
  },
);

const { downloadMine, busy } = useStatementPdf(toRef(props, "orgId"), toRef(props, "orgName"));
const badRange = computed(() => !!from.value && !!to.value && from.value > to.value);

async function save() {
  try {
    await downloadMine({
      ...(from.value ? { from: from.value } : {}),
      ...(to.value ? { to: to.value } : {}),
      ...(unit.value !== ALL ? { unitId: unit.value } : {}),
      ...(fund.value !== ALL ? { fundId: fund.value } : {}),
      ...(props.payer ? { payer: props.payer } : {}),
    });
    emit("close");
  } catch (e) {
    const x = e as { data?: { message?: string }; message?: string };
    toast.error(x?.data?.message || x?.message || "The statement could not be made.");
  }
}
</script>

<template>
  <AppBottomSheet :open="open" title="Statement for a Period" :detents="['large']" :confirm-discard="false" @update:open="(v: boolean) => !v && emit('close')">
    <div class="space-y-4 py-2" data-testid="statement-sheet">
      <div class="space-y-1.5">
        <Label for="statement-from" class="type-label t-text-muted">From</Label>
        <DateInput id="statement-from" v-model="from" />
      </div>
      <div class="space-y-1.5">
        <Label for="statement-to" class="type-label t-text-muted">To</Label>
        <DateInput id="statement-to" v-model="to" />
      </div>
      <p v-if="badRange" class="text-sm text-destructive">The first day is after the last.</p>
      <div v-if="units.length > 1" class="space-y-1.5">
        <Label for="statement-unit" class="type-label t-text-muted">Unit</Label>
        <Select v-model="unit">
          <AppSelectTrigger id="statement-unit"><SelectValue /></AppSelectTrigger>
          <AppSelectContent>
            <SelectItem :value="ALL">All units</SelectItem>
            <SelectItem v-for="u in units" :key="u.id" :value="u.id">{{ u.label }}</SelectItem>
          </AppSelectContent>
        </Select>
      </div>
      <div v-if="funds.length > 1" class="space-y-1.5">
        <Label for="statement-fund" class="type-label t-text-muted">Fund</Label>
        <Select v-model="fund">
          <AppSelectTrigger id="statement-fund"><SelectValue /></AppSelectTrigger>
          <AppSelectContent>
            <SelectItem :value="ALL">All funds</SelectItem>
            <SelectItem v-for="f in funds" :key="f.id" :value="f.id">{{ f.name }}</SelectItem>
          </AppSelectContent>
        </Select>
      </div>
    </div>
    <template #footer>
      <AppButton :disabled="busy || badRange" data-testid="statement-download" @click="save">
        {{ busy ? "Making statement…" : "Download Statement" }}
      </AppButton>
    </template>
  </AppBottomSheet>
</template>
