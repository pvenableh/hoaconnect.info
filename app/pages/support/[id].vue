<script setup lang="ts">
// One platform request: the thread, and a reply box. The requester, their
// community's HOA Admins, and a billing account's admins see it here; HOA
// Connect works it in /ops/support.
import { toast } from "vue-sonner";
import { BODY_MAX, SUPPORT_CATEGORIES, SUPPORT_STATUS_LABEL } from "#core/shared/support/access";
import { shortDate } from "#core/shared/ops/format";
import type { SupportAttachment } from "#core/shared/support/attachments";

definePageMeta({ middleware: ["auth"], layout: "auth" });

const route = useRoute();
const id = computed(() => String(route.params.id));
const { data, error, refresh } = await useFetch<any>(() => `/api/support/requests/${id.value}`);
useHead({ title: () => data.value?.request?.subject ?? "Support request" });

const reply = ref("");
const files = ref<SupportAttachment[]>([]);
const uploading = ref(false);
const busy = ref(false);
const canSend = computed(() => !busy.value && !uploading.value && (!!reply.value.trim() || files.value.length > 0));
async function send() {
  if (!canSend.value) return;
  busy.value = true;
  try {
    await $fetch(`/api/support/requests/${id.value}/messages`, {
      method: "POST",
      body: { body: reply.value.trim(), attachmentIds: files.value.length ? files.value.map((f) => f.id) : undefined },
    });
    reply.value = "";
    files.value = [];
    toast.success("Sent to HOA Connect.");
    await refresh();
  } catch (e: any) {
    toast.error(e?.data?.message || e?.message || "That didn't send.");
  } finally {
    busy.value = false;
  }
}
const categoryLabel = (v: string) => SUPPORT_CATEGORIES.find((c) => c.value === v)?.label ?? v;
const headline = computed(() => {
  const r = data.value?.request;
  if (!r) return undefined;
  const status = SUPPORT_STATUS_LABEL[r.status as keyof typeof SUPPORT_STATUS_LABEL] ?? r.status;
  return [categoryLabel(r.category), status, r.requester && !r.mine ? `from ${r.requester}` : null].filter(Boolean).join(" · ");
});
// A short box on a phone, so the pinned reply leaves the thread room.
const { isCompact } = useWidthClass();
const replyRows = computed(() => (isCompact.value ? 2 : 4));
</script>

<template>
  <PageContainer class="max-w-2xl space-y-5">
    <!-- The thread's subject in the header, which folds into the bar as you
         read; back to the list (W2.4). Given always, its text filled once the
         request loads (AppPageHeader reads its props, not a late slot). -->
    <AppPageHeader
      :title="data?.request?.subject ?? 'Support request'"
      :description="headline"
      back-to="/support"
      back-label="Help & support"
    />

    <AppEmptyState v-if="error" title="That request isn't here" description="It may belong to someone else, or the link is wrong." icon="lucide:life-buoy" />

    <template v-else-if="data">
      <ol class="space-y-3">
        <li
          v-for="m in data.messages"
          :key="m.id"
          :class="['ios-card p-4', m.fromHoaConnect ? 'bg-info/10' : '']"
        >
          <p class="type-micro t-text-muted">{{ m.author ?? "Someone" }} · {{ shortDate(m.at) }}</p>
          <p v-if="m.body" class="mt-1 whitespace-pre-wrap type-body t-text">{{ m.body }}</p>
          <SupportAttachmentList :attachments="m.attachments" />
        </li>
      </ol>

      <!-- The reply: under the thread at the desk; on a phone pinned above the
           tab bar and the home indicator while the thread scrolls (W2.4). -->
      <form class="support-reply ios-card space-y-3 p-4" data-testid="support-reply" @submit.prevent="send">
        <Label for="support-reply">{{ data.request.status === "closed" ? "Reply to reopen it" : "Reply" }}</Label>
        <AppTextarea id="support-reply" v-model="reply" :rows="replyRows" :maxlength="BODY_MAX" class="text-base md:text-sm" />
        <div class="flex flex-wrap items-end justify-between gap-2">
          <SupportAttachmentPicker v-model="files" v-model:uploading="uploading" :disabled="busy" />
          <AppButton type="submit" :disabled="!canSend">{{ busy ? "Sending…" : uploading ? "Uploading…" : "Send" }}</AppButton>
        </div>
      </form>
    </template>
  </PageContainer>
</template>

<style scoped>
/* Phones: the reply stays in reach while the thread scrolls, clear of the tab
   bar and the home indicator (as CommentThread's pinComposer). Chrome, so a
   solid surface. The field is 16 px on a phone so iOS does not zoom on focus. */
@media (max-width: 767px) {
  .support-reply {
    position: sticky;
    z-index: 5;
    /* With the tab bar: its height, its 1rem offset and a breath. Without one
       (no community in the URL, so often no bar): 0.75rem off the bottom. */
    bottom: calc(var(--app-dock-h, -0.75rem) + 1.5rem + var(--safe-bottom, 0px));
    background: var(--theme-bg-elevated);
    box-shadow: var(--card-shadow);
  }
}
</style>
