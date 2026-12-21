<!--
  QuickBooksConfirm — "Is this your community's QuickBooks?" before anything is
  copied (docs/spec-quickbooks-push.md §7).
-->
<script setup lang="ts">
import { toast } from "vue-sonner";
import { errorOf } from "./quickbooks";

const props = defineProps<{ orgId: string; company: string; community: string; canConnect: boolean }>();
const emit = defineEmits<{ changed: [] }>();

const saving = useSaving();
async function answer(which: "confirm" | "cancel") {
  await saving.run(which, async () => {
    try {
      await $fetch(`/api/org/quickbooks/${which}`, { method: "POST", body: { orgId: props.orgId } });
      if (which === "confirm") toast.success("QuickBooks is connected. The first copy is starting.");
      emit("changed");
    } catch (e) {
      toast.error(errorOf(e));
    }
  });
}
</script>

<template>
  <section class="ios-card p-4 sm:p-6 space-y-3" data-testid="qbo-confirm" aria-labelledby="qbo-confirm-title">
    <h2 id="qbo-confirm-title" class="type-card t-text">Is this {{ community }}'s QuickBooks?</h2>
    <p class="text-sm">You signed in to <strong>{{ company }}</strong>. Nothing is copied until you say so.</p>
    <div v-if="canConnect" class="flex flex-wrap gap-2">
      <AppButton :saving="saving.is('confirm')" :disabled="saving.active.value" data-testid="qbo-yes" @click="answer('confirm')">Yes, Connect It</AppButton>
      <AppButton variant="outline" :saving="saving.is('cancel')" :disabled="saving.active.value" data-testid="qbo-no" @click="answer('cancel')">No</AppButton>
    </div>
  </section>
</template>
