<script setup lang="ts">
/**
 * HomePaymentsLaunch — "Go live with payments" (package 5.4,
 * spec-payments-onboarding §5): on the setup checklist home, on its own page,
 * and (`compact`) one line on Payments while a required step is open. Each
 * step opens the screen that completes it. "Letter sent", "Owners invited" and
 * "No Old Balances" are ticked by a person; ticking records it and invites or
 * sends nothing. The server decides who may mark and undo.
 */
import { toast } from "vue-sonner";
import { checklistLaunch, launchFacts, launchDay, LAUNCH_NOTE_MAX, type LaunchStep, type PaymentsLaunch } from "#core/shared/home/payments-launch";
import { failureReason } from "#core/shared/failure-reason";

// `inChecklist`: under the setup checklist's own steps, which already show
// Payouts and the first dues schedule (checklistLaunch).
const props = defineProps<{ orgId: string; compact?: boolean; inChecklist?: boolean }>();

const { buildOrgPath } = useOrgNavigation();
const { confirm } = useConfirm();
const phone = usePhoneLayout();

const { data: read, error, refresh } = await useAsyncData(
  () => `payments-launch-${props.orgId}`,
  async () => (props.orgId ? await $fetch<PaymentsLaunch>("/api/org/setup/payments-launch", { query: { orgId: props.orgId } }) : null),
  { watch: [() => props.orgId], server: false, lazy: true }
);
const data = computed({
  get: () => (read.value && props.inChecklist ? checklistLaunch(read.value) : read.value),
  set: (v) => (read.value = v),
});
// Coming back from a step's screen shows it ticked.
onActivated(() => refresh());

const to = (path: string) => buildOrgPath(path);
const facts = computed(() => (data.value ? launchFacts(data.value) : ""));
const errorWords = computed(() => failureReason(error.value, "Couldn't load the payment steps."));

/** Done, the section is one line; the steps stay a tap away. */
const expanded = ref(false);
const showList = computed(() => !!data.value && (!data.value.done || expanded.value));
/** On a phone the open steps lead and the done ones fold under "N done". */
const showDone = ref(false);
const doneCount = computed(() => data.value?.steps.filter((s) => s.done).length ?? 0);
/**
 * The fold's words count as the header does: the header says "8 of 9 required
 * steps", so the fold names its optional steps apart ("8 required, 2 optional
 * done"), never a bare "10 done" (5.5's walk).
 */
const doneWords = computed(() => {
  const done = data.value?.steps.filter((s) => s.done) ?? [];
  const optional = done.filter((s) => !s.required).length;
  const required = done.length - optional;
  if (!optional) return `${required} done`;
  if (!required) return `${optional} optional done`;
  return `${required} required, ${optional} optional done`;
});
const rows = computed(() => {
  const steps = data.value?.steps ?? [];
  if (!phone.value) return steps;
  const open = steps.filter((s) => !s.done);
  const next = data.value?.next?.key;
  return [...open.filter((s) => s.key === next), ...open.filter((s) => s.key !== next), ...(showDone.value ? steps.filter((s) => s.done) : [])];
});

const saving = useSaving();
async function send(step: LaunchStep, done: boolean, extra: { at?: string; note?: string } = {}) {
  if (!step.mark) return false;
  return await saving.run(step.key, async () => {
    try {
      data.value = await $fetch<PaymentsLaunch>("/api/org/setup/payments-launch/mark", {
        method: "POST",
        body: { orgId: props.orgId, step: step.mark, done, ...extra },
      });
      toast.success(done ? "Marked as done" : "Mark removed");
      return true;
    } catch (e: any) {
      toast.error(failureReason(e, "That did not work. Try again."));
      await refresh();
      return false;
    }
  });
}

/** The step the Mark as Done sheet is for. */
const marking = ref<LaunchStep | null>(null);
const form = reactive({ at: "", note: "" });
/** The community's own day (the server's), not the browser's: a mark dated "tomorrow" there is refused. */
const todayLocal = () => data.value?.today ?? new Date().toLocaleDateString("en-CA");

async function markStep(step: LaunchStep) {
  if (step.mark === "no_old_balances") {
    const ok = await confirm({
      title: "No old balances?",
      body: "This says no home owed anything, and nobody was paid ahead, on your first day. You can undo it.",
      confirmLabel: "No Old Balances",
    });
    if (ok) await send(step, true);
    return;
  }
  form.at = todayLocal();
  form.note = "";
  marking.value = step;
}
async function saveMark() {
  if (!marking.value || !form.at) return;
  if (await send(marking.value, true, { at: form.at, note: form.note })) marking.value = null;
}

const markLabel = (s: LaunchStep) => (s.mark === "no_old_balances" ? "No Old Balances" : "Mark as Done");
</script>

