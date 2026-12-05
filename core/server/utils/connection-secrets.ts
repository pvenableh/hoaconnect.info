/**
 * Sealed credentials for connections (docs/spec-connections.md, "Encryption").
 *
 * AES-256-GCM with a fresh random 12-byte IV per seal. The key is 32 bytes,
 * base64, from the runtime config (`CONNECTIONS_SECRET_KEY`), never from a
 * file. During a rotation `CONNECTIONS_SECRET_KEY_PREVIOUS` holds the old key
 * so rows it sealed still open while scripts/reseal-connection-secrets.ts
 * reseals them with the new one.
 *
 * A sealed value is one string:
 *
 *   cs1.<key version>.<iv, base64url>.<ciphertext + 16-byte tag, base64url>
 *
 * The key version is a fingerprint of the key (the first 31 bits of its
 * SHA-256), so it needs no separate setting and the same key always has the
 * same version in every process. It is also saved in `key_version`, so a
 * query can find the rows a rotation still has to reseal.
 *
 * The organization id is bound in as additional authenticated data: a sealed
 * value copied onto another community's row does not open.
 *
 * Fails closed: a missing key, a key that is not 32 bytes, a value sealed with
 * a key we do not hold, or any tampering throws. Nothing here logs or returns
 * a key, and an error never carries the plaintext.
 *
 * Sealed values are opened only inside an adapter call (step 2 onward), never
 * on a path that answers a browser.
 *
 * No Nitro globals except in `connectionKeysFromRuntime`, so the reseal script
 * can import the rest under tsx.
 */
import { createCipheriv, createDecipheriv, createHash, randomBytes } from "node:crypto";

const FORMAT = "cs1";
const ALGORITHM = "aes-256-gcm";
const KEY_BYTES = 32;
const IV_BYTES = 12;
const TAG_BYTES = 16;

/** Why sealing or opening refused. The message never names a key or a plaintext. */
export class ConnectionSecretsError extends Error {
  constructor(
    readonly reason: "key_missing" | "key_invalid" | "key_unknown" | "malformed" | "tampered",
    message: string
  ) {
    super(message);
    this.name = "ConnectionSecretsError";
  }
}

export interface ConnectionKey {
  /** Fingerprint of the key; stored as `key_version`. */
  readonly version: number;
  readonly key: Buffer;
}

export interface ConnectionKeys {
  /** Seals every new value. */
  readonly current: ConnectionKey;
  /** Opens values sealed before a rotation. */
  readonly previous: ConnectionKey | null;
}

export interface SealedSecret {
  readonly sealed: string;
  readonly keyVersion: number;
}

const BASE64 = /^[A-Za-z0-9+/]+={0,2}$/;

/** The version (fingerprint) of a raw key: the first 31 bits of its SHA-256, never 0. */
export function keyVersionOf(key: Buffer): number {
  const v = createHash("sha256").update(key).digest().readUInt32BE(0) & 0x7fffffff;
  return v === 0 ? 1 : v;
}

function parseKey(value: string, name: string): ConnectionKey {
  const v = value.trim();
  if (!BASE64.test(v)) throw new ConnectionSecretsError("key_invalid", `${name} is not base64.`);
  const key = Buffer.from(v, "base64");
  if (key.length !== KEY_BYTES) {
    throw new ConnectionSecretsError("key_invalid", `${name} must be ${KEY_BYTES} bytes (base64); it is ${key.length}.`);
  }
  return { version: keyVersionOf(key), key };
}

/**
 * The keys from their base64 settings. Throws when the current key is missing
 * or either key is not 32 bytes (a bad previous key is refused too, rather
 * than quietly leaving old rows unopenable mid-rotation).
 */
export function connectionKeysFrom(current: string | null | undefined, previous?: string | null): ConnectionKeys {
  if (!current || !current.trim()) {
    throw new ConnectionSecretsError("key_missing", "CONNECTIONS_SECRET_KEY is not set: connections are unavailable.");
  }
  const cur = parseKey(current, "CONNECTIONS_SECRET_KEY");
  const prev = previous && previous.trim() ? parseKey(previous, "CONNECTIONS_SECRET_KEY_PREVIOUS") : null;
  return { current: cur, previous: prev && prev.version !== cur.version ? prev : null };
}

/** The keys from the Nitro runtime config. Server only. */
export function connectionKeysFromRuntime(): ConnectionKeys {
  const config = useRuntimeConfig();
  return connectionKeysFrom(
    config.connectionsSecretKey as string | undefined,
    config.connectionsSecretKeyPrevious as string | undefined
  );
}

