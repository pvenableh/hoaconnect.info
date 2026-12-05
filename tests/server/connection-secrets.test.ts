/**
 * Sealed connection credentials (docs/spec-connections.md, "Encryption").
 *
 * Keys are generated here, per run: no test reads the environment's key or
 * writes a key into a fixture.
 */
import { randomBytes } from "node:crypto";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  ConnectionSecretsError,
  connectionKeysFrom,
  connectionKeysFromRuntime,
  keyVersionOf,
  needsReseal,
  openCredentials,
  openSecret,
  resealSecret,
  sealCredentials,
  sealSecret,
  sealedKeyVersion,
} from "#core/server/utils/connection-secrets";

// Only `withConnection`'s writes go through this: an update is recorded, not sent.
vi.mock("@directus/sdk", () => ({
  updateItem: (collection: string, id: string, data: Record<string, unknown>) => ({ cmd: "update", collection, id, data }),
}));

const newKey = () => randomBytes(32).toString("base64");
const ORG = "org-a";
const OTHER_ORG = "org-b";

function reason(fn: () => unknown): string | null {
  try {
    fn();
    return null;
  } catch (e) {
    return e instanceof ConnectionSecretsError ? e.reason : `other: ${String(e)}`;
  }
}

afterEach(() => vi.unstubAllGlobals());

describe("seal and open", () => {
  const keys = connectionKeysFrom(newKey());

  it("opens what it sealed, for the same organization", () => {
    const { sealed, keyVersion } = sealSecret("tok_live_0123456789", ORG, keys);
    expect(keyVersion).toBe(keys.current.version);
    expect(openSecret(sealed, ORG, keys)).toBe("tok_live_0123456789");
  });

  it("never carries the plaintext in the sealed value", () => {
    const { sealed } = sealSecret("tok_live_0123456789", ORG, keys);
    expect(sealed).not.toContain("tok_live");
    expect(Buffer.from(sealed.split(".")[3]!, "base64url").toString("utf8")).not.toContain("tok_live");
  });

  it("uses a fresh 12-byte IV each time", () => {
    const a = sealSecret("same", ORG, keys).sealed;
    const b = sealSecret("same", ORG, keys).sealed;
    expect(a).not.toBe(b);
    const ivA = a.split(".")[2]!;
    const ivB = b.split(".")[2]!;
    expect(ivA).not.toBe(ivB);
    expect(Buffer.from(ivA, "base64url")).toHaveLength(12);
  });

  it("stores the key version in the sealed value", () => {
    const { sealed } = sealSecret("x", ORG, keys);
    expect(sealed.startsWith(`cs1.${keys.current.version}.`)).toBe(true);
    expect(sealedKeyVersion(sealed)).toBe(keys.current.version);
  });

  it("seals and opens a credentials map", () => {
    const { sealed } = sealCredentials({ apiToken: "abc", siteId: "7" }, ORG, keys);
    expect(openCredentials(sealed, ORG, keys)).toEqual({ apiToken: "abc", siteId: "7" });
  });

  it("handles an empty string and unicode", () => {
    expect(openSecret(sealSecret("", ORG, keys).sealed, ORG, keys)).toBe("");
    expect(openSecret(sealSecret("clé ✓", ORG, keys).sealed, ORG, keys)).toBe("clé ✓");
  });
});

