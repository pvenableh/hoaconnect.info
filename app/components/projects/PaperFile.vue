<!-- PaperFile: screen 1 of the paper wizard. The paper itself, and what reading it costs before it is read. -->
<script setup lang="ts">
import { estimateCredits, MODEL_TIERS } from "#core/shared/ai/credits";
import type { PaperWizard } from "./paper-wizard";

const props = defineProps<{ wizard: PaperWizard; /** May have the assistant read it. */ canRead: boolean }>();
const emit = defineEmits<{ choose: [] }>();

/** A few pages in, a short answer out. */
const credits = Math.round(estimateCredits({ inputTokens: 10_000, outputTokens: 1_500 }, MODEL_TIERS.standard)).toLocaleString("en-US");
const isRead = computed(() => !!props.wizard.file && props.wizard.readFrom === props.wizard.file);
</script>

<template>
  <div class="space-y-4 text-sm t-text" data-testid="paper-file">
    <p>Add the contract or proposal. You check every line before anything is made.</p>

    <div v-if="wizard.file" class="flex items-center gap-3 rounded-xl border t-border px-4 py-2" data-testid="paper-chosen">
      <Icon :name="wizard.file.type.startsWith('image/') ? 'lucide:image' : 'lucide:file-text'" class="size-5 shrink-0 t-text-muted" aria-hidden="true" />
      <span class="min-w-0 flex-1 truncate">{{ wizard.file.name }}</span>
      <AppButton type="button" size="sm" variant="ghost" class="min-h-[44px] sm:min-h-0" :disabled="wizard.reading" :aria-label="`Remove ${wizard.file.name}`" data-testid="paper-remove" @click="wizard.removeFile()">Remove</AppButton>
    </div>
    <div v-else class="flex flex-col items-center gap-3 rounded-xl border border-dashed t-border px-4 py-8 text-center" data-testid="paper-drop">
      <Icon name="lucide:file-up" class="size-7 t-text-muted" aria-hidden="true" />
      <p><span class="hidden sm:inline">Drop a PDF or a photo here, or choose one.</span><span class="sm:hidden">Choose a PDF, or take a photo.</span></p>
      <AppButton type="button" variant="outline" class="min-h-[44px]" data-testid="paper-choose" @click="emit('choose')">Choose a File</AppButton>
      <p class="type-meta">Up to 4 MB.</p>
    </div>
    <p v-if="wizard.fileProblem" role="alert" class="text-destructive" data-testid="paper-file-problem">{{ wizard.fileProblem }}</p>

    <p v-if="wizard.reading" role="status" data-testid="paper-reading">Reading the paper. This can take a minute.</p>
    <p v-else-if="isRead" data-testid="paper-read-done">Read. What it says is on the next screen.</p>
    <p v-else-if="wizard.file && canRead" class="flex items-center gap-2" data-testid="paper-cost">
      <AiSpendMark />
      <span>The assistant can read it and fill in the next screen, for about {{ credits }} AI credits. A longer paper costs more.</span>
    </p>
    <p v-else-if="wizard.file" class="t-text-muted">It is kept with the project. Next, type in what it says.</p>
    <p v-else class="t-text-muted">No file to hand? Type it in instead.</p>
  </div>
</template>
