<!--
  PaymentHouseholdPayLink — the household sheet's "Pay link" row
  (docs/spec-pay-link.md §6.3): what the home's link has done, and behind ⋯,
  Copy Pay Link and Turn Off This Home's Links. For the people who may record
  money; the routes check the same.
-->
<script setup lang="ts">
import { toast } from "vue-sonner";
import type { PayLinkStatus } from "#core/shared/billing/pay-link-status";

const props = defineProps<{
  orgId: string;
  memberId: string;
  /** "Unit 201", or the household's name: said in the confirm. */
  home: string;
}>();

const { confirm } = useConfirm();
const status = ref<(PayLinkStatus & { units?: string[] }) | null>(null);
const busy = ref(false);
/** Shown when the clipboard refused, so the link can still be copied by hand. */
const shownUrl = ref("");

async function load() {
  const { orgId, memberId } = props;
  try {
    const next = await $fetch<PayLinkStatus & { units?: string[] }>("/api/org/money/pay-links/household", { query: { orgId, memberId } });
    if (memberId === props.memberId) status.value = next;
  } catch {
    status.value = null;
  }
}
watch(
  () => props.memberId,
  () => {
    status.value = null;
    shownUrl.value = "";
    void load();
  },
  { immediate: true },
);

const why = (e: any, fallback: string): string => e?.data?.message || fallback;

async function copy() {
  if (busy.value) return;
  busy.value = true;
  try {
    const { url } = await $fetch<{ url: string }>("/api/org/money/pay-links/copy", { method: "POST", body: { orgId: props.orgId, memberId: props.memberId } });
    try {
      await navigator.clipboard.writeText(url);
      shownUrl.value = "";
      toast.success("Pay link copied");
    } catch {
      shownUrl.value = url;
    }
    await load();
  } catch (e) {
    toast.error(why(e, "The link could not be copied."));
  } finally {
    busy.value = false;
  }
}

async function turnOff() {
  const ok = await confirm({
    // The link covers every unit of the household, which the desk's label may not list.
    title: `Turn off the pay links for ${status.value?.units?.length ? status.value.units.join(", ") : props.home}?`,
    body: "Any letter or email already sent stops working. The next one will carry a new link.",
    confirmLabel: "Turn Off",
    destructive: true,
  });
  if (!ok || busy.value) return;
  busy.value = true;
  try {
    await $fetch("/api/org/money/pay-links/revoke", { method: "POST", body: { orgId: props.orgId, memberId: props.memberId } });
    shownUrl.value = "";
    toast.success("This home's pay links are off");
    await load();
  } catch (e) {
    toast.error(why(e, "The links could not be turned off."));
  } finally {
    busy.value = false;
  }
}
</script>

<template>
  <div v-if="status" class="space-y-2" data-testid="household-pay-link">
    <!-- The words wrap: a grouped row's one meta line would cut them at phone width. -->
    <AppGroupedList as="ul" aria-label="Pay link">
      <li class="flex items-center gap-3 py-3 px-4">
        <span class="min-w-0 flex-1">
          <span class="type-card block">Pay link</span>
          <span class="type-meta block" data-testid="pay-link-status">{{ status.words }}</span>
        </span>
        <DropdownMenu>
          <DropdownMenuTrigger as-child>
            <AppButton variant="ghost" size="icon-sm" class="h-11 w-11" aria-label="Pay link actions" title="Pay link actions" :disabled="busy">
              <Icon name="lucide:more-horizontal" />
            </AppButton>
          </DropdownMenuTrigger>
          <AppDropdownMenuContent align="end">
            <DropdownMenuItem data-testid="pay-link-copy" @click="copy">Copy Pay Link</DropdownMenuItem>
            <DropdownMenuItem v-if="status.state === 'active'" data-testid="pay-link-off" @click="turnOff">Turn Off This Home's Links</DropdownMenuItem>
          </AppDropdownMenuContent>
        </DropdownMenu>
      </li>
    </AppGroupedList>
    <p v-if="shownUrl" class="type-meta t-text-muted break-all select-all px-4" data-testid="pay-link-url">{{ shownUrl }}</p>
  </div>
</template>
