/**
 * A member sent away from a page their role cannot open (the `admin` and
 * `nav-gate` middleware) is told so once, then lands where they were sent
 * (Session 12 fix #16). The middleware marks the redirect; the app bar, which
 * is on every workspace page, says it on the client and clears the mark.
 *
 * A cookie, not useState: a denial decided during SSR is an HTTP redirect, a
 * new request with fresh state. It lives a minute and holds no data.
 */
export const ROLE_DENIED_MESSAGE = "That page is not for your role.";

const useRoleDeniedCookie = () => useCookie<string | null>("role-denied", { maxAge: 60, sameSite: "lax", default: () => null });

/** Mark the coming redirect as a role denial; returns the target unchanged. */
export function roleDeniedRedirect(to: string): string {
  useRoleDeniedCookie().value = "1";
  return to;
}

/** Show the message once for each denial (client only). */
export function useRoleDeniedNotice(show: (message: string) => void) {
  const denied = useRoleDeniedCookie();
  onMounted(() => {
    watch(
      denied,
      (v) => {
        if (!v) return;
        denied.value = null;
        show(ROLE_DENIED_MESSAGE);
      },
      { immediate: true }
    );
  });
}
