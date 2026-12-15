<script setup lang="ts">
/**
 * "Saved payment methods" (docs/spec-payments-owner.md §3.5): the caller's own,
 * with Remove behind each row's ⋯. The one autopay uses is refused here and by
 * the server.
 */
import { toast } from "vue-sonner";
import { bankFirst, savedMethodName, type MyMethod } from "#core/shared/billing/saved-methods";
import { failureReason } from "#core/shared/failure-reason";

const props = defineProps<{ open: boolean; orgId: string | null; methods: MyMethod[] }>();
const emit = defineEmits<{ close: []; removed: [id: string] }>();

const { confirm, alert } = useConfirm();
const saving = useSaving({ rows: true });
const rows = computed(() => bankFirst(props.methods));
const meta = (m: MyMethod) => [m.type === "card" ? "Card" : "Bank", m.isAutopay ? "Used by autopay" : null].filter(Boolean).join(" · ");
const AUTOPAY = "Autopay uses this account. Turn autopay off or choose another method first.";

async function remove(m: MyMethod) {
  if (m.isAutopay) return void (await alert({ title: "This one can't be removed yet", body: AUTOPAY }));
  const ok = await confirm({ title: `Remove ${savedMethodName(m)}?`, body: "Autopay does not use it.", confirmLabel: "Remove", destructive: true });
  if (!ok) return;
  await saving.run(m.id, async () => {
    try {
      await $fetch(`/api/org/money/my-methods/${m.id}`, { method: "DELETE", query: { orgId: props.orgId } });
      emit("removed", m.id);
      toast.success(`${savedMethodName(m)} removed`);
    } catch (e: any) {
      toast.error(failureReason(e, "It could not be removed. Try again."));
    }
  });
}
</script>

<template>
  <AppBottomSheet :open="open" title="Saved payment methods" :confirm-discard="false" close-button @update:open="(v: boolean) => !v && emit('close')">
    <div data-testid="saved-methods-sheet">
      <p v-if="!rows.length" class="text-sm t-text-muted">
        No saved methods. Leave "Use this next time" on when you pay, and it will be here.
      </p>
      <AppGroupedList v-else>
        <div v-for="m in rows" :key="m.id" class="flex min-h-11 items-center gap-3 py-2 pl-4 pr-2" data-testid="saved-method">
          <Icon :name="m.type === 'card' ? 'lucide:credit-card' : 'lucide:landmark'" class="h-5 w-5 shrink-0 t-text-muted" />
          <span class="min-w-0 flex-1">
            <span class="type-card block">{{ savedMethodName(m) }}</span>
            <span class="type-meta block">{{ meta(m) }}</span>
          </span>
          <DropdownMenu>
            <DropdownMenuTrigger as-child>
              <AppButton type="button" variant="ghost" size="icon" class="size-11 shrink-0" :disabled="saving.is(m.id)" :aria-label="`More actions for ${savedMethodName(m)}`">
                <Icon name="lucide:ellipsis" class="h-4 w-4" />
              </AppButton>
            </DropdownMenuTrigger>
            <!-- Above the sheet (z 70). -->
            <AppDropdownMenuContent align="end" class="z-[80]">
              <DropdownMenuItem class="min-h-11 text-destructive" data-testid="saved-method-remove" @select="remove(m)">Remove</DropdownMenuItem>
            </AppDropdownMenuContent>
          </DropdownMenu>
        </div>
      </AppGroupedList>
    </div>
  </AppBottomSheet>
</template>
