<!--
  EarlierHistory — My account's Earlier history (package PB.7a, plan §2.7),
  under the live ledger. Only years the board shared, only the owner's own
  homes and the days they owned them. One year at a time. Reference only: it
  never changes the balance above. Shows nothing at all when no year is
  shared for this owner.

  Something Looks Wrong: a note, and a photo if they have one, to the board.
  The answer shows here; nothing is emailed.
-->
<script setup lang="ts">
import { toast } from "vue-sonner";
import type { EarlierHistoryAnswer, EarlierYear } from "#core/shared/money/earlier-history";
import { errorOf } from "~/components/Bank/bank";

const props = defineProps<{ orgId: string | null }>();

const { data, refresh } = useAsyncData(
  () => `earlier-history-${props.orgId}`,
  async (): Promise<EarlierHistoryAnswer | null> => {
    if (!props.orgId) return null;
    // Not shown when it cannot be read (the module is off, or the person is not an owner).
    return await $fetch<EarlierHistoryAnswer>("/api/org/my-account/earlier-history", { query: { orgId: props.orgId } }).catch(() => null);
  },
  { watch: [() => props.orgId], server: false },
);

const years = computed(() => data.value?.years ?? []);
const keyOf = (y: EarlierYear) => `${y.year}|${y.unitId}`;
const chosen = ref("");
watch(years, (list) => {
  if (!list.some((y) => keyOf(y) === chosen.value)) chosen.value = list[0] ? keyOf(list[0]) : "";
}, { immediate: true });
const shown = computed(() => years.value.find((y) => keyOf(y) === chosen.value) ?? null);
const homes = computed(() => new Set(years.value.map((y) => y.unitId)).size);
const optionText = (y: EarlierYear) => (homes.value > 1 ? `${y.year} · ${y.unitLabel}` : String(y.year));

// ── Something Looks Wrong ───────────────────────────────────────────────────

const noteOpen = ref(false);
const note = ref("");
const photo = ref<File | null>(null);
const saving = useSaving();
const noteError = ref("");

function openNote() {
  note.value = "";
  photo.value = null;
  noteError.value = "";
  noteOpen.value = true;
}
function choosePhoto(e: Event) {
  photo.value = (e.target as HTMLInputElement).files?.[0] ?? null;
}
async function send() {
  const y = shown.value;
  const orgId = props.orgId;
  if (!y || !orgId) return;
  if (!note.value.trim()) {
    noteError.value = "Say what looks wrong.";
    return;
  }
  await saving.run(async () => {
    noteError.value = "";
    try {
      const form = new FormData();
      form.append("orgId", orgId);
      form.append("year", String(y.year));
      form.append("unit", y.unitId);
      form.append("note", note.value.trim());
      if (photo.value) form.append("file", photo.value, photo.value.name);
      await $fetch("/api/org/my-account/earlier-history/notes", { method: "POST", body: form });
      noteOpen.value = false;
      toast.success("Sent to the board");
      await refresh();
    } catch (e) {
      noteError.value = errorOf(e);
    }
  });
}
</script>

<template>
  <section v-if="years.length" class="ios-card p-4 space-y-4" aria-labelledby="earlier-history-title" data-testid="earlier-history">
    <div class="flex flex-wrap items-center justify-between gap-2">
      <h2 id="earlier-history-title" class="type-section t-text">Earlier history</h2>
      <select v-if="years.length > 1" v-model="chosen" class="px-3 py-2 min-h-11 border rounded-md bg-background text-sm" aria-label="Year" data-testid="earlier-year-picker">
        <option v-for="y in years" :key="keyOf(y)" :value="keyOf(y)">{{ optionText(y) }}</option>
      </select>
    </div>
    <PaymentEarlierYear v-if="shown" :y="shown" :notes="data?.notes ?? []" can-note @note="openNote" />

    <AppBottomSheet :open="noteOpen" title="Something Looks Wrong" :description="shown ? `${shown.year} · ${shown.unitLabel}. The board reads it and answers here.` : ''" @update:open="(v: boolean) => (noteOpen = v)">
      <div :ref="saving.root" class="space-y-3">
        <label for="earlier-note" class="type-label t-text">What looks wrong</label>
        <AppTextarea id="earlier-note" v-model="note" rows="4" maxlength="2000" placeholder="For example: I paid March by check 220 on Mar 4." data-testid="earlier-note-text" />
        <label for="earlier-photo" class="type-label t-text block">A photo of a check or a bank confirmation (optional)</label>
        <input id="earlier-photo" type="file" accept="image/jpeg,image/png,image/webp,application/pdf" class="text-sm min-h-11" data-testid="earlier-note-photo" @change="choosePhoto">
        <p class="type-meta t-text-muted">It changes nothing by itself. Your balance stays as it is.</p>
        <p v-if="noteError" class="text-sm text-destructive" role="alert">{{ noteError }}</p>
      </div>
      <template #footer>
        <AppButton class="w-full min-h-11" :saving="saving.is()" saving-label="Sending…" data-testid="earlier-note-send" @click="send">Send to the Board</AppButton>
      </template>
    </AppBottomSheet>
  </section>
</template>
