<script setup lang="ts">
/**
 * Spotlight's quick answers and cited passages (core/shared/search). Inside its
 * Command, so each row takes part in the list's keyboard movement.
 */
import { CommandGroup, CommandItem } from "@/components/ui/command";
import type { Answer } from "#core/shared/search/intents";
import type { Passage, PassageKind } from "#core/shared/search/passages";

defineProps<{ answers: Answer[]; passages: Passage[]; enterTo?: string }>();
const emit = defineEmits<{ open: [to: string] }>();

const ICONS: Record<PassageKind, string> = {
  provision: "lucide:scroll-text",
  rule: "lucide:scale",
  ledger: "lucide:landmark",
  document: "lucide:file-text",
  announcement: "lucide:megaphone",
};
</script>

<template>
  <CommandGroup v-if="answers.length" heading="Answers" data-spotlight-group="answers">
    <CommandItem
      v-for="a in answers"
      :key="a.intent"
      :value="`answer:${a.intent}`"
      class="gap-3 rounded-lg px-2.5 py-2"
      data-spotlight-answer
      @select="emit('open', a.to)"
    >
      <Icon name="lucide:info" class="size-4 shrink-0 text-primary" />
      <span class="min-w-0 flex-1">
        <span class="block truncate text-sm font-medium">{{ a.title }}</span>
        <span class="block text-xs text-muted-foreground">{{ a.text }}</span>
      </span>
      <kbd v-if="enterTo === a.to" class="type-micro rounded-md px-1.5 py-0.5 glass-field">↵</kbd>
    </CommandItem>
  </CommandGroup>

  <CommandGroup v-if="passages.length" heading="Found in your records" data-spotlight-group="passages">
    <CommandItem
      v-for="p in passages"
      :key="`${p.kind}:${p.id}`"
      :value="`passage:${p.kind}:${p.id}`"
      class="items-start gap-3 rounded-lg px-2.5 py-2"
      data-spotlight-passage
      @select="emit('open', p.to)"
    >
      <Icon :name="ICONS[p.kind]" class="mt-0.5 size-4 shrink-0 text-muted-foreground" />
      <span class="min-w-0 flex-1">
        <span class="block truncate text-sm font-medium">{{ p.title }}</span>
        <span class="line-clamp-2 text-xs text-muted-foreground">{{ p.text }}</span>
        <span class="type-micro block truncate text-muted-foreground">{{ p.citation }}</span>
      </span>
    </CommandItem>
  </CommandGroup>
</template>
