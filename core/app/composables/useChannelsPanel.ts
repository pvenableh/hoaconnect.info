// useChannelsPanel — global state for the slide-over Channels panel.
//
// Below 1024px Messages is chat you pop open over your current page: the
// header's Messages button toggles this panel, and deep links (notifications,
// search, "Message …") can open it on a specific channel. At 1024px and up
// Messages is a rail app with a page of its own (plan-earnest-shell-parity
// P3) and the panel is not mounted, so `open()` goes to that page instead.
import { WIDE_QUERY } from "#core/shared/layout/width-class";

const isOpen = ref(false);
const activeChannelSlug = ref<string | null>(null);

export const useChannelsPanel = () => {
  // Captured in setup: `open()` runs from click handlers, outside it.
  const nuxtApp = useNuxtApp();
  const { buildOrgPath } = useOrgNavigation();

  const wide = () => import.meta.client && typeof window.matchMedia === "function" && window.matchMedia(WIDE_QUERY).matches;

  const open = (channelSlug?: string | null) => {
    if (wide()) {
      const path = buildOrgPath(channelSlug ? `/admin/channels/${channelSlug}` : "/admin/channels");
      void nuxtApp.runWithContext(() => navigateTo(path));
      return;
    }
    if (channelSlug !== undefined) activeChannelSlug.value = channelSlug;
    isOpen.value = true;
  };
  const close = () => {
    isOpen.value = false;
  };
  const toggle = () => {
    if (!isOpen.value) return open();
    isOpen.value = false;
  };
  const setChannel = (slug: string | null) => {
    activeChannelSlug.value = slug;
  };

  return { isOpen, activeChannelSlug, open, close, toggle, setChannel };
};
