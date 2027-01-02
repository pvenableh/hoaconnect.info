<!--
  PaperDone: the paper wizard's finish screen, what was made.

  `tell` is where Tell Residents goes (docs/plan-contract-to-project.md §6.6),
  drawn under the list. Nothing is drawn until something fills it.
-->
<script setup lang="ts">
import type { PaperWizard } from "./paper-wizard";

const props = defineProps<{ wizard: PaperWizard }>();

const plural = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;
const title = computed(() => (props.wizard.mode === "paper" ? props.wizard.target?.title : props.wizard.project.title) || "The project");
const vendorName = computed(() => {
  const v = props.wizard.vendor;
  return (v && ("id" in v ? v.label : v.name)) || props.wizard.valueOf("vendorName") || "the vendor";
});
const lines = computed(() => {
  const made = props.wizard.result?.made;
  if (!made || props.wizard.result?.already) return [];
  const paper = props.wizard.plan.record.kind === "contract" ? "contract" : "proposal";
  const where = props.wizard.plan.record.kind === "contract" ? "Active" : "Planning";
  const reminders = props.wizard.dates.filter((d) => d.remind).length;
  return [
    made.projects ? (props.wizard.mode === "phase" ? `A phase of ${props.wizard.target?.title}, ${where}` : `A new project, ${where}`) : null,
    `The ${paper} from ${vendorName.value}${props.wizard.file ? ", with its file" : ""}`,
    made.vendors ? `${vendorName.value}, added to your vendors` : null,
    made.steps ? `${plural(made.steps, "date", "dates")}${reminders ? `, ${reminders} with ${reminders === 1 ? "a reminder" : "reminders"}` : ""}` : null,
  ].filter((l): l is string => !!l);
});
</script>

<template>
  <div class="grid gap-4 text-sm t-text" data-testid="paper-done">
    <div role="status" class="grid gap-3">
      <p class="type-card flex items-center gap-2"><Icon name="lucide:circle-check" class="size-5 shrink-0 text-success" aria-hidden="true" /><span class="min-w-0 break-words">{{ title }} is ready.</span></p>
      <p v-if="wizard.result?.already">It was made the first time you pressed, so nothing was added twice.</p>
      <ul v-else class="list-disc space-y-1 pl-5">
        <li v-for="l in lines" :key="l" class="break-words">{{ l }}</li>
      </ul>
    </div>
    <slot name="tell" />
  </div>
</template>
