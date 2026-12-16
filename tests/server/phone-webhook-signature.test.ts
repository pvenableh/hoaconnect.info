/**
 * The Twilio signature check and `twilioRoute` (docs/spec-phone-line.md §6.1, §7).
 * Signatures are made in the test with Twilio's own signer; the check is the
 * real one. Enforced in every environment: there is no bypass to test.
 */
import Twilio from "twilio";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { APP_URL, MAIN_TOKEN, ORG, OTHER, OTHER_SUB_SID, SUB_SID, config, db, stubPhoneGlobals } from "./__fixtures__/phone-db";
import { connectionKeysFromRuntime, sealSecret } from "#core/server/utils/connection-secrets";

vi.mock("@directus/sdk", async () => (await import("./__fixtures__/phone-db")).sdkMock);

const { twilioRoute, verifyTwilioRequest } = await import("#core/server/utils/twilio-webhook");

const SUB_TOKEN = "sub-token-one";
const OTHER_TOKEN = "sub-token-two";
const PATH = "/api/twilio/voice?line=line-1";

interface Fake {
  node: { req: { url: string; headers: Record<string, string> } };
  _res: { status: number; headers: Record<string, string> };
  _raw: string;
}

function makeEvent(opts: { path?: string; fields: Record<string, string>; signature?: string | null; headers?: Record<string, string> }): Fake {
  const raw = new URLSearchParams(opts.fields).toString();
  const headers: Record<string, string> = { ...(opts.headers ?? {}) };
  if (opts.signature) headers["x-twilio-signature"] = opts.signature;
  return { node: { req: { url: opts.path ?? PATH, headers } }, _res: { status: 200, headers: {} }, _raw: raw };
}

const sign = (token: string, path: string, fields: Record<string, string>, origin = APP_URL) => Twilio.getExpectedTwilioSignature(token, origin + path, fields);

let logged: string[];

beforeEach(() => {
  stubPhoneGlobals();
  vi.stubGlobal("getHeader", (e: Fake, name: string) => e.node.req.headers[name.toLowerCase()]);
  vi.stubGlobal("readRawBody", async (e: Fake) => e._raw);
  vi.stubGlobal("setResponseStatus", (e: Fake, s: number) => void (e._res.status = s));
  vi.stubGlobal("setResponseHeader", (e: Fake, k: string, v: string) => void (e._res.headers[k] = v));
  const keys = connectionKeysFromRuntime();
  db.rows("phone_accounts").push(
    { id: "pa-1", organization: ORG, twilio_subaccount_sid: SUB_SID, twilio_subaccount_token: sealSecret(SUB_TOKEN, ORG, keys).sealed, key_version: keys.current.version, blocked_month: null },
    { id: "pa-2", organization: OTHER, twilio_subaccount_sid: OTHER_SUB_SID, twilio_subaccount_token: sealSecret(OTHER_TOKEN, OTHER, keys).sealed, key_version: keys.current.version }
  );
  logged = [];
  for (const level of ["log", "info", "warn", "error"] as const) vi.spyOn(console, level).mockImplementation((...a: unknown[]) => void logged.push(a.map(String).join(" ")));
});

afterEach(() => vi.restoreAllMocks());

const fields = (over: Record<string, string> = {}) => ({ AccountSid: SUB_SID, CallSid: `CA${"1".repeat(32)}`, From: "+15555550101", Digits: "1", ...over });

async function run(e: Fake, handler = vi.fn(async () => "<Response/>"), kind?: "caller" | "callback") {
  const out = await twilioRoute(e as any, handler as any, { kind });
  return { out, handler, status: e._res.status, headers: e._res.headers };
}

