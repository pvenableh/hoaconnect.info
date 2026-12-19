// Whether the open app's floor strip (App/FloorStrip.vue) is on screen. The
// strip names the page (its lit tab), so while it shows, the top bar keeps the
// community's name instead of handing over to the page's (App/Nav.vue).
// A count, not a flag: a keyed swap can mount the new strip before the old
// one has gone.
export function useFloorStripShown() {
  const count = useState<number>("floor-strip-mounted", () => 0);
  return {
    shown: computed(() => count.value > 0),
    register() {
      count.value++;
      return () => {
        count.value = Math.max(0, count.value - 1);
      };
    },
  };
}
