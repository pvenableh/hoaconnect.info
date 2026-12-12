<!--
  ExpensesRowMore — an expense row's ⋯ on a phone (docs/plan-ux-rollout.md
  W10.4, 2.9 "Tables"). Its items are exactly what the server's `row.actions`
  names, plus View receipt when one is attached. Picking one emits `act`; the
  page runs it (and its confirm), so nothing writes from here. Never a swipe:
  money rows don't swipe.
-->
<script lang="ts">
import type { ExpenseRow } from "#core/app/composables/useExpenses";

export type ExpenseVerbKey = "submit" | "pay" | "edit" | "void" | "delete";

export interface ExpenseVerb {
  key: ExpenseVerbKey;
  label: string;
  icon: string;
  danger?: boolean;
}

/** The verbs a row offers, in the desk's order, from the server's `row.actions` only. */
export function expenseVerbs(row: Pick<ExpenseRow, "actions">): ExpenseVerb[] {
  const has = (a: string) => (row.actions as string[] | undefined)?.includes(a) === true;
  const out: ExpenseVerb[] = [];
  if (has("submit")) out.push({ key: "submit", label: "Submit for approval", icon: "lucide:send" });
  if (has("pay")) out.push({ key: "pay", label: "Record paid", icon: "lucide:banknote" });
  if (has("edit")) out.push({ key: "edit", label: "Edit", icon: "lucide:pencil" });
  if (has("void")) out.push({ key: "void", label: "Void", icon: "lucide:ban", danger: true });
  else if (has("ask_void")) out.push({ key: "void", label: "Ask to void", icon: "lucide:ban", danger: true });
  if (has("delete")) out.push({ key: "delete", label: "Delete draft", icon: "lucide:trash-2", danger: true });
  return out;
}
</script>

<script setup lang="ts">
const props = defineProps<{ row: ExpenseRow; receiptUrl?: string | null; busy?: boolean }>();
const emit = defineEmits<{ act: [verb: ExpenseVerbKey] }>();

const verbs = computed(() => expenseVerbs(props.row));
</script>

<template>
  <!-- A control here must not also open the row. -->
  <span v-if="verbs.length || receiptUrl" class="inline-flex" data-testid="expense-row-more" @click.stop @keydown.stop>
    <DropdownMenu>
      <DropdownMenuTrigger as-child>
        <AppButton variant="ghost" size="icon-sm" :disabled="busy" aria-label="More actions" title="More actions">
          <Icon name="lucide:ellipsis" />
        </AppButton>
      </DropdownMenuTrigger>
      <AppDropdownMenuContent align="end" class="min-w-52">
        <DropdownMenuItem
          v-for="v in verbs"
          :key="v.key"
          class="min-h-[44px] cursor-pointer gap-2"
          :class="v.danger ? 'text-destructive focus:text-destructive' : ''"
          :data-verb="v.key"
          @select="emit('act', v.key)"
        >
          <Icon :name="v.icon" class="size-4" />
          {{ v.label }}
        </DropdownMenuItem>
        <DropdownMenuItem v-if="receiptUrl" as-child class="min-h-[44px] cursor-pointer gap-2" data-verb="receipt">
          <a :href="receiptUrl" target="_blank" rel="noopener">
            <Icon name="lucide:paperclip" class="size-4" />
            View receipt
          </a>
        </DropdownMenuItem>
      </AppDropdownMenuContent>
    </DropdownMenu>
  </span>
</template>
