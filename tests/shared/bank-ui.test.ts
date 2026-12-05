import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { PLAID_LINK_SRC, accountLabel, bankOff, newClientKey, reasonOf } from "../../app/components/Bank/bank";

const err = (statusCode: number, reason?: string) => ({ statusCode, data: reason ? { reason } : {} });

describe("bankOff: a state, not a failure", () => {
  it("the schema not applied answers 409 bank_not_available", () => {
    expect(bankOff(err(409, "bank_not_available"))).toBe("schema");
    expect(bankOff({ status: 409, data: { data: { reason: "bank_not_available" } } })).toBe("schema");
  });
  it("below Track answers 404", () => expect(bankOff(err(404, "not_found"))).toBe("level"));
  it("a real refusal or a server error is an error", () => {
    expect(bankOff(err(403, "forbidden"))).toBeNull();
    expect(bankOff(err(500))).toBeNull();
    expect(bankOff(err(409, "already_matched"))).toBeNull();
    expect(bankOff(new Error("offline"))).toBeNull();
    expect(reasonOf(err(409, "already_matched"))).toBe("already_matched");
  });
});

describe("small helpers", () => {
  it("a client key the connect route accepts", () => {
    const k = newClientKey();
    expect(k).toMatch(/^[A-Za-z0-9_-]{8,80}$/);
    expect(newClientKey()).not.toBe(k);
  });
  it("labels an account with its mask", () => {
    expect(accountLabel({ name: "Operating checking", mask: "1234" })).toBe("Operating checking ••1234");
    expect(accountLabel({ name: null, mask: null })).toBe("Account");
  });
});

describe("Plaid's script", () => {
  it("is named in exactly one app file, and only loaded on demand", () => {
    const named: string[] = [];
    const walk = (dir: string) => {
      for (const e of readdirSync(dir, { withFileTypes: true })) {
        const full = join(dir, e.name);
        if (e.isDirectory()) walk(full);
        else if (/\.(vue|ts)$/.test(e.name) && readFileSync(full, "utf8").includes("cdn.plaid.com")) named.push(full.replace(`${process.cwd()}/`, ""));
      }
    };
    walk(join(process.cwd(), "app"));
    expect(named).toEqual(["app/components/Bank/bank.ts"]);
    expect(PLAID_LINK_SRC).toBe("https://cdn.plaid.com/link/v2/stable/link-initialize.js");
    const src = readFileSync(join(process.cwd(), "app/components/Bank/bank.ts"), "utf8");
    expect(src.match(/document\.createElement\("script"\)/g)).toHaveLength(1);
  });
});
