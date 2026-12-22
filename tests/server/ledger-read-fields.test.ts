/**
 * Every field a ledger or month-close loader asks Directus for must exist on that collection.
 * An in-memory test db accepts any field name, so a wrong one (payment_expenses.date for
 * expense_date, plan-fund-ledger.md walk finding 5) only fails against the real server.
 */
import { describe, it, expect } from "vitest";
import { readFileSync } from "node:fs";

const types = readFileSync("core/types/directus.ts", "utf8");
const collections = new Map<string, string>(); // collection name -> interface name
for (const m of types.matchAll(/^\s+([a-z0-9_]+): ([A-Za-z0-9]+)\[\];$/gm)) collections.set(m[1], m[2]);

function fieldsOf(iface: string): Set<string> {
  const start = types.indexOf(`export interface ${iface} {`);
  const end = types.indexOf("\n}", start);
  const body = types.slice(start, end);
  return new Set([...body.matchAll(/^\s+([a-z0-9_]+)\??:/gm)].map((m) => m[1]));
}

const FILES = ["year-close", "month-check", "oversight", "month-close"].map((f) => `core/server/utils/${f}.ts`);

describe("fields read by the ledger loaders exist", () => {
  for (const file of FILES) {
    it(file, () => {
      const src = readFileSync(file, "utf8");
      const bad: string[] = [];
      let seen = 0;
      const calls = [
        ...src.matchAll(/readAll\(\s*client,\s*"([a-z0-9_]+)",\s*\{\s*fields:\s*\[([^\]]*)\]/g),
        ...src.matchAll(/readAll\(\s*client,\s*"([a-z0-9_]+)",\s*\[([^\]]*)\]/g),
      ];
      for (const m of calls) {
        seen++;
        const iface = collections.get(m[1]);
        if (!iface) { bad.push(`${m[1]}: not a collection`); continue; }
        const have = fieldsOf(iface);
        for (const f of [...m[2].matchAll(/"([^"]+)"/g)].map((x) => x[1]))
          if (!f.includes(".") && !have.has(f)) bad.push(`${m[1]}.${f}`);
      }
      expect(bad).toEqual([]);
    });
  }
});
