/**
 * The SDK RESOLVES with the raw Response when an error reply isn't JSON (a
 * proxy's 502 page, say), so "it didn't throw" doesn't mean Directus did it.
 */
export function assertDirectusOk(result: unknown): void {
  if (result instanceof Response && !result.ok) throw { response: result };
}
