/**
 * The message a route may send back for a failure it caught.
 *
 * Our own h3 errors (they carry `statusCode`) were written for the caller and
 * keep their text. A Directus error keeps its message only when its code is
 * one a person can act on: bad credentials, an invalid form value, an expired
 * or invalid token. Anything else (a Directus 500 carries the SQL it ran, an
 * outage, a TypeError) answers `fallback`; log the detail on the server.
 */
const USER_FACING_CODES = new Set([
  "INVALID_CREDENTIALS",
  "INVALID_PAYLOAD",
  "FAILED_VALIDATION",
  "INVALID_TOKEN",
  "TOKEN_EXPIRED",
  "USER_SUSPENDED",
  "INVALID_OTP",
]);

export function publicErrorMessage(error: unknown, fallback: string): string {
  const e = error as any;
  if (e?.statusCode) return e.message || fallback;
  const code = e?.errors?.[0]?.extensions?.code;
  if (typeof code === "string" && USER_FACING_CODES.has(code)) return e.message || fallback;
  return fallback;
}
