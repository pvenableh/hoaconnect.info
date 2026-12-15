<!--
  DocumentsWaitingOnYou — on Documents, what the resident still owes: forms to
  sign and notices to acknowledge, each with its verb (docs/plan-ux-rollout.md
  W1.7). Sign opens the home's HomeSignSheet; Acknowledge is the home's instant
  verb: done at once, written after the 6 s Undo (useAcknowledge.acknowledgeLater).

  Reads: GET /api/org/forms/mine and /api/org/acknowledgments/mine, the two the
  home makes for the same rows, side by side. Each is one batched Directus
  request on the server. They are the only place either list lives.
-->
<script setup lang="ts">
import { toast } from "vue-sonner";
import { showUndoToast } from "#core/app/utils/undo-toast";
import type { OwedForm } from "#core/shared/home/forms";
import type { AckNotice } from "#core/shared/home/acknowledgments";
import { failureReason } from "#core/shared/failure-reason";

const props = defineProps<{ organizationId: string | null | undefined }>();

const { data, refresh } = useAsyncData(
  () => `documents-owed-${props.organizationId}`,
  async () => {
    if (!props.organizationId) return { forms: [] as OwedForm[], notices: [] as AckNotice[] };
    const q = { orgId: props.organizationId };
    const [f, n] = await Promise.all([
      $fetch<{ forms: OwedForm[] }>("/api/org/forms/mine", { query: q }).catch(() => ({ forms: [] as OwedForm[] })),
      $fetch<{ notices: AckNotice[] }>("/api/org/acknowledgments/mine", { query: q }).catch(() => ({ notices: [] as AckNotice[] })),
    ]);
    return { forms: f.forms ?? [], notices: n.notices ?? [] };
  },
  { watch: [() => props.organizationId], server: false },
);

// Acknowledged here, held for the Undo window: hidden at once, back on Undo.
const done = ref(new Set<string>());
const forms = computed(() => data.value?.forms ?? []);
const notices = computed(() => (data.value?.notices ?? []).filter((n) => !done.value.has(n.id)));
const count = computed(() => forms.value.length + notices.value.length);

const day = (iso: string | null | undefined) =>
  iso ? new Date(/^\d{4}-\d{2}-\d{2}$/.test(iso) ? `${iso}T00:00:00` : iso).toLocaleDateString("en-US", { month: "short", day: "numeric" }) : null;

const { acknowledgeLater } = useAcknowledge(() => props.organizationId);
function acknowledge(n: AckNotice) {
  const back = () => {
    const next = new Set(done.value);
    next.delete(n.id);
    done.value = next;
  };
  const handle = acknowledgeLater(n.id, "button", (error: any) => {
    back();
    toast.error(`Not acknowledged: ${n.title || "Notice"}`, { description: failureReason(error, "Try again.") });
  });
  done.value = new Set([...done.value, n.id]);
  showUndoToast(`Acknowledged: ${n.title || "Notice"}`, {
    handle,
    tooLate: "It was already acknowledged.",
    onUndone: back,
  });
}

const signing = ref<OwedForm | null>(null);
const onSigned = () => {
  signing.value = null;
  void refresh();
};
</script>

<template>
  <section v-if="count" class="space-y-2" data-testid="documents-waiting">
    <h2 class="type-section">Waiting on you</h2>
    <AppGroupedList as="ul">
      <li v-for="f in forms" :key="`form-${f.id}`" class="owed-row" data-record-row data-testid="owed-form">
        <Icon name="lucide:signature" class="size-4 shrink-0 t-accent-app" aria-hidden="true" />
        <span class="min-w-0 flex-1">
          <span class="type-card block truncate">{{ f.title }}</span>
          <span class="type-meta block truncate">Form to sign<template v-if="day(f.dueDate)"> · due {{ day(f.dueDate) }}</template></span>
        </span>
        <AppButton size="sm" class="shrink-0" :aria-label="`Sign ${f.title}`" @click="signing = f">Sign</AppButton>
      </li>
      <li v-for="n in notices" :key="`ack-${n.id}`" class="owed-row" data-record-row data-testid="owed-notice">
        <Icon name="lucide:megaphone" class="size-4 shrink-0 t-accent-app" aria-hidden="true" />
        <span class="min-w-0 flex-1">
          <span class="type-card block truncate">{{ n.title || "Notice" }}</span>
          <span class="type-meta block truncate">Notice<template v-if="day(n.ack_due)"> · acknowledge by {{ day(n.ack_due) }}</template></span>
        </span>
        <AppButton size="sm" variant="outline" class="shrink-0" :aria-label="`Acknowledge ${n.title || 'notice'}`" @click="acknowledge(n)">
          Acknowledge
        </AppButton>
      </li>
    </AppGroupedList>

    <HomeSignSheet
      :open="!!signing"
      :form="signing"
      :organization-id="organizationId"
      @update:open="(v: boolean) => !v && (signing = null)"
      @signed="onSigned"
    />
  </section>
</template>

<style scoped>
.owed-row {
  display: flex;
  align-items: center;
  gap: 0.75rem;
  padding: 0.75rem calc(var(--card-inset) + 0.375rem);
}
</style>
