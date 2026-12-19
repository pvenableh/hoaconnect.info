/**
 * The Meetings hub's tabs (docs/plan-community-simple.md §2.1, spec §3): Upcoming · Past and minutes ·
 * Presentations (for whoever runs meetings), from the registry (`tabsOf("meetings")`), so a tab carries exactly
 * the access of the entries it is made from. The tab is `?tab=`; an unknown key (the old `?tab=meetings`) reads
 * as the first tab, Upcoming.
 */
import { tabsOf } from "#core/shared/nav/registry";

export function useMeetingsTabs(opts: { member?: boolean } = {}) {
  const route = useRoute();
  const router = useRouter();
  const nav = useNavContext();
  // The member page has no deck list: decks open from their meeting there.
  const tabs = computed(() => tabsOf("meetings", nav.ctx.value).filter((t) => !opts.member || t.key !== "presentations"));
  const active = computed<string>(() => {
    const q = route.query.tab;
    const v = Array.isArray(q) ? q[0] : q;
    return tabs.value.some((t) => t.key === v) ? (v as string) : (tabs.value[0]?.key ?? "upcoming");
  });
  /** Go to a tab, as the strip does (replace, the default tab with a clean URL). */
  function go(key: string) {
    const query: Record<string, any> = { ...route.query };
    if (key === tabs.value[0]?.key) delete query.tab;
    else query.tab = key;
    return router.replace({ path: route.path, query });
  }
  return { tabs, active, go };
}
