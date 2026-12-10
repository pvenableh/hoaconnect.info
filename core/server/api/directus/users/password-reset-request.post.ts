/**
 * Server API route for requesting password reset
 * POST: Send password reset email (Directus renders and sends it)
 */

import { passwordRequest, createDirectus, rest } from "@directus/sdk";
import { assertDirectusOk } from "#core/server/utils/directus-ok";
import { isLocalHost } from "#core/shared/domains/host";
import { rateLimit, clientIp } from "#core/server/utils/rate-limit";

const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const WINDOW_MS = 15 * 60 * 1000;

export default defineEventHandler(async (event) => {
  const body = await readBody(event);
  const email = typeof body?.email === "string" ? body.email.trim() : "";

  if (!EMAIL.test(email)) {
    throw createError({ statusCode: 400, message: "A valid email address is required" });
  }

  // Counted whether or not the account exists, so a 429 says nothing about it.
  if (
    !rateLimit(`pwreset:ip:${clientIp(event)}`, 20, WINDOW_MS) ||
    !rateLimit(`pwreset:email:${email.toLowerCase()}`, 5, WINDOW_MS)
  ) {
    throw createError({ statusCode: 429, message: "Too many reset requests. Try again in a few minutes." });
  }

  const config = useRuntimeConfig();
  // The link carries a token, and Directus's allow-list holds https URLs: an
  // APP_URL typed as http would be refused and no email sent.
  const appUrl = new URL(String(config.public.appUrl));
  if (!isLocalHost(appUrl.hostname)) appUrl.protocol = "https:";
  const resetUrl = new URL("/auth/reset-password", appUrl).href;

  try {
    // Create a public client (no authentication needed)
    const directus = createDirectus(config.directus.url).with(rest());
    assertDirectusOk(await directus.request(passwordRequest(email, resetUrl)));
  } catch (error: any) {
    // Directus answers the same for an unknown address, so an error here is
    // about the service or our configuration, never about the account.
    const status = error?.response?.status;
    console.error(`Password reset request failed (status ${status ?? "none"}, reset URL ${resetUrl}):`, error?.errors ?? error);

    if (!status || status >= 500) {
      throw createError({
        statusCode: 503,
        message: "We couldn't send the email just now. Please try again in a few minutes.",
      });
    }
    // A 4xx is almost always the reset URL missing from Directus's
    // PASSWORD_RESET_URL_ALLOW_LIST: no email went out. The log above is how
    // we find out; the caller still gets the neutral answer.
  }

  return {
    success: true,
    message: "If the email exists, a reset link has been sent",
  };
});
