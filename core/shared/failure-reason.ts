/**
 * Why a request failed, in the server's words where it gave any.
 *
 * ofetch's own `message` is transport detail (`[POST] "/api/…": 500 Server
 * Error`); the reason an H3 route threw sits in the response body
 * (`data.message`). A Directus SDK error is not an Error at all: its reason is
 * `errors[0].message`. Anything else falls back to `fallback`.
 */
const OFETCH_LINE = /^\[(GET|HEAD|POST|PUT|PATCH|DELETE|OPTIONS)\] "/;

function text(value: unknown): string | null {
  return typeof value === "string" && value.trim() ? value.trim() : null;
}

export function failureReason(error: unknown, fallback: string): string {
  if (!error || typeof error !== "object") return text(error) ?? fallback;
  const e = error as {
    data?: { message?: unknown; statusMessage?: unknown; errors?: { message?: unknown }[] } | null;
    errors?: { message?: unknown }[];
    statusMessage?: unknown;
    message?: unknown;
  };
  const fromBody =
    text(e.data?.message) ?? text(e.data?.statusMessage) ?? text(e.data?.errors?.[0]?.message);
  if (fromBody) return fromBody;
  const fromDirectus = text(e.errors?.[0]?.message);
  if (fromDirectus) return fromDirectus;
  const own = text(e.message);
  if (own && !OFETCH_LINE.test(own)) return own;
  return fallback;
}
