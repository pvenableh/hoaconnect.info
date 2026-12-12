/**
 * GET /money-docs/receipt/<transaction>?org= and /money-docs/year-end/<year>?org=
 * — where an owner's email links a receipt or year-end statement (2.6). The
 * PDFs are API routes that need a session, so a signed-out reader got a 401;
 * here they go to sign-in, which comes back, and then on to the PDF route,
 * which decides access.
 */
import { isMoneyDocPath, moneyDocApiPath } from "#core/shared/domains/redirects";

export default defineEventHandler(async (event) => {
  const url = getRequestURL(event);
  const path = `${url.pathname}${url.search}`;
  const api = isMoneyDocPath(path) ? moneyDocApiPath(path) : null;
  if (!api) throw createError({ statusCode: 404, statusMessage: "Not found" });
  const session = await getUserSession(event);
  if (!session.user) return sendRedirect(event, `/auth/login?redirect=${encodeURIComponent(path)}`, 302);
  return sendRedirect(event, api, 302);
});
