// The pay-link secret stays on the server (docs/spec-pay-link.md §10 S18):
// it is in `runtimeConfig`, never under `public`, so no page bundle carries it.
// The config cannot be imported under Vitest (it resolves its own file URL),
// so its text is read and the `runtimeConfig.public` block cut out by braces.
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";

const source = readFileSync(resolve(__dirname, "../../core/nuxt.config.ts"), "utf8");

/** The text of the `{ … }` block that starts at the first `marker` after `from`. */
function block(text: string, marker: string, from = 0): string {
  const start = text.indexOf(marker, from);
  if (start < 0) throw new Error(`${marker} not found`);
  const open = text.indexOf("{", start);
  let depth = 0;
  for (let i = open; i < text.length; i++) {
    if (text[i] === "{") depth++;
    else if (text[i] === "}" && --depth === 0) return text.slice(open, i + 1);
  }
  throw new Error(`${marker} is not closed`);
}

describe("pay-link secret (S18)", () => {
  const runtime = block(source, "runtimeConfig: {");
  const publicBlock = block(runtime, "public: {");

  it("is in runtimeConfig, current and previous, from the environment", () => {
    expect(runtime).toMatch(/payLinkSecret:\s*process\.env\.PAY_LINK_SECRET\b/);
    expect(runtime).toMatch(/payLinkSecretPrevious:\s*process\.env\.PAY_LINK_SECRET_PREVIOUS\b/);
  });

  it("is never under public", () => {
    expect(publicBlock.length).toBeGreaterThan(20);
    expect(publicBlock).not.toMatch(/pay.?link|PAY_LINK/i);
  });
});
