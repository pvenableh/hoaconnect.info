/**
 * Server API route for resetting password
 * POST: Reset password with token
 */

import { passwordReset, createDirectus, rest } from "@directus/sdk";
import { assertDirectusOk } from "#core/server/utils/directus-ok";
import { publicErrorMessage } from "#core/server/utils/public-error-message";

export default defineEventHandler(async (event) => {
  try {
    const body = await readBody(event);
    const { token, password } = body;

    if (!token || !password) {
      throw createError({
        statusCode: 400,
        message: "Token and password are required",
      });
    }

    const config = useRuntimeConfig();

    // Create a public client (no authentication needed)
    const directus = createDirectus(config.directus.url).with(rest());

    // Reset password using SDK
    assertDirectusOk(await directus.request(passwordReset(token, password)));

    return {
      success: true,
      message: "Password reset successfully",
    };
  } catch (error: any) {
    console.error("Password reset error:", error?.errors ?? error);

    const status = error?.response?.status;
    if (!error?.statusCode && (!status || status >= 500)) {
      throw createError({
        statusCode: 503,
        message: "We couldn't reset your password just now. Please try again in a few minutes.",
      });
    }
    // A used, expired or garbled token: Directus's own wording ("Invalid
    // token.") doesn't tell the person what to do next.
    const code = error?.errors?.[0]?.extensions?.code;
    if (["INVALID_TOKEN", "TOKEN_EXPIRED", "INVALID_CREDENTIALS", "FORBIDDEN"].includes(code)) {
      throw createError({
        statusCode: 400,
        message: "This reset link is invalid or has expired. Request a new one.",
      });
    }

    throw createError({
      statusCode: error.statusCode || 400,
      message: publicErrorMessage(error, "Failed to reset password"),
    });
  }
});
