import { directusErrorStatus } from "#core/server/utils/directus-error-status";
/**
 * Server API route for current user operations
 * GET: readMe() - Get current user data
 * PATCH: updateMe() - Update current user profile
 */

import { readMe, updateMe, type Query, type DirectusUser } from "@directus/sdk";
import type { Schema } from "#core/types/directus";

export default defineEventHandler(async (event) => {
  try {
    const method = event.method;
    const directus = await getUserDirectus(event);

    if (method === "GET") {
      // Get query parameters for fields
      const query = getQuery(event);
      const fields = (query.fields
        ? (query.fields as string).split(",")
        : ["*", "role.*"]) as unknown as Query<Schema, DirectusUser<Schema>>["fields"];

      const user = await directus.request(readMe({ fields }));

      return user;
    }

    if (method === "PATCH") {
      // Never let a profile save switch Directus's own per-notification email
      // back on (Session H) — the app's switch is `_email` in its preferences.
      const { email_notifications: _ignored, ...updates } = (await readBody(event)) || {};

      const user = await directus.request(updateMe(updates));

      return user;
    }

    throw createError({
      statusCode: 405,
      message: `Method ${method} not allowed`,
    });
  } catch (error: any) {
    console.error("User me API error:", error);

    throw createError({
      statusCode: directusErrorStatus(error),
      message: error.message || "Failed to process request",
    });
  }
});
