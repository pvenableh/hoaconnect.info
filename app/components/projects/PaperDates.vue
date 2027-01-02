<!--
  PaperDates: screen 4 of the paper wizard. The paper's dates as the project's
  steps, in an order the person can drag, each with "Remind us" and who.
-->
<script setup lang="ts">
import type { PaperWizard, WizardDate } from "./paper-wizard";
import { foundOn } from "./paper-wizard";
import { dollars } from "./dollars";

const props = defineProps<{
  wizard: PaperWizard;
  people: ReadonlyArray<{ id: string; name: string }>;
  /** Whether the community sends project reminders; null when this person's screen cannot tell. */
  remindersOn: boolean | null;
  /** May turn them on. */
  isAdmin: boolean;
  turningOn?: boolean;
}>();
const emit = defineEmits<{ "turn-on": [] }>();

const selectClass = "h-[44px] min-w-0 flex-1 rounded-md border bg-transparent px-3 text-sm sm:h-10 sm:max-w-64";
const anyReminder = computed(() => props.wizard.dates.some((d) => d.remind));
const nameOf = (d: WizardDate) => d.title.trim() || "this date";
const list = ref<HTMLElement | null>(null);

async function add() {
  const key = props.wizard.addDate();
  await nextTick();
  await nextTick(); // AppSortable mirrors the list a tick later
  list.value?.querySelector<HTMLElement>(`[data-date="${key}"] input`)?.focus();
}
const meta = (d: WizardDate) => [d.amount === null ? null : dollars(d.amount), foundOn(d.source), d.why].filter(Boolean).join(" · ");
</script>

<template>
  <div ref="list" class="grid gap-4 text-sm t-text" data-testid="paper-dates">
    <p>{{ wizard.dates.length ? "These become the project's steps. Change a name or a day, or drag them into another order." : "There are no dates yet. Add one, or go on without." }}</p>

    <AppSortable
      v-if="wizard.dates.length"
      :model-value="wizard.dates"
      item-key="key"
      label="dates"
      handle=".paper-date-grip"
      orientation="vertical"
      :undo="false"
      :item-name="nameOf"
      item-class="border-b border-[var(--theme-border-light)] last:border-b-0"
      @update:model-value="(rows: WizardDate[]) => wizard.reorder(rows.map((r) => r.key))"
    >
      <template #item="{ element: d, index }">
        <div class="grid grid-cols-[44px_minmax(0,1fr)_44px] gap-x-1 gap-y-2 py-3 sm:grid-cols-[2rem_minmax(0,1fr)_11rem_auto_auto] sm:items-center sm:gap-x-3" :data-date="d.key" data-testid="paper-date">
          <AppButton type="button" size="icon" variant="ghost" class="paper-date-grip h-[44px] w-[44px] shrink-0 cursor-grab touch-none sm:h-8 sm:w-8" :aria-label="`Move ${nameOf(d)}: hold Alt and press the up or down arrow`">
            <Icon name="lucide:grip-vertical" class="size-4 t-text-muted" aria-hidden="true" />
          </AppButton>
          <AppInput :model-value="d.title" maxlength="160" :aria-label="`Date ${index + 1}: name`" placeholder="What happens" class="min-h-[44px] sm:min-h-0" data-testid="paper-date-name" @update:model-value="(v: string | number) => wizard.editDate(d.key, { title: String(v) })" />
          <DateInput :model-value="d.date ?? ''" role="group" :aria-label="`${nameOf(d)}: day`" class="col-start-2 col-end-4 h-[44px] sm:col-start-3 sm:row-start-1 sm:h-10" @update:model-value="(v: string) => wizard.editDate(d.key, { date: v || null })" />
          <div class="col-start-2 col-end-4 flex min-h-[44px] items-center justify-between gap-3 sm:col-start-4 sm:col-end-5 sm:row-start-1 sm:min-h-0">
            <label :for="`pw-remind-${d.key}`" class="flex min-h-[44px] flex-1 items-center sm:min-h-0" :class="d.canRemind ? '' : 't-text-muted'">Remind us</label>
            <AppSwitch :id="`pw-remind-${d.key}`" :model-value="d.remind" :disabled="!d.canRemind" :aria-label="`Remind us: ${nameOf(d)}`" data-testid="paper-date-remind" @update:model-value="(v: boolean) => wizard.editDate(d.key, { remind: v })" />
          </div>
          <AppButton type="button" size="icon" variant="ghost" class="col-start-3 row-start-1 h-[44px] w-[44px] sm:col-start-5 sm:h-8 sm:w-8" :aria-label="`Remove ${nameOf(d)}`" data-testid="paper-date-remove" @click="wizard.removeDate(d.key)">
            <Icon name="lucide:x" class="size-4 t-text-muted" aria-hidden="true" />
          </AppButton>
          <div v-if="d.remind || meta(d)" class="col-start-2 col-end-4 grid gap-2 sm:col-end-6">
            <p v-if="meta(d)" class="type-meta break-words" data-testid="paper-date-meta">{{ meta(d) }}</p>
            <div v-if="d.remind" class="flex items-center gap-2">
              <label :for="`pw-who-${d.key}`" class="shrink-0 t-text-muted">Tell</label>
              <select :id="`pw-who-${d.key}`" :value="d.remindTo ?? ''" :class="selectClass" data-testid="paper-date-who" @change="wizard.editDate(d.key, { remindTo: ($event.target as HTMLSelectElement).value || null })">
                <option value="">Whoever is in charge</option>
                <option v-for="p in people" :key="p.id" :value="p.id">{{ p.name }}</option>
              </select>
            </div>
          </div>
        </div>
      </template>
    </AppSortable>

    <div class="flex flex-wrap items-center gap-2">
      <AppButton type="button" size="sm" variant="outline" class="min-h-[44px] sm:min-h-0" data-testid="paper-date-add" @click="add">Add a Date</AppButton>
      <AppButton v-if="wizard.takenOff" type="button" size="sm" variant="ghost" class="min-h-[44px] sm:min-h-0" data-testid="paper-date-back" @click="wizard.putBack()">Put Back {{ wizard.takenOff }} Removed</AppButton>
    </div>

    <div v-if="anyReminder" class="grid gap-2" data-testid="paper-reminders">
      <p class="type-meta">A reminder goes out 7 days before, on the day, and the day after if it is not done. Administrators always get it too.</p>
      <template v-if="remindersOn === false">
        <p v-if="isAdmin" class="text-warning">Project reminders are off for this community, so none of these go out yet.</p>
        <p v-else class="text-warning" data-testid="paper-reminders-off">Reminders are off for this community. An administrator can turn them on.</p>
        <AppButton v-if="isAdmin" type="button" size="sm" variant="outline" class="min-h-[44px] justify-self-start sm:min-h-0" :saving="turningOn" saving-label="Turning on…" data-testid="paper-reminders-on" @click="emit('turn-on')">Turn On Project Reminders</AppButton>
      </template>
    </div>
  </div>
</template>
