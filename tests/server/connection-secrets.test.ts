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
