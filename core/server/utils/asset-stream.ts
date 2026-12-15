/**
 * Stream a Directus file to the browser with the app's token, once the caller
 * has decided the viewer may have it. Shared by the asset proxy
 * (`/api/directus/assets/:id`) and the routes that serve a file by what it is
 * attached to (a lease request's document).
 */
import type { H3Event } from "h3";

/** The only query params forwarded upstream — an allow-list, not a filter. */
const TRANSFORM_KEYS = ["width", "height", "fit", "quality", "format", "key", "download"] as const;

export async function streamDirectusFile(
  event: H3Event,
  file: { id: string; filename_download?: string | null },
  opts: {
    transforms?: boolean;
    /** Save it rather than show it: a member's own upload that could run as a page here (thread-files.ts). */
    attachment?: boolean;
  } = {}
) {
  const config = useRuntimeConfig();
  const url = config.directus?.url || config.public.directusUrl;
  const token = config.directus?.staticToken;

  const params = new URLSearchParams();
  if (opts.transforms !== false) {
    const incoming = getQuery(event);
    for (const key of TRANSFORM_KEYS) {
      const value = incoming[key];
      if (value !== undefined && value !== null && value !== "") {
        params.append(key, String(value));
      }
    }
  }
  const qs = params.toString();

  const upstream = await fetch(`${url}/assets/${file.id}${qs ? `?${qs}` : ""}`, {
    headers: { Authorization: `Bearer ${token}` },
  });
  if (!upstream.ok || !upstream.body) {
    throw createError({ statusCode: 502, statusMessage: "Could not read the file." });
  }

  const contentType = upstream.headers.get("content-type");
  if (contentType) setResponseHeader(event, "Content-Type", contentType);
  const length = Number(upstream.headers.get("content-length"));
  if (Number.isFinite(length) && length > 0) setResponseHeader(event, "Content-Length", length);
  const disposition = opts.attachment ? "attachment" : "inline";
  if (file.filename_download) {
    setResponseHeader(event, "Content-Disposition", `${disposition}; filename="${file.filename_download.replace(/"/g, "")}"`);
  } else if (opts.attachment) {
    setResponseHeader(event, "Content-Disposition", disposition);
  }
  // Shown or saved as the type it was stored as, never as what it looks like.
  setResponseHeader(event, "X-Content-Type-Options", "nosniff");
  // An SVG or a page opened on its own would run its scripts as the app. An
  // <img> ignores this, so pictures look the same.
  if (/html|[/+]xml/i.test(contentType ?? "")) setResponseHeader(event, "Content-Security-Policy", "script-src 'none'; sandbox");
  // A shared cache must never hold one member's document for the next visitor.
  setResponseHeader(event, "Cache-Control", "private, no-store");

  return sendStream(event, upstream.body as unknown as ReadableStream);
}
