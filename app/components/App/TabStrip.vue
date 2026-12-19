<script setup lang="ts">
/**
 * AppTabStrip — the tabs of a hub page, bound to the route (plan-community-simple §3).
 *
 * Each tab is `?tab=<key>` on the CURRENT path, so the strip works on the admin,
 * manager and member routes alike. The URL is the state: a refresh and a shared link
 * land on the same tab. An unknown or missing `?tab=` falls back to the first tab, and
 * the default tab keeps a clean URL. Pages pass the tabs the viewer may open (`tabsOf`).
 *
 * Like useTabQuery it replaces history (Back leaves the page). Draws with AppTabLine (the Liquid Glass v2 line and sliding bar); nothing here is restyled.
 */
import type { TabLineItem } from "./header-types";

export interface TabStripItem {
  key: string;
  label: string;
  count?: number;
  disabled?: boolean;
}

const props = withDefaults(defineProps<{ items: TabStripItem[]; label?: string; queryKey?: string }>(), {
  label: "Views",
  queryKey: "tab",
});

const route = useRoute();
const router = useRouter();

/** The active key: the query value when it names a tab, else the first tab. */
const active = computed(() => {
  const raw = route.query[props.queryKey];
  const v = Array.isArray(raw) ? raw[0] : raw;
  return typeof v === "string" && props.items.some((i) => i.key === v) ? v : (props.items[0]?.key ?? "");
});

defineExpose({ active });

/** The tab lives in the URL (shareable, survives refresh) and replaces rather than pushes, as useTabQuery does: Back leaves the page, not its tabs. */
function select(key: string) {
  if (key === active.value) return;
  const query = { ...route.query };
  if (key === props.items[0]?.key) delete query[props.queryKey];
  else query[props.queryKey] = key;
  router.replace({ path: route.path, query });
}

const lineItems = computed<TabLineItem[]>(() =>
  props.items.map((i) => ({ value: i.key, label: i.label, count: i.count, disabled: i.disabled })),
);
</script>

<template>
  <AppTabLine :items="lineItems" :model-value="active" :label="label" data-testid="tab-strip" @update:model-value="select" />
</template>
