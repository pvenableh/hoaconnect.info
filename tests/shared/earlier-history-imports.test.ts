/**
 * No live reader imports Earlier history (docs/spec-past-books.md §10, PB.7a):
 * a past year shown to owners is reference only and can never move a
 * balance, a statement, a notice or the books check. Walks the import graph of
 * core/ and app/ from the pure reader and the server util that reads for it:
 * every file that reaches either, directly or through another, is one of the
 * Earlier-history routes or screens.
 */
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join, relative, resolve, dirname } from "node:path";
import { describe, expect, it } from "vitest";

const ROOT = resolve(__dirname, "../..");
const SKIP = new Set(["node_modules", ".nuxt", ".output", "dist", ".git"]);

function files(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    if (SKIP.has(name)) return [];
    const p = join(dir, name);
    if (statSync(p).isDirectory()) return files(p);
    return /\.(ts|vue)$/.test(name) && !name.endsWith(".d.ts") ? [p] : [];
  });
}

const ALL = [...files(join(ROOT, "core")), ...files(join(ROOT, "app"))];
const rel = (p: string) => relative(ROOT, p).replace(/\\/g, "/");

/** What a file imports, as repo paths without extension. */
function importsOf(path: string): string[] {
  const text = readFileSync(path, "utf8");
  const out: string[] = [];
  for (const m of text.matchAll(/(?:import|export)[^"'`]*?from\s+["']([^"']+)["']|import\(\s*["']([^"']+)["']\s*\)/g)) {
    const spec = m[1] ?? m[2]!;
    let target: string | null = null;
    if (spec.startsWith("#core/")) target = `core/${spec.slice(6)}`;
    else if (spec.startsWith("~/")) target = `app/${spec.slice(2)}`;
    else if (spec.startsWith(".")) target = rel(resolve(dirname(path), spec));
    if (target) out.push(target.replace(/\.(ts|vue)$/, ""));
  }
  return out;
}

const SOURCES = ["core/shared/money/earlier-history", "core/server/utils/earlier-history"];

/** Every file that reaches a source, through any chain of imports. */
function reachers(): Set<string> {
  const graph = new Map(ALL.map((f) => [rel(f).replace(/\.(ts|vue)$/, ""), importsOf(f)]));
  const reached = new Set<string>(SOURCES);
  let grew = true;
  while (grew) {
    grew = false;
    for (const [file, deps] of graph) {
      if (reached.has(file)) continue;
      if (deps.some((d) => reached.has(d))) {
        reached.add(file);
        grew = true;
      }
    }
  }
  for (const s of SOURCES) reached.delete(s);
  return reached;
}

/** The only places allowed to read it: its routes, the board's Owners part, the owner's section, and what a project cost a home (shown only, by the same sharing rules). */
const ALLOWED = [
  /^core\/server\/api\/org\/my-account\/earlier-history\//,
  /^core\/server\/api\/org\/past-books\/years\/\[year\]\/(share|unshare|owners|owner-view|owned-before)\.(post|get)$/,
  /^core\/server\/api\/org\/past-books\/notes\//,
  /^core\/server\/api\/org\/past-books\/reference\//,
  /^app\/components\/PastBooks\/(Owners|ReferenceSheet)$/,
  /^app\/components\/Payment\/(EarlierHistory|EarlierYear)$/,
  /^core\/server\/api\/org\/projects\/\[id\]\/(home-costs\.get|home-owed\.put)$/,
  /^core\/server\/utils\/project-home-(costs|owed)$/,
  /^core\/shared\/projects\/home-costs$/,
  /^app\/components\/projects\/(HomeCosts|HomeOwedSheet)$/,
  /^core\/shared\/projects\/home-owed$/,
];

describe("Earlier history is read by its own screens only", () => {
  const found = [...reachers()].sort();

  it("every importer is an Earlier-history route or screen", () => {
    expect(found.filter((f) => !ALLOWED.some((re) => re.test(f)))).toEqual([]);
  });

  it("no balance, statement, notice or books-check reader is among them", () => {
    const live = /(balance|statement|notice|notif|books-check|my-account\.get|my-balance|year-end|receipt|ledger|allocate|bookkeeper)/i;
    expect(found.filter((f) => live.test(f))).toEqual([]);
  });

  it("the walk finds the routes (the test is not empty)", () => {
    expect(found).toContain("core/server/api/org/my-account/earlier-history/index.get");
  });
});
