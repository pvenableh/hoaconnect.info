/**
 * Why a request failed, in words a person can read: the one helper every toast
 * and inline error goes through (`pnpm audit:raw-error-text` keeps it so).
 *
 * What an error looks like by the time a screen catches it:
 *
 * - A refused request is ofetch's FetchError. Its `message` is transport detail
 *   (`[POST] "/api/…": 422 Server Error`). The route's sentence is in the body,
 *   `data.message`: h3 copies `statusMessage` there when a route set only that.
 *   `data.statusMessage` is the literal "Server Error" when a route set only
 *   `message`, so it is read second and never shown as that.
 * - A dropped connection is the same FetchError with no body.
 * - A 500 is usually a catch-all route passing on whatever broke (`error.message`
 *   of a Directus or Node failure), so its text is not shown. A route that means
 *   its 500 to be read attaches `data` to it, as the transition route does.
 * - A Directus SDK error is not an Error: its reason is `errors[0].message`.
 * - An Error our own code threw speaks for itself. A TypeError or a DOMException
 *   is the browser's, not ours.
 */
const REQUEST_LINE = /\[[A-Z]+\] "|<no response>/;
const GENERIC = /^(internal )?server error$/i;
/** A runtime failure a route passed on as if it were a sentence. */
const RUNTIME_TEXT =
  /^(fetch failed|failed to fetch|load failed|networkerror|cannot (read|set) propert|cannot destructure|unexpected token|connect E[A-Z]+|read E[A-Z]+|getaddrinfo )|\bis not (a function|defined|iterable)\b/i;
const RUNTIME_ERRORS = new Set(["TypeError", "ReferenceError", "RangeError", "SyntaxError", "AbortError", "TimeoutError"]);

/** The text if a person can read it, else null. */
function readable(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const s = value.trim();
  return s && !REQUEST_LINE.test(s) && !GENERIC.test(s) && !RUNTIME_TEXT.test(s) ? s : null;
}

function isRuntimeError(error: object): boolean {
  if (typeof DOMException !== "undefined" && error instanceof DOMException) return true;
  return RUNTIME_ERRORS.has(String((error as { name?: unknown }).name));
}

export function failureReason(error: unknown, fallback: string): string {
  if (!error || typeof error !== "object") return readable(error) ?? fallback;
  const e = error as {
    data?: { statusCode?: unknown; message?: unknown; statusMessage?: unknown; data?: unknown; errors?: { message?: unknown }[] } | null;
    errors?: { message?: unknown }[];
    response?: { status?: unknown } | null;
    statusCode?: unknown;
    status?: unknown;
    statusMessage?: unknown;
    message?: unknown;
  };

  const status = Number(e.data?.statusCode ?? e.statusCode ?? e.status ?? e.response?.status);
  if (status !== 500 || e.data?.data) {
    const fromServer =
      readable(e.data?.message) ??
      readable(e.data?.statusMessage) ??
      readable(e.data?.errors?.[0]?.message) ??
      readable(e.errors?.[0]?.message);
    if (fromServer) return fromServer;
  }

  // No body and no Directus error: something this code threw, or a request that got no answer.
  if (e.errors || isRuntimeError(error) || REQUEST_LINE.test(String(e.message ?? ""))) return fallback;
  return readable(e.message) ?? readable(e.statusMessage) ?? fallback;
}

/**
 * True when the server answered "no" (a 4xx): asking again cannot change the answer,
 * so a screen shows the reason and a way back instead of a Try again button.
 * A dropped connection or a 5xx is a real load failure and keeps its retry.
 */
export function isRefusal(error: unknown): boolean {
  if (!error || typeof error !== "object") return false;
  const e = error as { data?: { statusCode?: unknown } | null; statusCode?: unknown; status?: unknown; response?: { status?: unknown } | null };
  const status = Number(e.data?.statusCode ?? e.statusCode ?? e.status ?? e.response?.status);
  return status >= 400 && status < 500 && status !== 408 && status !== 429;
}
