<!--
  Setup › Payments, "Paying from a link" (docs/spec-pay-link.md §6.4, package
  3.1b). Admin only: the summary route answers admins alone, and the section
  stays hidden until it does (and when the platform has links off).
  The switch writes modules.pay_links through its own route, which also
  writes the ledger entry; Turn Off Every Link revokes every link (D-104).
-->
<template>
  <section v-if="summary && summary.available" class="space-y-2" aria-labelledby="payment-settings-links" data-testid="pay-links-section">
    <h2 id="payment-settings-links" class="type-meta px-4">Paying from a link</h2>
    <AppGroupedList as="ul">
      <li>
        <AppGroupedRow icon="lucide:link" title="Owners can pay from a link without signing in">
          <template #trailing>
            <AppSwitch
              :model-value="saving.choice('switch', summary.on)"
              :disabled="saving.active.value"
              aria-label="Owners can pay from a link without signing in"
              data-testid="pay-links-switch"
              @update:model-value="setOn"
            />
          </template>
        </AppGroupedRow>
      </li>
      <li>
        <AppGroupedRow icon="lucide:list-checks" :title="activeLabel" data-testid="pay-links-active" />
      </li>
    </AppGroupedList>
    <p class="type-meta px-4">Each email and statement carries a link that shows only what that home owes. Links work for 60 days.</p>
    <p v-if="summary.active > 0" class="px-4">
      <AppButton type="button" variant="destructive" size="sm" :saving="saving.is('revoke')" :disabled="saving.active.value" data-testid="pay-links-revoke-all" @click="revokeAll">
        Turn Off Every Link
      </AppButton>
    </p>
  </section>
</template>

<script setup lang="ts">
import { toast } from "vue-sonner";

const props = defineProps<{ orgId: string }>();

interface PayLinkSummary {
  on: boolean;
  available: boolean;
  active: number;
}

const { confirm } = useConfirm();
const saving = useSaving();

// A non-admin gets 403 and `data` stays null: the section is not shown.
const { data: summary, refresh } = useFetch<PayLinkSummary | null>("/api/org/money/pay-links/summary", {
  query: computed(() => ({ orgId: props.orgId })),
  server: false,
  default: () => null,
});

const links = (n: number) => `${n.toLocaleString("en-US")} link${n === 1 ? "" : "s"}`;
const activeLabel = computed(() => `${links(summary.value?.active ?? 0)} active`);

const message = (e: unknown, fallback: string) => (e as { data?: { message?: string } })?.data?.message || fallback;

async function setOn(on: boolean) {
  await saving.run(
    "switch",
    async () => {
      try {
        await $fetch("/api/org/money/pay-links/switch", { method: "POST", body: { orgId: props.orgId, on } });
        if (summary.value) summary.value = { ...summary.value, on };
        toast.success(on ? "Owners can pay from a link" : "Paying from a link is off");
      } catch (e) {
        toast.error(message(e, "Couldn't change paying from a link"));
      }
    },
    { choice: on }
  );
}

async function revokeAll() {
  const n = summary.value?.active ?? 0;
  const ok = await confirm({
    title: `Turn off all ${n.toLocaleString("en-US")} pay ${n === 1 ? "link" : "links"}?`,
    body: "Letters and emails already sent stop working. New ones will carry new links.",
    confirmLabel: "Turn Off Every Link",
    destructive: true,
  });
  if (!ok) return;
  await saving.run("revoke", async () => {
    try {
      // The count includes expired links, which could still ask for a new one.
      await $fetch("/api/org/money/pay-links/revoke", { method: "POST", body: { orgId: props.orgId, all: true } });
      toast.success("Every pay link is turned off");
      await refresh();
    } catch (e) {
      toast.error(message(e, "Couldn't turn off the links"));
    }
  });
}
</script>
