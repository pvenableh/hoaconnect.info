<!--
  YearClose — Close Year and Reopen Year (docs/spec-past-books.md §9, §14.3,
  package PB.7). Closing asks the server what keeps the year open (a statement
  that does not add up, rows not labelled, an adjustment waiting for the board)
  and names it; a closed year is read only. Only an admin reopens, with a
  reason that goes on the record.
-->
<script setup lang="ts">
import { toast } from "vue-sonner";
import { errorOf } from "~/components/Bank/bank";
import type { IntoBooksAnswer } from "./past-years";

const props = defineProps<{ orgId: string; year: number; closed: boolean; canClose: boolean; isAdmin: boolean; /** "January to March 2027", while owners see any of it. */ sharedSpan?: string | null; /** The year read again; the button waits for it. */ reread: () => Promise<unknown> }>();
const { confirm, alert, prompt } = useConfirm();
const saving = useSaving();

async function close() {
  const a = await saving.run("check", () =>
    $fetch<IntoBooksAnswer>(`/api/org/past-books/years/${props.year}/books`, { query: { orgId: props.orgId } }).catch((e) => void toast.error(errorOf(e))),
  );
  if (!a) return;
  if (a.closeProblems.length) {
    await alert({ title: `${props.year} is not ready to close`, body: a.closeProblems.map((p) => p.message).join(" ") });
    return;
  }
  if (!(await confirm({ title: `Close ${props.year}?`, body: "Its labels, rates and figures become read only. An admin can reopen it. Closing does not share the year.", confirmLabel: "Close Year" }))) return;
  await saving.run(async () => {
    try {
      await $fetch(`/api/org/past-books/years/${props.year}/close`, { method: "POST", body: { orgId: props.orgId } });
      toast.success(`${props.year} closed`);
      await props.reread();
    } catch (e) {
      toast.error(errorOf(e));
    }
  });
}

async function reopen() {
  const reason = await prompt({
    title: `Reopen ${props.year}?`,
    body: ["Adjustments already posted from it stay as they are.", props.sharedSpan ? `Owners still see ${props.sharedSpan}. Rows already labelled in those months stay read only until you shorten the sharing.` : ""].filter(Boolean).join(" "),
    label: "Why (it goes on the record)",
    multiline: true,
    required: true,
    maxLength: 2000,
    confirmLabel: "Reopen Year",
    // Written before the dialog closes, so a refusal keeps the reason.
    save: async (why) => {
      await $fetch(`/api/org/past-books/years/${props.year}/reopen`, { method: "POST", body: { orgId: props.orgId, reason: why } });
      await props.reread();
    },
  });
  if (reason != null) toast.success(`${props.year} reopened`);
}
</script>

<template>
  <AppButton v-if="!closed && canClose" size="sm" variant="ghost" :saving="saving.is('check') || saving.is()" :saving-label="saving.is('check') ? 'Checking…' : undefined" data-testid="close-year" @click="close">Close Year</AppButton>
  <AppButton v-else-if="closed && isAdmin" size="sm" variant="ghost" data-testid="reopen-year" @click="reopen">Reopen Year</AppButton>
</template>
