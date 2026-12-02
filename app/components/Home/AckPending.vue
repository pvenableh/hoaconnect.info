<script setup lang="ts">
/**
 * HomeAckPending — the admin's and board's "who has not acknowledged" list, one
 * block per live notice. The server route checks the admin or board hat for this
 * organization (`/api/org/acknowledgments/pending`); a refusal renders nothing.
 */
const props = defineProps<{ organizationId: string | null | undefined }>();

interface PendingNotice {
  id: string;
  title: string;
  ackDue: string | null;
  pending: Array<{ memberId: string; name: string; residency: string }>;
}
const { data } = await useAsyncData(
  () => `home-ack-pending-${props.organizationId}`,
  async () =>
    props.organizationId
      ? await $fetch<{ notices: PendingNotice[] }>("/api/org/acknowledgments/pending", { query: { orgId: props.organizationId } }).catch(() => ({ notices: [] }))
      : { notices: [] },
  { watch: [() => props.organizationId], server: false, default: () => ({ notices: [] as PendingNotice[] }) }
);
const notices = computed(() => data.value?.notices ?? []);
// Long lists of people are a count that opens a sheet, not chips on the home.
const openId = ref<string | null>(null);
const openNotice = computed(() => notices.value.find((n) => n.id === openId.value) ?? null);
const sheetOpen = computed({
  get: () => openNotice.value !== null,
  set: (v: boolean) => {
    if (!v) openId.value = null;
  },
});
const countLine = (n: PendingNotice) =>
  n.pending.length
    ? `${n.pending.length} ${n.pending.length === 1 ? "has" : "have"} not acknowledged`
    : "Everyone has acknowledged";
</script>

<template>
  <div v-if="notices.length" class="space-y-3" data-testid="home-ack-pending">
    <h2 class="t-eyebrow">Waiting on acknowledgment</h2>
    <AppGroupedList>
      <component
        :is="n.pending.length ? 'button' : 'div'"
        v-for="n in notices"
        :key="n.id"
        :type="n.pending.length ? 'button' : undefined"
        class="flex w-full items-center gap-3 px-4 py-3 text-left"
        data-record-row
        data-testid="home-ack-pending-notice"
        @click="n.pending.length && (openId = n.id)"
      >
        <span class="min-w-0 flex-1">
          <span class="block truncate text-sm font-medium t-text">{{ n.title }}</span>
          <span class="block truncate text-sm t-text-muted">{{ countLine(n) }}</span>
        </span>
        <Icon v-if="n.pending.length" name="lucide:chevron-right" class="size-4 shrink-0 t-text-muted" />
      </component>
    </AppGroupedList>

    <AppBottomSheet
      v-model:open="sheetOpen"
      :title="openNotice?.title ?? ''"
      :description="openNotice ? countLine(openNotice) : ''"
      :confirm-discard="false"
    >
      <ul class="divide-y" data-testid="home-ack-pending-names">
        <li v-for="p in openNotice?.pending ?? []" :key="p.memberId" class="py-2 text-sm t-text">
          {{ p.name }}
          <span class="t-text-muted">· {{ p.residency }}</span>
        </li>
      </ul>
    </AppBottomSheet>
  </div>
</template>
