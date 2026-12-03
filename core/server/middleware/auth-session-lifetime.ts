/**
 * Ends a session `runtimeConfig.session.maxAge` after sign-in.
 *
 * nuxt-auth-utils 0.6 seals the session with Nuxt's `useSession`, which gives
 * the cookie a fresh maxAge on every write (sign-in, token refresh, org
 * switch), so a session in use would never end. Up to 0.5 it ended maxAge after
 * it began, refreshes or not, and this keeps that: a session whose `loggedInAt`
 * is older than maxAge is cleared, and the request goes on signed out.
 *
 * Only requests that carry the session cookie are checked, so a visitor without
 * one is not given a cookie here.
 */
export default defineEventHandler(async (event) => {
  const { session: sessionConfig } = useRuntimeConfig(event);
  const maxAge = Number(sessionConfig?.maxAge) || 0;
  if (!maxAge || !getCookie(event, sessionConfig?.name || "nuxt-auth-session")) return;

  const session = await getUserSession(event);
  const loggedInAt = Number(session.loggedInAt) || 0;
  if (loggedInAt && Date.now() - loggedInAt > maxAge * 1000) {
    await clearUserSession(event);
  }
});
