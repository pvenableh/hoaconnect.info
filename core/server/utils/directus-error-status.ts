/**
 * The HTTP status to answer with when a Directus call fails.
 *
 * The SDK throws `{ errors, response }`: the upstream status is on
 * `response.status`, not `statusCode`, so routes that read only `statusCode`
 * turned an expired token (401 upstream) into a 500 — and the client, seeing a
 * server error, never sent the person back to sign in. An h3 error keeps its own
 * `statusCode`; an auth code from Directus is a 401 whatever else it says.
 */
const AUTH_CODES = new Set(["TOKEN_EXPIRED", "INVALID_TOKEN", "INVALID_CREDENTIALS"]);

export function directusErrorStatus(error: unknown): number {
  const e = error as any;
  const code = e?.errors?.[0]?.extensions?.code;
  if (typeof code === "string" && AUTH_CODES.has(code)) return 401;
  const status = Number(e?.statusCode) || Number(e?.response?.status);
  return status >= 400 && status < 600 ? status : 500;
}