function aadOf(orgId: string): Buffer {
  if (!orgId) throw new ConnectionSecretsError("malformed", "A sealed secret needs its organization.");
  return Buffer.from(`hoa_connections:${orgId}`, "utf8");
}

/** Seal a string for one organization with the current key and a fresh IV. */
export function sealSecret(plaintext: string, orgId: string, keys: ConnectionKeys): SealedSecret {
  const { key, version } = keys.current;
  const iv = randomBytes(IV_BYTES);
  const cipher = createCipheriv(ALGORITHM, key, iv, { authTagLength: TAG_BYTES });
  cipher.setAAD(aadOf(orgId));
  const body = Buffer.concat([cipher.update(plaintext, "utf8"), cipher.final(), cipher.getAuthTag()]);
  return {
    sealed: `${FORMAT}.${version}.${iv.toString("base64url")}.${body.toString("base64url")}`,
    keyVersion: version,
  };
}

interface Parsed {
  readonly version: number;
  readonly iv: Buffer;
  readonly body: Buffer;
}

function parse(sealed: string): Parsed {
  const parts = typeof sealed === "string" ? sealed.split(".") : [];
  if (parts.length !== 4 || parts[0] !== FORMAT) throw new ConnectionSecretsError("malformed", "Not a sealed connection secret.");
  const version = Number(parts[1]);
  const iv = Buffer.from(parts[2]!, "base64url");
  const body = Buffer.from(parts[3]!, "base64url");
  if (!Number.isInteger(version) || version <= 0 || iv.length !== IV_BYTES || body.length < TAG_BYTES) {
    throw new ConnectionSecretsError("malformed", "Not a sealed connection secret.");
  }
  return { version, iv, body };
}

/** The key version a sealed value names, without opening it. */
export function sealedKeyVersion(sealed: string): number {
  return parse(sealed).version;
}

function keyFor(version: number, keys: ConnectionKeys): Buffer {
  if (keys.current.version === version) return keys.current.key;
  if (keys.previous?.version === version) return keys.previous.key;
  throw new ConnectionSecretsError("key_unknown", "This secret was sealed with a key this server does not hold.");
}

/** Open a sealed value for one organization. Throws on any tampering, wrong organization or unknown key. */
export function openSecret(sealed: string, orgId: string, keys: ConnectionKeys): string {
  const { version, iv, body } = parse(sealed);
  const key = keyFor(version, keys);
  const tag = body.subarray(body.length - TAG_BYTES);
  const data = body.subarray(0, body.length - TAG_BYTES);
  try {
    const decipher = createDecipheriv(ALGORITHM, key, iv, { authTagLength: TAG_BYTES });
    decipher.setAAD(aadOf(orgId));
    decipher.setAuthTag(tag);
    return Buffer.concat([decipher.update(data), decipher.final()]).toString("utf8");
  } catch {
    throw new ConnectionSecretsError("tampered", "This sealed secret does not open: it was changed or belongs elsewhere.");
  }
}

/** Credentials are a flat map of strings (token, api key, site id …). */
export type ConnectionCredentials = Readonly<Record<string, string>>;

export function sealCredentials(credentials: ConnectionCredentials, orgId: string, keys: ConnectionKeys): SealedSecret {
  return sealSecret(JSON.stringify(credentials), orgId, keys);
}

export function openCredentials(sealed: string, orgId: string, keys: ConnectionKeys): ConnectionCredentials {
  const text = openSecret(sealed, orgId, keys);
  let value: unknown;
  try {
    value = JSON.parse(text);
  } catch {
    throw new ConnectionSecretsError("malformed", "The sealed credentials are not readable.");
  }
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    throw new ConnectionSecretsError("malformed", "The sealed credentials are not readable.");
  }
  const out: Record<string, string> = {};
  for (const [k, v] of Object.entries(value)) if (typeof v === "string") out[k] = v;
  return out;
}

/** True when a sealed value was not sealed with the current key. */
export function needsReseal(sealed: string, keys: ConnectionKeys): boolean {
  return sealedKeyVersion(sealed) !== keys.current.version;
}

/**
 * Reseal a value with the current key (a rotation). Null when it is already
 * sealed with the current key. Throws when it does not open with either key.
 */
export function resealSecret(sealed: string, orgId: string, keys: ConnectionKeys): SealedSecret | null {
  if (!needsReseal(sealed, keys)) return null;
  return sealSecret(openSecret(sealed, orgId, keys), orgId, keys);
}
