/**
 * Once a community's finance is off, no money route answers: every route under
 * the money, expense and fund folders (and the Stripe saved-method one) asks
 * the module check. The check itself is tests/server/addons-check.test.ts.
 */
import { readdirSync, readFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { describe, expect, it } from "vitest";

const API = resolve(process.cwd(), "core/server/api");
const files = (dir: string): string[] =>
  readdirSync(join(API, dir), { recursive: true, encoding: "utf8" })
    .filter((f) => f.endsWith(".ts"))
    .map((f) => join(dir, f));

const ROUTES = [...files("org/money"), ...files("org/expenses"), ...files("org/funds"), "stripe/connect/setup-intent.post.ts"];

describe("money routes check the finance setting", () => {
  it.each(ROUTES)("%s", (file) => {
    expect(readFileSync(join(API, file), "utf8")).toMatch(/await (requireModule|requireAnyModule|receivablesViewer)\(/);
  });
});
