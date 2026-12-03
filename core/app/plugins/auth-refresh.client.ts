/**
 * Auto-refresh plugin for authentication tokens
 *
 * This plugin monitors the user's session and automatically refreshes
 * the access token to keep users logged in indefinitely.
 *
 * Behavior:
 * - Proactively refreshes token every 10 minutes
 * - Also checks token expiration and refreshes if less than 5 minutes remain
 * - Refreshes token when user returns to tab (visibility change)
 * - Handles errors gracefully and redirects to login if refresh fails
 * - Keeps users logged in even when idle
 */

export default defineNuxtPlugin(() => {
  const { loggedIn, fetch: fetchSession, clear, session } = useUserSession();
  const router = useRouter();

  let checkInterval: ReturnType<typeof setInterval> | null = null;
  let proactiveRefreshInterval: ReturnType<typeof setInterval> | null = null;
  let isRefreshing = false;
  let visibilityHandler: (() => void) | null = null;
  let initialCheckTimeout: ReturnType<typeof setTimeout> | null = null;

  // Track if we're in the initial login transition to avoid redundant fetches
  const isInitialLoginTransition = ref(false);

  const refreshToken = async () => {
    if (isRefreshing) {
      console.log('[auth-refresh] Already refreshing, skipping...');
      return;
    }

    try {
      isRefreshing = true;
      console.log('[auth-refresh] Refreshing token...');

      try {
        const response = await $fetch('/api/auth/refresh', { method: 'POST' });
        if (!(response as any)?.success) throw new Error('Token refresh failed');
      } catch (firstErr) {
        // Transient failure or a refresh-token ROTATION RACE (a background refresh,
        // a concurrent request, or another tab may have just rotated the token).
        // Wait briefly and retry ONCE — by then the session cookie holds the winning
        // token — before giving up and logging the user out.
        console.warn('[auth-refresh] Refresh failed once, retrying…', firstErr);
        await new Promise((resolve) => setTimeout(resolve, 1500));
        const retry = await $fetch('/api/auth/refresh', { method: 'POST' });
        if (!(retry as any)?.success) throw new Error('Token refresh failed', { cause: firstErr });
      }

      console.log('[auth-refresh] Token refreshed successfully');
      await fetchSession(); // Fetch updated session
    } catch (error: any) {
      console.error('[auth-refresh] Failed to refresh token (after retry):', error);

      // Tolerate-the-race: re-read the cookie. If a sibling request or another tab
      // already rotated the token (so expiresAt sits comfortably in the future),
      // we're still logged in — do NOT tear down. (Earnest §5.)
      try { await fetchSession(); } catch { /* ignore */ }
      if (loggedIn.value && (session.value?.expiresAt ?? 0) > Date.now() + 30_000) {
        console.log('[auth-refresh] A sibling refresh already rotated the token; session still valid.');
        return;
      }

      // Only tear down on a DEFINITIVE dead token (server returns 401). A transient
      // failure — 503 / network / timeout — keeps the session; the next tick retries.
      const status = error?.status ?? error?.statusCode ?? error?.response?.status ?? error?.data?.statusCode;
      if (status !== 401) {
        console.warn(`[auth-refresh] Transient refresh failure (status ${status}); keeping session, will retry.`);
        return;
      }

      // Genuinely dead — clear and (on a protected route) redirect to login.
      await clear();

      // Only force a redirect to login when on a PROTECTED route. On public pages
      // — an org's landing (/ or /{slug}), board/signup/request-join, or /auth/* —
      // leave the visitor where they are; route middleware will gate any protected
      // navigation. Avoids yanking a public visitor (or a logged-in member idly
      // viewing the landing) to login when a background refresh fails.
      const r = router.currentRoute.value;
      const slug = r.params.slug as string | undefined;
      const isLandingRoot = r.path === '/' || (!!slug && r.path === `/${slug}`);
      const isPublicSub = !!slug && /^\/[^/]+\/(board|signup|request-join)(\/|$)/.test(r.path);
      const isAuthRoute = r.path.startsWith('/auth');
      if (!isLandingRoot && !isPublicSub && !isAuthRoute) {
        await router.push('/auth/login');
      }
    } finally {
      isRefreshing = false;
    }
  };

  const checkAndRefreshToken = async () => {
    // Skip if not logged in
    if (!loggedIn.value) {
      return;
    }

    try {
      // Fetch current session to get expiration time
      await fetchSession();

      // Get expiration time from session data
      const expiresAt = session.value?.expiresAt;

      if (!expiresAt) {
        // Session exists but missing expiration time - this can happen with old sessions
        // Trigger a refresh to establish the expiration time (only log once)
        if (!sessionStorage.getItem('auth-refresh-missing-expiry-logged')) {
          console.log('[auth-refresh] No expiration time found in session, triggering refresh to establish it');
          sessionStorage.setItem('auth-refresh-missing-expiry-logged', 'true');
        }
        await refreshToken();
        return;
      }

      // Clear the logged flag since we now have expiration
      sessionStorage.removeItem('auth-refresh-missing-expiry-logged');

      const now = Date.now();
      const timeUntilExpiry = expiresAt - now;
      const minutesUntilExpiry = Math.floor(timeUntilExpiry / 60000);

      console.log(`[auth-refresh] Token expires in ${minutesUntilExpiry} minutes`);

      // Refresh if less than 5 minutes until expiry
      if (timeUntilExpiry < 5 * 60 * 1000) {
        console.log('[auth-refresh] Token expiring soon, refreshing immediately...');
        await refreshToken();
      }
    } catch (error) {
      console.error('[auth-refresh] Error checking token expiration:', error);
    }
  };

  // Start monitoring when logged in
  watch(loggedIn, (isLoggedIn, wasLoggedIn) => {
    if (isLoggedIn) {
      console.log('[auth-refresh] Starting token refresh monitoring');

      // Clear any pending initial check timeout
      if (initialCheckTimeout) {
        clearTimeout(initialCheckTimeout);
        initialCheckTimeout = null;
      }

      // Delay initial check to avoid redundant fetches during login transition
      // This gives the app time to complete navigation and initial data loading
      const isNewLogin = !wasLoggedIn;
      if (isNewLogin) {
        isInitialLoginTransition.value = true;
        console.log('[auth-refresh] New login detected, delaying initial token check...');
        initialCheckTimeout = setTimeout(() => {
          isInitialLoginTransition.value = false;
          console.log('[auth-refresh] Initial login transition complete, starting token checks');
          checkAndRefreshToken();
        }, 3000); // 3 second delay to let initial navigation complete
      } else {
        // Already logged in (e.g., page refresh), check immediately
        checkAndRefreshToken();
      }

      // Check every minute for expiration
      if (!checkInterval) {
        checkInterval = setInterval(checkAndRefreshToken, 60 * 1000); // Check every minute
      }

      // Proactively refresh every 10 minutes to keep session alive
      if (!proactiveRefreshInterval) {
        proactiveRefreshInterval = setInterval(() => {
          console.log('[auth-refresh] Proactive refresh (10-minute interval)');
          refreshToken();
        }, 10 * 60 * 1000); // Refresh every 10 minutes
      }

      // Check and refresh token when user returns to tab
      // This handles cases where browser throttles timers in background tabs
      if (!visibilityHandler) {
        visibilityHandler = () => {
          if (document.visibilityState === 'visible' && loggedIn.value && !isInitialLoginTransition.value) {
            console.log('[auth-refresh] Tab became visible, checking token...');
            checkAndRefreshToken();
          }
        };
        document.addEventListener('visibilitychange', visibilityHandler);
      }
    } else {
      // Stop monitoring when logged out
      console.log('[auth-refresh] Stopping token refresh monitoring');

      if (initialCheckTimeout) {
        clearTimeout(initialCheckTimeout);
        initialCheckTimeout = null;
      }

      if (checkInterval) {
        clearInterval(checkInterval);
        checkInterval = null;
      }

      if (proactiveRefreshInterval) {
        clearInterval(proactiveRefreshInterval);
        proactiveRefreshInterval = null;
      }

      if (visibilityHandler) {
        document.removeEventListener('visibilitychange', visibilityHandler);
        visibilityHandler = null;
      }

      isInitialLoginTransition.value = false;
    }
  }, { immediate: true });

  // Cleanup on app unmount
  if (import.meta.client) {
    window.addEventListener('beforeunload', () => {
      if (initialCheckTimeout) {
        clearTimeout(initialCheckTimeout);
      }
      if (checkInterval) {
        clearInterval(checkInterval);
      }
      if (proactiveRefreshInterval) {
        clearInterval(proactiveRefreshInterval);
      }
      if (visibilityHandler) {
        document.removeEventListener('visibilitychange', visibilityHandler);
      }
    });
  }
});
