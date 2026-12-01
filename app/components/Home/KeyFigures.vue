<script setup lang="ts">
/**
 * HomeKeyFigures — the running admin's lead band: the community's day-to-day
 * figures in one Summary strip, each tapping through to the page that owns it.
 * Past due and open requests first, so they are on the first screen of a phone.
 *
 * Runs no queries of its own: everything comes from `useHomeGlances`, shared
 * with the chart rail and the widgets (one request per collection). A figure
 * hides when its module is off; a zero stays ("$0 past due" is good news).
 */
import { moneyShort } from "#core/shared/home/glances";

const { isEnabled } = useModules();
const { buildOrgPath } = useOrgNavigation();
const { selectedOrgId } = await useSelectedOrg();

const money = await useMoneyGlance(selectedOrgId);
const requests = await useRequestsGlance(selectedOrgId);
const members = await useMembersGlance(selectedOrgId);
const { total: unreadTotal, refresh: refreshUnread } = useChannelUnread();
onMounted(() => void refreshUnread());

const items = computed(() => {
  const out: { label: string; value: string | number; tone?: "bad"; to?: string; hint?: string }[] = [];
  if (isEnabled("payments")) {
    const n = money.pastDueCount.value;
    out.push({
      label: "Past due",
      value: moneyShort(money.pastDueTotal.value),
      hint: n ? `${n} charge${n === 1 ? "" : "s"}` : "nothing overdue",
      tone: money.pastDueTotal.value > 0 ? "bad" : undefined,
      to: buildOrgPath("/admin/payments"),
    });
  }
  if (isEnabled("requests")) {
    const stale = requests.stale.value;
    out.push({
      label: "Open",
      value: requests.open.value,
      hint: stale ? `${stale} over 30 days` : "requests",
      tone: stale > 0 ? "bad" : undefined,
      to: buildOrgPath("/admin/requests"),
    });
  }
  if (isEnabled("directory")) {
    out.push({ label: "Members", value: members.total.value, to: buildOrgPath("/admin/members") });
  }
  out.push({ label: "Unread", value: unreadTotal.value || 0 });
  return out;
});
</script>

<template>
  <AppSummaryStrip :items="items" data-testid="home-key-figures" />
</template>
