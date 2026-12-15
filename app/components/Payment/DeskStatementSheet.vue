<!--
  PaymentDeskStatementSheet — statements for one household or several
  (docs/spec-payments-desk.md §5.5): a period, then Email Statement (confirmed
  with the count) or Download (one PDF, a page group per household). A phone
  downloads one household's only: forty pages on a phone help no one.
-->
<script setup lang="ts">
import { toast } from "vue-sonner";
import { householdWords } from "#core/shared/money/who-paid";
import type { DeskHousehold } from "#core/shared/money/desk";
import { usePhoneLayout } from "#core/app/composables/usePhoneLayout";
import { failureReason } from "#core/shared/failure-reason";

const props = defineProps<{
  orgId: string | null;
  households: readonly DeskHousehold[];
}>();
const open = defineModel<boolean>("open", { default: false });
const emit = defineEmits<{ sent: [count: number] }>();

const { confirm } = useConfirm();
const phone = usePhoneLayout();

const today = () => new Date().toLocaleDateString("en-CA");
const from = ref(`${new Date().getFullYear()}-01-01`);
const to = ref(today());
const saving = useSaving();
const progress = ref("");
const problem = ref<string | null>(null);
/** One per opening: the server sends each household one statement under it (4.12), however often Send is pressed. */
const requestKey = ref(crypto.randomUUID());
watch(open, (isOpen) => {
  if (!isOpen) return;
  requestKey.value = crypto.randomUUID();
  problem.value = null;
  progress.value = "";
});

const memberIds = computed(() => [...new Set(props.households.map((h) => h.memberId).filter((id): id is string => !!id))]);
const badRange = computed(() => !from.value || !to.value || from.value > to.value);
const title = computed(() => (props.households.length === 1 ? `Statement for ${props.households[0]!.name}` : `Statements for ${householdWords(memberIds.value.length)}`));
/** The server draws at most 200 into one file. */
const canDownload = computed(() => (!phone.value || memberIds.value.length === 1) && memberIds.value.length <= 200);

function download() {
  if (badRange.value || !props.orgId) return;
  const q = new URLSearchParams({ orgId: props.orgId, from: from.value, to: to.value, memberIds: memberIds.value.join(",") });
  window.open(`/api/org/money/statements/batch.pdf?${q}`, "_blank", "noopener");
}

async function send() {
  if (saving.active.value || badRange.value || !props.orgId || !memberIds.value.length) return;
  const n = memberIds.value.length;
  if (
    !(await confirm({
      title: `Email statements to ${householdWords(n)}?`,
      body: "Each household gets one email with its statement attached. It can't be unsent.",
      confirmLabel: "Send Statements",
    }))
  )
    return;
  await saving.run(async () => {
    problem.value = null;
    let remaining = memberIds.value;
    let sent = 0;
    let left = 0;
    let already = 0;
    try {
      // The server sends a bounded number each time and hands back the rest.
      while (remaining.length) {
        if (n > 50) progress.value = `Sending ${n} statements. Keep this open: ${n - remaining.length} done.`;
        const res = await $fetch<{ sent: number; failed: number; skipped: { noEmail: number; notFound: number; alreadySent?: number }; remaining: string[] }>(
          "/api/org/money/statements/send",
          { method: "POST", body: { orgId: props.orgId, memberIds: remaining, from: from.value, to: to.value, requestKey: requestKey.value } },
        );
        sent += res.sent;
        left += res.failed + res.skipped.noEmail + res.skipped.notFound;
        already += res.skipped.alreadySent ?? 0;
        remaining = res.remaining;
      }
      if (!sent && !already) throw new Error("No statement was sent: check that these households have an email address.");
      toast.success(`Statements sent to ${householdWords(sent + already)}${left ? ` · ${left} not sent` : ""}`);
      open.value = false;
      emit("sent", sent);
    } catch (e: any) {
      problem.value = `${sent ? `${sent} sent. ` : ""}${failureReason(e, "The statements didn't send.")}`;
    } finally {
      progress.value = "";
    }
  });
}
</script>

<template>
  <AppBottomSheet v-model:open="open" :title="title" :detents="['medium', 'large']">
    <form :ref="saving.root" class="space-y-4" novalidate data-testid="desk-statement-sheet" @submit.prevent="send">
      <div class="space-y-1.5">
        <Label for="desk-statement-from" class="type-label t-text-muted">From</Label>
        <DateInput id="desk-statement-from" v-model="from" />
      </div>
      <div class="space-y-1.5">
        <Label for="desk-statement-to" class="type-label t-text-muted">To</Label>
        <DateInput id="desk-statement-to" v-model="to" />
      </div>
      <p v-if="from && to && from > to" class="text-sm text-destructive">The first day is after the last.</p>
      <p v-if="progress" role="status" class="type-meta t-text-muted">{{ progress }}</p>
      <p v-if="problem" role="alert" class="text-sm text-destructive" data-testid="desk-statement-problem">{{ problem }}</p>
      <div class="flex flex-wrap justify-end gap-2">
        <AppButton v-if="canDownload" type="button" variant="outline" :disabled="badRange" data-testid="desk-statement-download" @click="download">
          Download
        </AppButton>
        <AppButton type="submit" :saving="saving.is()" saving-label="Sending…" :disabled="badRange" data-testid="desk-statement-send">
          Email {{ households.length === 1 ? "Statement" : "Statements" }}
        </AppButton>
      </div>
    </form>
  </AppBottomSheet>
</template>
