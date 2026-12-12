/**
 * The server's "not this person" answer (docs/plan-ai-access.md §3): a 403
 * whose data is `{ ai: surface, why }`. The client reads it in one place, the
 * fetch wrapper below, so no component has to recognise it.
 */
import { AI_SURFACES, type AiSurface } from "./access";

/** The surface a 403 body refuses, or null for any other 403. */
export function refusedSurface(body: unknown): AiSurface | null {
  const data = (body as { data?: { ai?: unknown; why?: unknown } } | null)?.data;
  return data?.why && AI_SURFACES.includes(data.ai as AiSurface) ? (data.ai as AiSurface) : null;
}

/**
 * `fetch`, reporting every refusal before the caller sees the response, so the
 * surface is already off when the caller's own error handling runs. `orgOf` is
 * read as the request leaves: a late answer for a community the person has left
 * is reported under that community.
 */
export function watchAiRefusals(
  fetchImpl: typeof fetch,
  orgOf: () => string | null,
  onRefused: (orgId: string, surface: AiSurface) => void,
): typeof fetch {
  return async (...args: Parameters<typeof fetch>) => {
    const orgId = orgOf();
    const res = await fetchImpl(...args);
    if (res.status === 403 && orgId) {
      // A clone: the caller still reads the body.
      const surface = refusedSurface(await res.clone().json().catch(() => null));
      if (surface) onRefused(orgId, surface);
    }
    return res;
  };
}
