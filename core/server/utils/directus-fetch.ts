/**
 * `fetch` for the server's own calls to Directus, repeating a request Directus
 * was too busy to take.
 *
 * Why: Directus turns requests away while its one Node process is behind, with
 * a 503 "Under pressure". One heavy read sets it off: on 2026-12-11 the layout
 * read in directus-graphql.ts, which every new server instance makes, had 8 of
 * the 25 small reads beside it refused. The person saw a 500 for a busy moment.
 *
 *  - "Under pressure" is said before any work is done, so any request may
 *    repeat, a write included.
 *  - No answer at all (the connection failed, or a gateway's 502, 503, 504)
 *    repeats only for a read: GET, or a POST the caller says only reads (a
 *    GraphQL query). A write that lost its answer may have been applied, and
 *    repeating it could record a payment twice.
 *  - Everything else is the answer: a 4xx, or Directus's own 500, would say the
 *    same again.
 *  - A gateway's reply that is neither JSON nor text is answered as a JSON error
 *    with the same status. The SDK hands a reply it cannot read back to the
 *    caller as if it had worked: on 2026-12-30 an account "was added" from a 502.
 *  - The log names the method and path, never the query: a filter can hold an
 *    email address or an id.
 */
const UNANSWERED = new Set([502, 503, 504]);
/** The waits before each repeat. Directus samples its load every 250ms, so a shorter first wait meets the same refusal. */
export const DIRECTUS_REPEAT_WAITS_MS = [300, 900];

/** The reply as the SDK will refuse it: it only throws for a body it can read. */
function asError(res: Response): Response {
  if (/^(application\/(health\+)?json|text\/(plain|html))/i.test(res.headers.get("content-type") ?? "")) return res;
  const errors = [{ message: `Directus gave no answer (${res.status}).`, extensions: { code: "SERVICE_UNAVAILABLE" } }];
  return new Response(JSON.stringify({ errors }), { status: res.status, headers: { "content-type": "application/json" } });
}

const methodOf = (input: unknown, init?: RequestInit) =>
  String(init?.method ?? (input instanceof Request ? input.method : "GET")).toUpperCase();

function pathOf(input: unknown): string {
  const url = input instanceof Request ? input.url : String(input);
  try {
    return new URL(url).pathname;
  } catch {
    return "(unknown path)";
  }
}

/** The socket's own code (ECONNRESET, UND_ERR_SOCKET) sits on the error's `cause`. */
const codeOf = (e: any) => String(e?.cause?.code ?? e?.code ?? e?.name ?? "unknown");

async function isUnderPressure(res: Response): Promise<boolean> {
  if (res.status !== 503) return false;
  return (await res.clone().text().catch(() => "")).includes("Under pressure");
}

/** A stream can be sent once only. */
const canResend = (input: unknown, init?: RequestInit) =>
  !(input instanceof Request && input.body) && !(init?.body instanceof ReadableStream);

export async function directusFetch(
  input: string | URL | Request,
  init?: RequestInit,
  opts: { readOnly?: boolean } = {}
): Promise<Response> {
  const method = methodOf(input, init);
  const read = method === "GET" || opts.readOnly === true;
  const where = `[directus-fetch] ${method} ${pathOf(input)}`;

  for (let attempt = 0; ; attempt++) {
    let res: Response | null = null;
    let failure: unknown;
    let why: string;
    let repeatable = read;
    try {
      res = await fetch(input, init);
      if (!UNANSWERED.has(res.status)) return res;
      const busy = await isUnderPressure(res);
      why = busy ? "503 under pressure" : String(res.status);
      repeatable ||= busy;
    } catch (e) {
      failure = e;
      why = codeOf(e);
    }

    const wait = DIRECTUS_REPEAT_WAITS_MS[attempt];
    if (wait === undefined || !repeatable || init?.signal?.aborted || !canResend(input, init)) {
      console.error(`${where}: ${why}; gave up after ${attempt + 1}`);
      if (res) return asError(res);
      throw failure;
    }
    console.warn(`${where}: ${why}; repeating`);
    await res?.body?.cancel().catch(() => {});
    // A little spread, so requests refused together do not all come back together.
    await new Promise((r) => setTimeout(r, wait + Math.random() * wait * 0.5));
  }
}