describe("the signature", () => {
  it("is accepted when signed with the sub-account's token", async () => {
    const f = fields();
    const { handler, status } = await run(makeEvent({ fields: f, signature: sign(SUB_TOKEN, PATH, f) }));
    expect(status).toBe(200);
    expect(handler).toHaveBeenCalledTimes(1);
  });

  it("is accepted when signed with the main token", async () => {
    const f = fields();
    const { handler } = await run(makeEvent({ fields: f, signature: sign(MAIN_TOKEN, PATH, f) }));
    expect(handler).toHaveBeenCalledTimes(1);
  });

  it("is refused when signed with another community's sub-account token", async () => {
    const f = fields();
    const { handler, status } = await run(makeEvent({ fields: f, signature: sign(OTHER_TOKEN, PATH, f) }));
    expect(status).toBe(403);
    expect(handler).not.toHaveBeenCalled();
  });

  it("is refused when a field is changed after signing", async () => {
    const f = fields();
    const sig = sign(SUB_TOKEN, PATH, f);
    const { handler, status } = await run(makeEvent({ fields: { ...f, Digits: "2" }, signature: sig }));
    expect(status).toBe(403);
    expect(handler).not.toHaveBeenCalled();
  });

  it("is refused when a field is added after signing", async () => {
    const f = fields();
    const { status } = await run(makeEvent({ fields: { ...f, Extra: "x" }, signature: sign(SUB_TOKEN, PATH, f) }));
    expect(status).toBe(403);
  });

  it("is refused when the query is changed", async () => {
    const f = fields();
    const sig = sign(SUB_TOKEN, PATH, f);
    const { status } = await run(makeEvent({ path: "/api/twilio/voice?line=line-2", fields: f, signature: sig }));
    expect(status).toBe(403);
  });

  it("is refused without the header", async () => {
    const { handler, status } = await run(makeEvent({ fields: fields(), signature: null }));
    expect(status).toBe(403);
    expect(handler).not.toHaveBeenCalled();
  });

  it("is refused for an unknown account, and for one that is not an account SID", async () => {
    for (const sid of [`AC${"e".repeat(32)}`, "ACnope", "", "../x"]) {
      const f = fields({ AccountSid: sid });
      const { handler, status } = await run(makeEvent({ fields: f, signature: sign(MAIN_TOKEN, PATH, f) }));
      expect(status).toBe(403);
      expect(handler).not.toHaveBeenCalled();
    }
  });

  it("is refused when AccountSid is missing", async () => {
    const f = { CallSid: "CA1" };
    const { status } = await run(makeEvent({ fields: f, signature: sign(MAIN_TOKEN, PATH, f) }));
    expect(status).toBe(403);
  });

  it("is still checked against the main token when the sealed one does not open", async () => {
    db.rows("phone_accounts")[0].twilio_subaccount_token = "cs1.garbage";
    const f = fields();
    expect((await run(makeEvent({ fields: f, signature: sign(MAIN_TOKEN, PATH, f) }))).handler).toHaveBeenCalledTimes(1);
    expect((await run(makeEvent({ fields: f, signature: sign(SUB_TOKEN, PATH, f) }))).status).toBe(403);
  });

  it("is refused when the sealed token was copied from another community", async () => {
    db.rows("phone_accounts")[0].twilio_subaccount_token = db.rows("phone_accounts")[1].twilio_subaccount_token;
    const f = fields();
    expect((await run(makeEvent({ fields: f, signature: sign(OTHER_TOKEN, PATH, f) }))).status).toBe(403);
  });

  it("is refused when Directus cannot be read", async () => {
    const f = fields();
    db.failReads = true;
    const { handler, status } = await run(makeEvent({ fields: f, signature: sign(SUB_TOKEN, PATH, f) }));
    expect(status).toBe(403);
    expect(handler).not.toHaveBeenCalled();
  });

  it("passes every field to the validator, including ones nobody knows about", async () => {
    const f = fields({ BrandNewTwilioField: "surprise", Another: "x y&z" });
    const { handler } = await run(makeEvent({ fields: f, signature: sign(SUB_TOKEN, PATH, f) }));
    expect(handler).toHaveBeenCalledTimes(1);
  });
});

describe("the address", () => {
  it("comes from APP_URL, whatever Host and X-Forwarded-Host say", async () => {
    const f = fields();
    const hostile = { host: "evil.example", "x-forwarded-host": "evil.example", "x-forwarded-proto": "http" };
    const ok = await run(makeEvent({ fields: f, signature: sign(SUB_TOKEN, PATH, f), headers: hostile }));
    expect(ok.handler).toHaveBeenCalledTimes(1);
    const forged = await run(makeEvent({ fields: f, signature: sign(SUB_TOKEN, PATH, f, "https://evil.example"), headers: hostile }));
    expect(forged.status).toBe(403);
    expect(forged.handler).not.toHaveBeenCalled();
  });

  it("is refused when APP_URL is not set", async () => {
    const f = fields();
    const sig = sign(SUB_TOKEN, PATH, f);
    config.public = { appUrl: "" };
    expect((await run(makeEvent({ fields: f, signature: sig }))).status).toBe(403);
  });

  it("keeps an encoded query exactly as it arrived", async () => {
    const path = "/api/twilio/handle-key?line=line%2D1&try=2&note=a%20b%26c%2Fd";
    const f = fields();
    const { handler, status } = await run(makeEvent({ path, fields: f, signature: sign(SUB_TOKEN, path, f) }));
    expect(status).toBe(200);
    const ctx = (handler.mock.calls[0] as any)[0];
    expect(ctx.query).toEqual({ line: "line-1", try: "2", note: "a b&c/d" });
  });

  it("gives the handler the sub-account, its row without the sealed token, and the CallSid", async () => {
    const f = fields();
    const { handler } = await run(makeEvent({ fields: f, signature: sign(SUB_TOKEN, PATH, f) }));
    const ctx = (handler.mock.calls[0] as any)[0];
    expect(ctx.accountSid).toBe(SUB_SID);
    expect(ctx.account.organization).toBe(ORG);
    expect(ctx.account.twilio_subaccount_token).toBeUndefined();
    expect(JSON.stringify(ctx.account)).not.toContain("cs1.");
    expect(ctx.callSid).toBe(f.CallSid);
    expect(ctx.params.Digits).toBe("1");
    expect(ctx.query.line).toBe("line-1");
  });
});

