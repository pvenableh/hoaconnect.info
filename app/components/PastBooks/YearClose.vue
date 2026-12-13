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

const props = defineProps<{ orgId: string; year: number; closed: boolean; canClose: boolean; isAdmin: boolean }>();
const emit = defineEmits<{ changed: [] }>();
const { confirm, alert, prompt } = useConfirm();
const busy = ref(false);

async function close() {
  if (busy.value) return;
  busy.value = true;
  try {
    const a = await $fetch<IntoBooksAnswer>(`/api/org/past-books/years/${props.year}/books`, { query: { orgId: props.orgId } });
    if (a.closeProblems.length) {
      await alert({ title: `${props.year} is not ready to close`, body: a.closeProblems.map((p) => p.message).join(" ") });
      return;
    }
    if (!(await confirm({ title: `Close ${props.year}?`, body: "Its labels, rates and figures become read only. An admin can reopen it.", confirmLabel: "Close Year" }))) return;
    await $fetch(`/api/org/past-books/years/${props.year}/close`, { method: "POST", body: { orgId: props.orgId } });
    toast.success(`${props.year} closed`);
    emit("changed");
  } catch (e) {
    toast.error(errorOf(e));
  } finally {
    busy.value = false;
  }
}

async function reopen() {
  if (busy.value) return;
  const reason = await prompt({
    title: `Reopen ${props.year}?`,
    body: "Adjustments already posted from it stay as they are.",
    label: "Why (it goes on the record)",
    multiline: true,
    required: true,
    maxLength: 2000,
    confirmLabel: "Reopen Year",
  });
  if (reason == null) return;
  busy.value = true;
  try {
    await $fetch(`/api/org/past-books/years/${props.year}/reopen`, { method: "POST", body: { orgId: props.orgId, reason } });
    toast.success(`${props.year} reopened`);
    emit("changed");
  } catch (e) {
    toast.error(errorOf(e));
  } finally {
    busy.value = false;
  }
}
</script>

<template>
  <AppButton v-if="!closed && canClose" size="sm" variant="ghost" :disabled="busy" data-testid="close-year" @click="close">Close Year</AppButton>
  <AppButton v-else-if="closed && isAdmin" size="sm" variant="ghost" :disabled="busy" data-testid="reopen-year" @click="reopen">Reopen Year</AppButton>
</template>
