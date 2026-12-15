/** A stored file opened on its own, at the app's address, never runs its scripts. */
import { expect, it, vi } from "vitest";

const headers: Record<string, unknown> = {};
vi.stubGlobal("useRuntimeConfig", () => ({ directus: { url: "https://files.example", staticToken: "t" }, public: {} }));
vi.stubGlobal("getQuery", () => ({}));
vi.stubGlobal("setResponseHeader", (_e: unknown, k: string, v: unknown) => (headers[k] = v));
vi.stubGlobal("sendStream", () => "sent");
const { streamDirectusFile } = await import("#core/server/utils/asset-stream");

it.each([
  ["image/svg+xml", true],
  ["text/html; charset=utf-8", true],
  ["application/xhtml+xml", true],
  ["text/xml", true],
  ["image/png", false],
  ["application/pdf", false], // a sandbox would stop the browser's PDF viewer
  ["application/vnd.openxmlformats-officedocument.wordprocessingml.document", false],
])("%s is sandboxed: %s", async (type, sandboxed) => {
  for (const k of Object.keys(headers)) delete headers[k];
  vi.stubGlobal("fetch", vi.fn(async () => new Response("x", { headers: { "content-type": type } })));
  await streamDirectusFile({} as never, { id: "f1" });
  expect(headers["Content-Security-Policy"]).toBe(sandboxed ? "script-src 'none'; sandbox" : undefined);
});