describe("refuses a tampered or misplaced value", () => {
  const keys = connectionKeysFrom(newKey());
  const { sealed } = sealSecret("secret-token", ORG, keys);
  const [fmt, ver, iv, body] = sealed.split(".") as [string, string, string, string];

  it("refuses a changed ciphertext byte", () => {
    const b = Buffer.from(body, "base64url");
    b[0] = b[0]! ^ 0x01;
    expect(reason(() => openSecret([fmt, ver, iv, b.toString("base64url")].join("."), ORG, keys))).toBe("tampered");
  });

  it("refuses a changed tag", () => {
    const b = Buffer.from(body, "base64url");
    b[b.length - 1] = b[b.length - 1]! ^ 0x80;
    expect(reason(() => openSecret([fmt, ver, iv, b.toString("base64url")].join("."), ORG, keys))).toBe("tampered");
  });

  it("refuses a changed IV", () => {
    const b = Buffer.from(iv, "base64url");
    b[0] = b[0]! ^ 0x01;
    expect(reason(() => openSecret([fmt, ver, b.toString("base64url"), body].join("."), ORG, keys))).toBe("tampered");
  });

  it("refuses a value copied onto another community's row", () => {
    expect(reason(() => openSecret(sealed, OTHER_ORG, keys))).toBe("tampered");
  });

  it("refuses a value that is not sealed at all", () => {
    for (const bad of ["", "plain-token", "cs1.1.x", "cs2.1.aaaa.bbbb", `cs1.0.${iv}.${body}`, `cs1.${ver}.${iv}.AA`]) {
      expect(reason(() => openSecret(bad, ORG, keys)), bad).toBe("malformed");
    }
  });

  it("refuses a value sealed with a key it does not hold", () => {
    const other = connectionKeysFrom(newKey());
    expect(reason(() => openSecret(sealSecret("x", ORG, other).sealed, ORG, keys))).toBe("key_unknown");
  });
});

describe("rotation", () => {
  const oldKey = newKey();
  const newer = newKey();
  const before = connectionKeysFrom(oldKey);
  const during = connectionKeysFrom(newer, oldKey);
  const after = connectionKeysFrom(newer);
  const old = sealSecret("tok-old", ORG, before);

  it("opens an old row with the previous key", () => {
    expect(openSecret(old.sealed, ORG, during)).toBe("tok-old");
  });

  it("seals new values with the current key", () => {
    expect(sealSecret("y", ORG, during).keyVersion).toBe(during.current.version);
    expect(during.current.version).not.toBe(before.current.version);
  });

  it("reseals an old row with the current key, and leaves a current one alone", () => {
    expect(needsReseal(old.sealed, during)).toBe(true);
    const next = resealSecret(old.sealed, ORG, during)!;
    expect(next.keyVersion).toBe(during.current.version);
    expect(needsReseal(next.sealed, during)).toBe(false);
    expect(resealSecret(next.sealed, ORG, during)).toBeNull();
    // Once the previous key is gone, the resealed row still opens and the old one does not.
    expect(openSecret(next.sealed, ORG, after)).toBe("tok-old");
    expect(reason(() => openSecret(old.sealed, ORG, after))).toBe("key_unknown");
  });

  it("ignores a previous key that is the current one", () => {
    expect(connectionKeysFrom(newer, newer).previous).toBeNull();
  });

  it("gives the same key the same version in every process", () => {
    const raw = Buffer.from(newer, "base64");
    expect(keyVersionOf(raw)).toBe(after.current.version);
    expect(after.current.version).toBeGreaterThan(0);
    expect(after.current.version).toBeLessThanOrEqual(0x7fffffff);
  });
});

describe("fails closed", () => {
  it("refuses a missing key", () => {
    expect(reason(() => connectionKeysFrom(undefined))).toBe("key_missing");
    expect(reason(() => connectionKeysFrom(""))).toBe("key_missing");
    expect(reason(() => connectionKeysFrom("   "))).toBe("key_missing");
  });

  it("refuses a key that is not 32 bytes", () => {
    expect(reason(() => connectionKeysFrom(randomBytes(16).toString("base64")))).toBe("key_invalid");
    expect(reason(() => connectionKeysFrom(randomBytes(33).toString("base64")))).toBe("key_invalid");
    expect(reason(() => connectionKeysFrom("not base64 at all!"))).toBe("key_invalid");
  });

  it("refuses a bad previous key rather than ignore it", () => {
    expect(reason(() => connectionKeysFrom(newKey(), "short"))).toBe("key_invalid");
  });

  it("never puts a key in its error message", () => {
    const bad = randomBytes(16).toString("base64");
    try {
      connectionKeysFrom(bad);
    } catch (e) {
      expect(String((e as Error).message)).not.toContain(bad);
    }
  });

  it("reads the keys from the runtime config, and fails closed when it has none", () => {
    const k = newKey();
    vi.stubGlobal("useRuntimeConfig", () => ({ connectionsSecretKey: k, connectionsSecretKeyPrevious: "" }));
    expect(connectionKeysFromRuntime().current.version).toBe(connectionKeysFrom(k).current.version);
    vi.stubGlobal("useRuntimeConfig", () => ({ connectionsSecretKey: "", connectionsSecretKeyPrevious: "" }));
    expect(reason(() => connectionKeysFromRuntime())).toBe("key_missing");
  });

  it("refuses to seal without an organization", () => {
    const keys = connectionKeysFrom(newKey());
    expect(reason(() => sealSecret("x", "", keys))).toBe("malformed");
  });
});

