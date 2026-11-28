/**
 * Spotlight (⌘K) open state — shared so every affordance drives the one
 * dialog: the Nav search pill, the ⌘K / Ctrl-K shortcut, and the mobile menu.
 * The host is `<AppSpotlight />`, mounted once in the workspace layouts.
 *
 * `openWith(text)` opens it with the field already holding `text` — ⌘N opens
 * it on "new ", which the create verbs answer with every one this person may
 * run (session 7). The field reads the seed once, as it opens.
 */
export function useSpotlight() {
  const isOpen = useState<boolean>("spotlightOpen", () => false);
  const seed = useState<string>("spotlightSeed", () => "");
  return {
    isOpen,
    seed,
    open: () => (isOpen.value = true),
    openWith: (text: string) => {
      seed.value = text;
      isOpen.value = true;
    },
    close: () => (isOpen.value = false),
    toggle: () => (isOpen.value = !isOpen.value),
  };
}
