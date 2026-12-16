/**
 * A voicemail's audio, fetched from Twilio and played through our route
 * (docs/spec-phone-line.md §9.3, §10.2). It is not copied or exported.
 *
 * The address is built ONLY from two stored ids, each matched against Twilio's
 * shape; nothing in it comes from the request. The platform's credentials sign
 * the fetch; the caller never sees them.
 */

const SUB_SID = /^AC[0-9a-f]{32}$/;
const RECORDING_SID = /^RE[0-9a-f]{32}$/;

/** `https://api.twilio.com/2010-04-01/Accounts/{sub}/Recordings/{RE}.mp3`, or null if either id is malformed. */
export function recordingUrl(subAccountSid: unknown, recordingSid: unknown): string | null {
  if (typeof subAccountSid !== "string" || typeof recordingSid !== "string") return null;
  if (!SUB_SID.test(subAccountSid) || !RECORDING_SID.test(recordingSid)) return null;
  return `https://api.twilio.com/2010-04-01/Accounts/${subAccountSid}/Recordings/${recordingSid}.mp3`;
}

/** A `Range` header we pass on: `bytes=a-b` forms only. Anything else is dropped. */
export function cleanRange(value: unknown): string | null {
  return typeof value === "string" && /^bytes=\d*-\d*$/.test(value.trim()) && value.trim() !== "bytes=-" ? value.trim() : null;
}

const PASS = ["content-type", "content-length", "content-range", "accept-ranges"] as const;

/**
 * Stream the recording. Answers `audio/mpeg`, `Cache-Control: private, no-store`,
 * and passes `Range` through (206 and `Content-Range` come back as Twilio sent them).
 * Errors: 404 when the ids are malformed or Twilio has no such recording; 502
 * `provider` when Twilio fails or cannot be reached.
 */
export async function streamRecording(subAccountSid: unknown, recordingSid: unknown, range: unknown): Promise<Response> {
  const url = recordingUrl(subAccountSid, recordingSid);
  if (!url) throw createError({ statusCode: 404, statusMessage: "Not found" });
  const config = useRuntimeConfig();
  const sid = String(config.twilioAccountSid ?? "");
  const token = String(config.twilioAuthToken ?? "");
  if (!sid || !token) throw createError({ statusCode: 503, statusMessage: "Phone service isn't set up on this server yet.", data: { reason: "not_configured" } });

  const headers: Record<string, string> = { Authorization: `Basic ${Buffer.from(`${sid}:${token}`).toString("base64")}` };
  const r = cleanRange(range);
  if (r) headers.Range = r;

  let upstream: Response;
  try {
    upstream = await fetch(url, { headers, redirect: "follow" });
  } catch {
    console.error("[phone-recordings] fetch failed");
    throw createError({ statusCode: 502, statusMessage: "We couldn't load this message. Try again.", data: { reason: "provider" } });
  }
  if (upstream.status === 404) throw createError({ statusCode: 404, statusMessage: "Not found" });
  if (!upstream.ok) {
    console.error(`[phone-recordings] Twilio answered ${upstream.status}`);
    throw createError({ statusCode: 502, statusMessage: "We couldn't load this message. Try again.", data: { reason: "provider" } });
  }
  const out = new Headers();
  for (const h of PASS) {
    const v = upstream.headers.get(h);
    if (v) out.set(h, v);
  }
  out.set("Content-Type", "audio/mpeg");
  out.set("Cache-Control", "private, no-store");
  if (!out.has("Accept-Ranges")) out.set("Accept-Ranges", "bytes");
  return new Response(upstream.body, { status: upstream.status === 206 ? 206 : 200, headers: out });
}
