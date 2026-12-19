<script setup lang="ts">
/**
 * Board (docs/plan-community-simple.md §2.4): one page at `/board`, up to three tabs: Roster · Who handles
 * what · Ledger (`?tab=`). A tab shows when its feature is on and the viewer may open it (`tabsOf`), so
 * nothing here widens access. A resident reads the published roster (when the community shows its board),
 * the published register and the Ledger; a seat or admin gets the working register. Only an admin edits
 * the Roster (spec §7 point 6). The hub opens while any tab does; with none, it goes home.
 */
import { boardHandlesWorking, boardLedgerAdmin } from "#core/shared/board/hub";
import { tabsOf } from "#core/shared/nav/registry";

const nav = useNavContext();
await nav.ready();
const route = useRoute();
const slug = computed(() => route.params.slug as string);
const tabs = computed(() => tabsOf("board", nav.ctx.value));
if (!tabs.value.length) await navigateTo(`/${slug.value}`, { replace: true });

const active = computed(() => {
  const q = route.query.tab;
  const v = Array.isArray(q) ? q[0] : q;
  return tabs.value.some((t) => t.key === v) ? (v as string) : (tabs.value[0]?.key ?? "");
});
const working = computed(() => boardHandlesWorking(nav.ctx.value));
const ledgerAdmin = computed(() => boardLedgerAdmin(nav.ctx.value));
</script>

<template>
  <BoardRosterTab v-if="active === 'roster'">
    <template #tabs><AppTabStrip :items="tabs" label="Board" /></template>
  </BoardRosterTab>
  <BoardHandlesWorking v-else-if="active === 'handles' && working">
    <template #tabs><AppTabStrip :items="tabs" label="Board" /></template>
  </BoardHandlesWorking>
  <BoardHandlesPublished v-else-if="active === 'handles'">
    <template #tabs><AppTabStrip :items="tabs" label="Board" /></template>
  </BoardHandlesPublished>
  <PagesCommunityLedgerPage
    v-else-if="active === 'ledger' && ledgerAdmin"
    subtitle="What happened to your community, in the order it happened. Every entry is permanent — corrections are new entries, never edits. Entries marked board only are hidden from owners."
  >
    <template #tabs><AppTabStrip :items="tabs" label="Board" /></template>
  </PagesCommunityLedgerPage>
  <PagesCommunityLedgerPage
    v-else-if="active === 'ledger'"
    show-ask
    subtitle="What has happened to your community, in the order it happened. Nothing here can be edited or deleted — corrections are new entries."
  >
    <template #tabs><AppTabStrip :items="tabs" label="Board" /></template>
  </PagesCommunityLedgerPage>
</template>
