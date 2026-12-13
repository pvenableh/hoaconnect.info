<!--
  PaymentDeskAskSheet — a manager's Ask to Waive or Move, from the household
  sheet of their Who Owes desk (plan-payments-easy 4.15). The board's own form
  is ChargeCorrectionSheet, which reads the Charges list and the member
  directory; a manager has neither, so the households come from
  GET /api/org/receivables/people. Both routes open an approval the board
  decides: nothing changes until then.
-->
<script setup lang="ts">
import { toast } from "vue-sonner";
import { dollars } from "#core/shared/money/who-paid";

const props = defineProps<{
  open: boolean;
  orgId: string | null;
  mode: "waive" | "move";
  charge: { id: string; title: string; who: string; owed: number; memberId: string | null } | null;
}>();
const emit = defineEmits<{ "update:open": [value: boolean]; asked: [] }>();

const form = ref({ part: "all" as "all" | "part", amount: null as number | null, member: "", reason: "" });
const households = ref<Array<{ id: string; name: string }>>([]);
const saving = ref(false);

watch(
  () => [props.open, props.charge?.id, props.mode] as const,
  async ([open]) => {
    if (!open || !props.charge) return;
    form.value = { part: "all", amount: null, member: "", reason: "" };
    if (props.mode !== "move" || !props.orgId) return;
    const own = props.charge.memberId;
    try {
      const res = await $fetch<{ households: Array<{ id: string; name: string }> }>("/api/org/receivables/people", { query: { orgId: props.orgId } });
      households.value = res.households.filter((h) => h.id !== own);
    } catch {
      households.value = [];
      toast.error("Could not load the households. Try again.");
    }
  },
  { immediate: true },
);

const canSend = computed(() => {
  const f = form.value;
  if (!props.charge || !f.reason.trim()) return false;
  if (props.mode === "move") return !!f.member;
  return f.part === "all" || ((f.amount ?? 0) > 0 && (f.amount ?? 0) < props.charge.owed);
});

async function send() {
  const c = props.charge;
  if (!c || !props.orgId || !canSend.value || saving.value) return;
  const f = form.value;
  saving.value = true;
  try {
    await $fetch(`/api/org/money/charges/${c.id}/${props.mode}`, {
      method: "POST",
      body: {
        orgId: props.orgId,
        reason: f.reason.trim(),
        ...(props.mode === "move" ? { member: f.member } : f.part === "part" ? { amount: f.amount } : {}),
      },
    });
    toast.success("Sent to the board for approval");
    emit("asked");
    emit("update:open", false);
  } catch (e: any) {
    toast.error(e?.data?.message || "That didn't go through. Try again.");
  } finally {
    saving.value = false;
  }
}
</script>

<template>
  <AppBottomSheet :open="open" :title="mode === 'move' ? 'Move to another household' : 'Ask to waive'" size="md" :persistent="saving" @update:open="emit('update:open', $event)">
    <form v-if="charge" id="desk-ask-form" class="space-y-4 p-1" novalidate data-testid="desk-ask-form" @submit.prevent="send">
      <p class="text-sm t-text-muted">{{ charge.title }} · {{ charge.who }} · {{ dollars(charge.owed) }} owed</p>

      <template v-if="mode === 'waive'">
        <div class="space-y-2" role="radiogroup" aria-label="How much to waive">
          <label class="flex items-start gap-3">
            <input v-model="form.part" type="radio" name="desk-waive" value="all" class="mt-1" />
            <span class="t-text">All that's owed, with its late fees</span>
          </label>
          <label class="flex items-start gap-3">
            <input v-model="form.part" type="radio" name="desk-waive" value="part" class="mt-1" />
            <span class="t-text">Part of it</span>
          </label>
        </div>
        <div v-if="form.part === 'part'" class="space-y-1.5">
          <Label for="desk-waive-amount">Amount to waive</Label>
          <div class="relative">
            <span class="absolute left-3 top-1/2 -translate-y-1/2 t-text-muted">$</span>
            <AppInput id="desk-waive-amount" v-model.number="form.amount" type="number" inputmode="decimal" min="0.01" :max="charge.owed" step="0.01" class="pl-7" />
          </div>
          <p class="type-meta t-text-muted">Less than {{ dollars(charge.owed) }}. Its late fees stay owed.</p>
        </div>
      </template>

      <div v-else class="space-y-1.5">
        <Label for="desk-move-member">The household it belongs to</Label>
        <Select v-model="form.member">
          <AppSelectTrigger id="desk-move-member" class="w-full">
            <SelectValue placeholder="Choose a household…" />
          </AppSelectTrigger>
          <AppSelectContent>
            <SelectItem v-for="h in households" :key="h.id" :value="h.id">{{ h.name }}</SelectItem>
          </AppSelectContent>
        </Select>
        <p class="type-meta t-text-muted">Any late fees on it are canceled when it moves.</p>
      </div>

      <div class="space-y-1.5">
        <Label for="desk-ask-reason">Why</Label>
        <AppTextarea id="desk-ask-reason" v-model="form.reason" rows="3" maxlength="1000" />
        <p class="type-meta t-text-muted">The board approves it. Nothing changes until then.</p>
      </div>
    </form>
    <template #footer>
      <AppButton type="button" variant="outline" :disabled="saving" @click="emit('update:open', false)">Cancel</AppButton>
      <AppButton type="submit" form="desk-ask-form" :disabled="!canSend || saving" data-testid="desk-ask-submit">
        <Icon v-if="saving" name="lucide:loader-2" class="w-4 h-4 mr-1.5 animate-spin" />
        {{ mode === "move" ? "Ask to Move" : "Ask to Waive" }}
      </AppButton>
    </template>
  </AppBottomSheet>
</template>