// ── Rotated credentials: saveCredentials reseals (docs/spec-quickbooks.md §1.4) ──

describe("saveCredentials (a rotated refresh token)", () => {
  const OLD = { accessToken: "access-1", refreshToken: "refresh-1", accessExpiresAt: "2026-12-05T10:00:00.000Z", refreshExpiresAt: "2027-03-15T10:00:00.000Z", realmId: "9341450000000001" };
  const NEXT = { ...OLD, accessToken: "access-2", refreshToken: "refresh-2" };
  const oldKey = newKey();
  const curKey = newKey();
  // The row was sealed before a rotation; the server now holds the new key and the old as previous.
  const keys = connectionKeysFrom(curKey, oldKey);
  const writes: Array<{ id: string; data: Record<string, any> }> = [];
  let failWrite = false;

  async function modules() {
    return { call: await import("#core/server/connections/call"), registry: await import("#core/server/connections") };
  }

  function stubDirectus() {
    vi.stubGlobal("createError", (o: any) => Object.assign(new Error(o.statusMessage || o.message), o));
    vi.stubGlobal("getTypedDirectus", () => ({
      request: async (cmd: any) => {
        if (cmd.cmd !== "update") return null;
        if (failWrite && cmd.data.secret) throw new Error("write failed");
        writes.push({ id: cmd.id, data: cmd.data });
        return {};
      },
    }));
  }

  const sealedRow = (secret: string) => ({ id: "c-qbo", organization: ORG, category: "accounting", provider: "quickbooks", status: "active", secret, settings: null, last_ok_at: new Date().toISOString(), last_error: null });

  it("reseals the new tokens with the current key and writes secret and key_version before the call returns", async () => {
    stubDirectus();
    writes.length = 0;
    failWrite = false;
    const { call, registry } = await modules();
    const sealedWithOld = sealCredentials(OLD, ORG, connectionKeysFrom(oldKey)).sealed;
    let seenByAdapter: Record<string, string> | null = null;
    const restore = registry.registerAdapter({
      provider: "quickbooks",
      credentialFields: [],
      oauth: true,
      create: (_c, ctx) => {
        seenByAdapter = { ...ctx.credentials };
        return {
          provider: "quickbooks",
          category: "accounting",
          test: async () => {
            await ctx.saveCredentials(NEXT);
            // Saved already: the write is recorded before the adapter goes on to use the new token.
            expect(writes).toHaveLength(1);
            return { ok: true } as const;
          },
        } as any;
      },
    });
    try {
      await call.withConnection(sealedRow(sealedWithOld) as any, (a) => a.test(), { keys });
    } finally {
      restore();
    }
    expect(seenByAdapter).toEqual(OLD);
    const secretWrite = writes.find((w) => w.data.secret)!;
    expect(secretWrite.id).toBe("c-qbo");
    expect(secretWrite.data.key_version).toBe(keys.current.version);
    expect(sealedKeyVersion(secretWrite.data.secret)).toBe(keys.current.version);
    expect(needsReseal(secretWrite.data.secret, keys)).toBe(false);
    // It opens with the current key alone, for this community only, and holds the new refresh token.
    const onlyCurrent = connectionKeysFrom(curKey);
    expect(openCredentials(secretWrite.data.secret, ORG, onlyCurrent)).toEqual(NEXT);
    expect(reason(() => openCredentials(secretWrite.data.secret, OTHER_ORG, onlyCurrent))).toBe("tampered");
    expect(secretWrite.data.secret).not.toContain("refresh-2");
    // Only the secret columns: the hint and the settings are untouched.
    expect(Object.keys(secretWrite.data).sort()).toEqual(["key_version", "secret"]);
  });

  it("a write that fails is thrown to the adapter (the unsaved token is never used) and answers 502, not the token", async () => {
    stubDirectus();
    writes.length = 0;
    failWrite = true;
    const { call, registry } = await modules();
    let after = false;
    const restore = registry.registerAdapter({
      provider: "quickbooks",
      credentialFields: [],
      oauth: true,
      create: (_c, ctx) =>
        ({
          provider: "quickbooks",
          category: "accounting",
          test: async () => {
            await ctx.saveCredentials(NEXT);
            after = true;
            return { ok: true };
          },
        }) as any,
    });
    try {
      const sealed = sealCredentials(OLD, ORG, keys).sealed;
      const e: any = await call.withConnection(sealedRow(sealed) as any, (a) => a.test(), { keys }).catch((x) => x);
      expect(e).toMatchObject({ statusCode: 502 });
      expect(JSON.stringify(e.data) + e.statusMessage).not.toMatch(/refresh-|access-/);
    } finally {
      restore();
      failWrite = false;
    }
    expect(after).toBe(false);
  });

  it("two saves in one call land in order: the last wins", async () => {
    stubDirectus();
    writes.length = 0;
    const { call, registry } = await modules();
    const THIRD = { ...NEXT, refreshToken: "refresh-3" };
    const restore = registry.registerAdapter({
      provider: "quickbooks",
      credentialFields: [],
      oauth: true,
      create: (_c, ctx) =>
        ({
          provider: "quickbooks",
          category: "accounting",
          test: async () => {
            void ctx.saveCredentials(NEXT);
            await ctx.saveCredentials(THIRD);
            return { ok: true };
          },
        }) as any,
    });
    try {
      await call.withConnection(sealedRow(sealCredentials(OLD, ORG, keys).sealed) as any, (a) => a.test(), { keys });
    } finally {
      restore();
    }
    const secrets = writes.filter((w) => w.data.secret).map((w) => openCredentials(w.data.secret, ORG, keys).refreshToken);
    expect(secrets).toEqual(["refresh-2", "refresh-3"]);
  });

  it("the caller's row carries the resealed secret: the next call on the same row opens the new tokens", async () => {
    stubDirectus();
    writes.length = 0;
    const { call, registry } = await modules();
    const seen: string[] = [];
    let rotate = true;
    const restore = registry.registerAdapter({
      provider: "quickbooks",
      credentialFields: [],
      oauth: true,
      create: (_c, ctx) =>
        ({
          provider: "quickbooks",
          category: "accounting",
          test: async () => {
            seen.push(String(ctx.credentials.refreshToken));
            if (rotate) await ctx.saveCredentials(NEXT);
            return { ok: true };
          },
        }) as any,
    });
    const row = sealedRow(sealCredentials(OLD, ORG, keys).sealed);
    try {
      await call.withConnection(row as any, (a) => a.test(), { keys });
      rotate = false;
      await call.withConnection(row as any, (a) => a.test(), { keys });
    } finally {
      restore();
    }
    expect(seen).toEqual(["refresh-1", "refresh-2"]);
    expect(row.secret).toBe(writes.find((w) => w.data.secret)!.data.secret);
  });

  it("a sync pass can ask for a longer budget than the 10-second default", async () => {
    const { call } = await modules();
    expect(call.CONNECTION_TIMEOUT_MS).toBe(10_000);
    expect(call.CONNECTION_SYNC_TIMEOUT_MS).toBeGreaterThan(call.CONNECTION_TIMEOUT_MS);
  });

  it("QuickBooks is an oauth entry: no typed credential fields, and not offered to the admin picker", async () => {
    const { registry } = await modules();
    const entry = registry.adapterEntryOf("quickbooks")!;
    expect(entry).toMatchObject({ oauth: true, credentialFields: [] });
    expect(registry.registeredProviders()).not.toContain("quickbooks");
    expect(registry.registeredProviders()).toEqual(expect.arrayContaining(["demo", "swiftlane", "verkada"]));
  });
});
