import { readFileSync, readdirSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";

const scripts = resolve(__dirname, "../../scripts");

describe("OUTBOUND_EMAIL_ONLY_TO in the scripts", () => {
  const senders = readdirSync(scripts, { recursive: true, encoding: "utf8" })
    .filter((f) => f.endsWith(".ts"))
    .map((f) => ({ f, src: readFileSync(resolve(scripts, f), "utf8") }))
    .filter(({ src }) => src.includes("api.sendgrid.com/v3/mail/send"));

  it("finds the workers that call SendGrid themselves", () => {
    expect(senders.map((s) => s.f).sort()).toEqual(["billing-worker.ts", "notification-digest-worker.ts"]);
  });

  it.each(senders)("$f checks the allow-list before it calls SendGrid", ({ src }) => {
    const check = src.indexOf("isOutboundAllowed(msg.to, outboundAllowList())");
    expect(check).toBeGreaterThan(-1);
    expect(check).toBeLessThan(src.indexOf("api.sendgrid.com/v3/mail/send\", {"));
  });
});
