<!--
  UnitsEndOwnershipSheet — End Ownership (docs/spec-payments-desk.md §17.3):
  the seller's last day, what stays billed to them, then End Ownership. The
  link is kept with its end date; no charge or payment is touched. Whether the
  buyer owes what is left is the board's call. Admins only (the route checks).
-->
<script setup lang="ts">
import { toast } from "vue-sonner";
import { stateCode } from "#core/shared/billing/surcharge-rules";
import type { UnitMoney } from "#core/shared/money/unit-money";
import { formatBalance } from "#core/shared/units/unit-tiles";
import { failureReason } from "#core/shared/failure-reason";

const props = defineProps<{ orgId: string; unitId: string; unitLabel: string; owner: { assignmentId: string; memberId: string; name: string } | null }>();
const open = defineModel<boolean>("open", { default: false });
const emit = defineEmits<{ done: [] }>();

const today = () => new Date().toLocaleDateString("en-CA");
const endDate = ref(today());
const facts = ref<(UnitMoney & { state?: string | null }) | null>(null);
const factsFailed = ref(false);
const saving = useSaving();
const problem = ref("");
let clientKey = "";

watch(
  open,
  async (isOpen) => {
    if (!isOpen) return;
    clientKey = crypto.randomUUID();
    endDate.value = today();
    facts.value = null;
    factsFailed.value = false;
    problem.value = "";
    try {
      facts.value = await $fetch(`/api/org/units/${props.unitId}/money`, { query: { orgId: props.orgId, member: props.owner?.memberId } });
    } catch {
      factsFailed.value = true;
    }
  },
  { immediate: true },
);

const owed = computed(() => facts.value?.open.find((r) => r.memberId === props.owner?.memberId)?.owedCents ?? 0);
const firstName = computed(() => props.owner?.name.split(" ")[0] ?? "them");
const florida = computed(() => stateCode(facts.value?.state) === "FL");

async function end() {
  const owner = props.owner;
  if (!owner || !endDate.value) return;
  await saving.run(async () => {
    problem.value = "";
    try {
      await $fetch("/api/hoa/member-units/end", {
        method: "POST",
        body: { orgId: props.orgId, assignmentId: owner.assignmentId, endDate: endDate.value, clientKey },
      });
      toast.success(`${owner.name}'s ownership ended`);
      open.value = false;
      emit("done");
    } catch (e: any) {
      problem.value = failureReason(e, "That didn't go through. Try again.");
    }
  });
}
</script>

<template>
  <AppBottomSheet v-model:open="open" title="End ownership" :detents="['medium', 'large']">
    <form v-if="owner" :ref="saving.root" class="space-y-4" novalidate data-testid="end-ownership-sheet" @submit.prevent="end">
      <div class="space-y-1.5">
        <Label for="end-ownership-day" class="type-label t-text-muted">Last day as owner</Label>
        <DateInput id="end-ownership-day" v-model="endDate" />
      </div>
      <div class="space-y-2 text-sm t-text">
        <p v-if="facts && owed > 0" data-testid="end-ownership-owed">
          {{ owner.name }} owes {{ formatBalance(owed / 100) }} on {{ unitLabel }}. It stays billed to {{ firstName }}.
        </p>
        <p v-else-if="facts" data-testid="end-ownership-owed">{{ owner.name }} owes nothing on {{ unitLabel }}.</p>
        <p v-else-if="factsFailed" class="t-text-muted">What {{ firstName }} owes couldn't be read. Nothing billed to them changes.</p>
        <p v-else class="t-text-muted" role="status">Reading what {{ firstName }} owes…</p>
        <p class="t-text-muted">Whether the new owner pays it is the board's decision, by your governing documents and state law.</p>
        <p v-if="florida" class="t-text-muted" data-testid="end-ownership-florida">
          Florida law makes a new owner liable with the previous owner for assessments that came due before the sale (§ 718.116(1)(a) for
          condominiums, § 720.3085(2)(b) for homeowners' associations).
        </p>
      </div>
      <p v-if="problem" role="alert" class="text-sm text-destructive">{{ problem }}</p>
      <div class="flex justify-end gap-2">
        <AppButton type="button" variant="outline" @click="open = false">Cancel</AppButton>
        <AppButton type="submit" variant="destructive" :saving="saving.is()" :disabled="!endDate" data-testid="end-ownership-confirm">
          End Ownership
        </AppButton>
      </div>
    </form>
  </AppBottomSheet>
</template>