describe("what a refusal says and logs", () => {
  it("is 403, text/xml, an empty Response", async () => {
    const f = fields();
    const { out, status, headers } = await run(makeEvent({ fields: f, signature: "bad" }));
    expect(status).toBe(403);
    expect(headers["Content-Type"]).toMatch(/^text\/xml/);
    expect(out).toBe('<?xml version="1.0" encoding="UTF-8"?><Response/>');
  });

  it("logs the path and a reason, never the query, a field or a token", async () => {
    const path = "/api/twilio/voice?line=line-1&secretquery=Q9";
    const f = fields({ From: "+15555559999" });
    await run(makeEvent({ path, fields: f, signature: sign(OTHER_TOKEN, path, f) }));
    await run(makeEvent({ path, fields: f, signature: null }));
    const all = logged.join("\n");
    expect(all).toContain("/api/twilio/voice");
    expect(all).toContain("mismatch");
    expect(all).toContain("no_signature");
    for (const secret of [SUB_TOKEN, OTHER_TOKEN, MAIN_TOKEN, "secretquery", "Q9", "+15555559999", "5555559999", "cs1.", f.CallSid]) expect(all).not.toContain(secret);
  });

  it("has a reason for each refusal", async () => {
    const f = fields();
    const verify = (e: Fake) => verifyTwilioRequest(e as any, e._raw);
    expect(await verify(makeEvent({ fields: f }))).toEqual({ ok: false, reason: "no_signature" });
    expect(await verify(makeEvent({ fields: fields({ AccountSid: `AC${"e".repeat(32)}` }), signature: "x" }))).toEqual({ ok: false, reason: "unknown_account" });
    expect(await verify(makeEvent({ fields: f, signature: "x" }))).toEqual({ ok: false, reason: "mismatch" });
    config.twilioAuthToken = "";
    db.rows("phone_accounts")[0].twilio_subaccount_token = null;
    expect(await verify(makeEvent({ fields: f, signature: "x" }))).toEqual({ ok: false, reason: "no_token" });
  });
});

describe("what a handler gets back", () => {
  const signed = () => {
    const f = fields();
    return makeEvent({ fields: f, signature: sign(SUB_TOKEN, PATH, f) });
  };

  it("answers its TwiML as text/xml, never cached", async () => {
    const { out, status, headers } = await run(signed(), vi.fn(async () => "<Response><Hangup/></Response>"));
    expect(out).toBe("<Response><Hangup/></Response>");
    expect(status).toBe(200);
    expect(headers["Content-Type"]).toBe("text/xml; charset=utf-8");
    expect(headers["Cache-Control"]).toBe("no-store");
  });

  it("answers 204 with no body when the handler has none", async () => {
    for (const none of [null, undefined, ""]) {
      const r = await run(signed(), vi.fn(async () => none) as any);
      expect(r.status).toBe(204);
      expect(r.out).toBe("");
    }
  });

  it("answers a caller 200 with the apology when the handler throws, never a 5xx", async () => {
    const { out, status } = await run(
      signed(),
      vi.fn(async () => {
        throw new Error("directus said +15555550101");
      })
    );
    expect(status).toBe(200);
    expect(out).toContain("Sorry, something went wrong");
    expect(out).toContain("<Hangup/>");
    const all = logged.join("\n");
    expect(all).toContain("/api/twilio/voice");
    expect(all).not.toContain("+15555550101");
  });

  it("answers a callback 204 when the handler throws", async () => {
    const { out, status } = await run(
      signed(),
      vi.fn(async () => {
        throw new Error("boom");
      }),
      "callback"
    );
    expect(status).toBe(204);
    expect(out).toBe("");
  });
});
