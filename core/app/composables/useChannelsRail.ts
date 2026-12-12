/**
 * Whether the app pill stays on screen in Messages at 1024px and up, ported
 * from Earnest's useChannelsRail. Hidden by default: the pill slides off the
 * bottom and the page runs to the window's foot. "Show app bar" in the roster's
 * ⋯ menu brings it back, and Messages then pads its foot for it. Below 1024px
 * the cookie says nothing: the pill is on the roster and away inside a thread.
 *
 * A cookie, not localStorage, so a reload of a Messages page renders the right
 * padding on the server and nothing jumps on hydration. The layout, the rail
 * and the roster's menu all read the one `useState`.
 */
export function useChannelsRail() {
  const cookie = useCookie<"shown" | "hidden">("channels-rail", {
    default: () => "hidden",
    maxAge: 60 * 60 * 24 * 365,
    sameSite: "lax",
  });

  const hidden = useState<boolean>("channels-rail-hidden", () => cookie.value !== "shown");

  function toggleRail() {
    hidden.value = !hidden.value;
    cookie.value = hidden.value ? "hidden" : "shown";
  }

  return { railHidden: readonly(hidden), toggleRail };
}
