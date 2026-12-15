<!--
  FinanceApprovalCarryOut — an approved credit or refund that did not go
  through, with Retry for an admin (docs/spec-payments-desk.md §6.4, D-30).
  Shows nothing otherwise. The retry route keeps the same guards.
-->
<script setup lang="ts">
import { toast } from "vue-sonner";
import { failureReason } from "#core/shared/failure-reason";

const props = defineProps<{ approval: { id: string; state: string; subject: any }; orgId: string | null }>();
const emit = defineEmits<{ retried: [] }>();

const { isAdminOfCurrentDomain: isAdmin } = useCurrentDomainAccess();

const failure = computed(() => {
  const s = props.approval.subject;
  if (props.approval.state !== "approved" || (s?.type !== "refund" && s?.type !== "credit")) return null;
  return s.execution?.error && !s.execution.executedAt ? { kind: s.type as "refund" | "credit", error: s.execution.error as string } : null;
});

const saving = useSaving();
async function retry() {
  await saving.run(async () => {
    try {
      await $fetch(`/api/org/money/approvals/${props.approval.id}/retry`, { method: "POST", body: { orgId: props.orgId } });
      toast.success(failure.value?.kind === "credit" ? "Credit added" : "Refund sent");
    } catch (e: any) {
      toast.error(failureReason(e, "It did not go through"));
    } finally {
      emit("retried");
    }
  });
}
</script>

<template>
  <div v-if="failure" role="alert" class="space-y-2 rounded-xl border border-destructive/40 p-3" data-testid="approval-failed">
    <p class="text-sm t-text">The {{ failure.kind }} did not go through: {{ failure.error }}</p>
    <AppButton v-if="isAdmin" variant="outline" class="min-h-11" :saving="saving.is()" saving-label="Sending…" data-testid="approval-retry" @click="retry">
      {{ failure.kind === "credit" ? "Retry Credit" : "Retry Refund" }}
    </AppButton>
  </div>
</template>