<template>
  <!-- The Payments page's line: only while a required step is open. -->
  <template v-if="compact">
    <NuxtLink
      v-if="data && !data.done"
      :to="to('/admin/payments/go-live')"
      class="ios-card flex items-center gap-3 px-4 py-3 text-sm"
      data-testid="payments-launch-row"
    >
      <span class="min-w-0 flex-1">
        <span class="block font-medium t-text">Go live with payments</span>
        <span class="block truncate t-text-muted">{{ facts }}</span>
      </span>
      <Icon name="i-lucide-chevron-right" class="h-4 w-4 shrink-0 t-text-muted" />
    </NuxtLink>
  </template>

  <section v-else class="space-y-2" aria-labelledby="payments-launch-title" data-testid="payments-launch">
    <h2 id="payments-launch-title" class="t-eyebrow">Go live with payments</h2>
    <p v-if="error" role="alert" class="text-sm text-destructive">{{ errorWords }}</p>
    <div v-else-if="!data" class="river-skeleton h-48 w-full rounded-lg" aria-busy="true" />
    <template v-else>
      <div class="flex flex-wrap items-center justify-between gap-2">
        <p class="text-sm t-text-muted" data-testid="payments-launch-facts">
          <template v-if="data.done">{{ data.liveSince ? `Payments are live since ${launchDay(data.liveSince)}` : "Every required step is done" }}</template>
          <template v-else>{{ facts }}</template>
        </p>
        <ActionButton v-if="data.done" type="button" :aria-expanded="expanded" @click="expanded = !expanded">
          {{ expanded ? "Hide Steps" : "Show Steps" }}
        </ActionButton>
      </div>

      <AppCard v-if="showList" class="overflow-hidden py-0">
        <ul class="divide-y">
          <li
            v-for="s in rows"
            :key="s.key"
            class="flex flex-wrap items-center gap-x-2"
            :class="!s.done && data.next?.key === s.key ? 't-bg-subtle' : ''"
            :data-testid="`launch-step-${s.key}`"
            :data-done="s.done ? 'true' : 'false'"
          >
            <NuxtLink :to="to(s.path)" class="flex min-h-11 min-w-0 flex-1 basis-full sm:basis-60 items-center gap-3 px-4 py-3 hover:bg-muted/50">
              <span
                class="grid h-6 w-6 shrink-0 place-items-center rounded-full border-2"
                :class="s.done ? 'border-success bg-success text-success-foreground' : 'border-muted-foreground/40'"
              >
                <Icon v-if="s.done" name="i-lucide-check" class="h-3.5 w-3.5" />
              </span>
              <span class="min-w-0 flex-1">
                <span class="block text-sm font-medium t-text">
                  {{ s.label }}<span v-if="!s.required && !s.done" class="ml-1.5 text-xs font-normal t-text-muted">Optional</span>
                </span>
                <span class="block text-sm t-text-muted">{{ s.detail }}</span>
              </span>
              <span class="sr-only">{{ s.done ? "Done" : "Not done" }}</span>
              <Icon name="i-lucide-chevron-right" class="h-4 w-4 shrink-0 t-text-muted" />
            </NuxtLink>
            <!-- On a phone the button takes its own line under the step, so the words keep the width (5.5's walk). -->
            <span v-if="s.canMark || s.canUndo" class="ml-auto shrink-0 px-4 pb-3 sm:pb-0 sm:pl-0">
              <ActionButton v-if="s.canMark" type="button" :saving="saving.is(s.key)" :disabled="saving.active.value" :data-testid="`launch-mark-${s.key}`" @click="markStep(s)">
                {{ markLabel(s) }}
              </ActionButton>
              <ActionButton v-else type="button" :saving="saving.is(s.key)" :disabled="saving.active.value" :data-testid="`launch-undo-${s.key}`" @click="send(s, false)">Undo</ActionButton>
            </span>
          </li>
        </ul>
        <div v-if="phone && doneCount" class="border-t px-4 py-2">
          <ActionButton type="button" :aria-expanded="showDone" @click="showDone = !showDone">
            {{ showDone ? "Hide Done" : doneWords }}
          </ActionButton>
        </div>
      </AppCard>
    </template>

    <AppBottomSheet :open="!!marking" :title="marking?.label ?? ''" size="sm" @update:open="(v: boolean) => { if (!v) marking = null }">
      <form :ref="saving.root" class="space-y-4 p-1" novalidate data-testid="launch-mark-form" @submit.prevent="saveMark">
        <p class="text-sm t-text-muted">This records what you did. It sends nothing and invites nobody.</p>
        <label class="block space-y-1 text-sm">
          <span class="t-text">Date</span>
          <DateInput v-model="form.at" :max="todayLocal()" />
        </label>
        <label class="block space-y-1 text-sm">
          <span class="t-text">Note (optional)</span>
          <AppInput v-model="form.note" :maxlength="LAUNCH_NOTE_MAX" />
        </label>
        <div class="flex justify-end gap-2">
          <AppButton type="button" variant="outline" @click="marking = null">Cancel</AppButton>
          <AppButton type="submit" :saving="!!marking && saving.is(marking.key)" :disabled="!form.at">Mark as Done</AppButton>
        </div>
      </form>
    </AppBottomSheet>
  </section>
</template>
