<!--
  NoteOrAsk — the one press on a past row for writing a note and asking someone
  about it (docs/plan-past-years-simpler.md, change 6). Both: "Note or Ask"
  opens the two choices. Only one: a plain button for it, "Note" or "Ask".
  Neither: nothing. Whoever may attach files has "Attach a File" in the menu,
  which opens the same panel. Focus comes back to the button.
-->
<script setup lang="ts">
import { DropdownMenu, DropdownMenuItem, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";

const props = defineProps<{
  canNote?: boolean;
  canAsk?: boolean;
  /** May attach an invoice, a receipt or a check image. */
  canAttach?: boolean;
  notesOpen?: boolean;
  /** The row, for a screen reader. */
  about: string;
  phone?: boolean;
}>();
const emit = defineEmits<{ notes: []; ask: [] }>();

const menuLabel = computed(() => (props.canAsk ? "Note or Ask" : "Note or File"));
const trigger = ref<{ $el?: HTMLElement } | null>(null);
let picked: "notes" | "ask" | undefined;
/** Focus is put back on the button first, so what opens returns it there. */
function onCloseAutoFocus(event: Event) {
  const now = picked;
  picked = undefined;
  if (!now) return;
  event.preventDefault();
  trigger.value?.$el?.focus?.({ preventScroll: true });
  // Writing a note opens the panel; it never closes an open one.
  if (now === "ask") emit("ask");
  else if (!props.notesOpen) emit("notes");
}
</script>

<template>
  <DropdownMenu v-if="canNote && (canAsk || canAttach)">
    <DropdownMenuTrigger as-child>
      <AppButton ref="trigger" type="button" size="sm" variant="ghost" :class="phone ? 'min-h-11' : ''" :aria-label="`${menuLabel} about ${about}`" data-testid="row-note-or-ask" data-row-note-or-ask>{{ menuLabel }}</AppButton>
    </DropdownMenuTrigger>
    <AppDropdownMenuContent align="end" class="min-w-48" @close-auto-focus="onCloseAutoFocus">
      <DropdownMenuItem class="min-h-[44px] cursor-pointer gap-2" data-testid="row-notes" @select="picked = 'notes'">
        <Icon name="lucide:pencil" class="size-4 text-muted-foreground" />Write a Note
      </DropdownMenuItem>
      <DropdownMenuItem v-if="canAttach" class="min-h-[44px] cursor-pointer gap-2" data-testid="row-attach" @select="picked = 'notes'">
        <Icon name="lucide:paperclip" class="size-4 text-muted-foreground" />Attach a File
      </DropdownMenuItem>
      <DropdownMenuItem v-if="canAsk" class="min-h-[44px] cursor-pointer gap-2" data-testid="row-ask" @select="picked = 'ask'">
        <Icon name="lucide:message-circle-question" class="size-4 text-muted-foreground" />Ask Someone
      </DropdownMenuItem>
    </AppDropdownMenuContent>
  </DropdownMenu>
  <AppButton v-else-if="canNote" type="button" size="sm" variant="ghost" :class="phone ? 'min-h-11' : ''" :aria-expanded="notesOpen" :aria-label="`Note on ${about}`" data-testid="row-notes" data-row-note-or-ask @click="emit('notes')">Note</AppButton>
  <AppButton v-else-if="canAsk" type="button" size="sm" variant="ghost" :class="phone ? 'min-h-11' : ''" :aria-label="`Ask about ${about}`" data-testid="row-ask" data-row-note-or-ask @click="emit('ask')">Ask</AppButton>
</template>
