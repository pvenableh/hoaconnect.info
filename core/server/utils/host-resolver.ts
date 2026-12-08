// server/utils/host-resolver.ts
// THE Host → org resolver. One place that answers "which community does this
// request belong to?", with a short-TTL cache in front of Directus.
//
// Why the cache: tenancy is resolved on essentially every request that arrives
// on a custom domain (middleware, by-domain, the PWA manifest, transactional
// link building), and each miss was a full Directus round-trip. Domain rows
// change roughly never, so a 60s TTL turns a per-request query into a per-minute
// one at zero correctness cost.
//
// Invalidation is BEST-EFFORT AND LOCAL. Nitro on Vercel runs many isolated
// instances; `invalidateHostCache()` clears the instance that served the write,
// not the fleet. The TTL is the real guarantee: a domain connect/verify/
// disconnect is live everywhere within TTL_MS. Don't build anything that needs
// invalidation to be immediate and global — it isn't.
import { readItems } from "@directus/sdk";
import { hostCandidates, normalizeHost, pickOrgForHost } from "#core/shared/domains/host";
import { parseRedirects, type DomainRedirects } from "#core/shared/domains/redirects";

export interface ResolvedHostOrg {
  id: string;
  slug: string;
  name: string | null;
}

/** Positive entries live a minute; a miss is re-checked sooner so a freshly
 *  verified domain starts serving quickly instead of 404-ing for a full TTL. */
const TTL_MS = 60_000;
const NEGATIVE_TTL_MS = 15_000;
/** Bound the map: an unmatched Host header is attacker-supplied and would
 *  otherwise let anyone grow the negative cache without limit. */
const MAX_ENTRIES = 500;

/** What a host resolves to. `redirects` stays out of `ResolvedHostOrg`, which
 *  is handed to the public (by-domain). */
interface HostEntry {
  org: ResolvedHostOrg;
  redirects: DomainRedirects | null;
  /** The org's stored custom domain, bare. */
  domain: string;
}

interface CacheEntry {
  value: HostEntry | null;
  expires: number;
}

const cache = new Map<string, CacheEntry>();
/** In-flight lookups, so a burst on a cold instance makes ONE Directus call. */
const inflight = new Map<string, Promise<HostEntry | null>>();

function readCache(key: string): CacheEntry | undefined {
  const hit = cache.get(key);
  if (!hit) return undefined;
  if (hit.expires <= Date.now()) {
    cache.delete(key);
    return undefined;
  }
  return hit;
}

function writeCache(key: string, value: HostEntry | null): void {
  if (cache.size >= MAX_ENTRIES) {
    // Cheap eviction: drop the oldest insertion. Map preserves insertion order,
    // and every entry expires on its own anyway — this only caps memory.
    const oldest = cache.keys().next().value;
    if (oldest !== undefined) cache.delete(oldest);
  }
  cache.set(key, { value, expires: Date.now() + (value ? TTL_MS : NEGATIVE_TTL_MS) });
}

type HostRow = {
  id: string;
  slug: string;
  name: string | null;
  custom_domain: string | null;
  domain_config?: { redirects?: unknown } | null;
};

/** Verified, live orgs whose custom domain is one of `domains`. */
async function readVerifiedOrgs(domains: string[]): Promise<HostRow[]> {
  const directus = getTypedDirectus();
  return (await directus.request(
    readItems("hoa_organizations", {
      filter: {
        custom_domain: { _in: domains },
        domain_verified: { _eq: true },
        status: { _in: ["active", "inactive"] },
      },
      fields: ["id", "slug", "name", "custom_domain", "domain_config"],
      limit: 5,
    })
  )) as unknown as HostRow[];
}

function toEntry(row: HostRow): HostEntry {
  return {
    org: { id: row.id, slug: row.slug, name: row.name ?? null },
    redirects: parseRedirects(row.domain_config?.redirects),
    domain: normalizeHost(row.custom_domain).replace(/^www\./, ""),
  };
}

/**
 * The raw lookup. THROWS when Directus is unreachable, so callers can tell
 * "this host belongs to nobody" apart from "we couldn't find out" — the cache
 * depends on that distinction (a cached outage would keep custom domains dark
 * for a full negative TTL after Directus recovers).
 */
async function lookupOrgByHost(host: string): Promise<HostEntry | null> {
  const candidates = hostCandidates(host);
  if (!candidates.length) return null;
  const match = pickOrgForHost(host, await readVerifiedOrgs(candidates));
  return match ? toEntry(match) : null;
}

/**
 * An asset host (`admin.example.com`) belongs to an org only when it sits under
 * that org's verified domain AND the org lists it, so no community can claim
 * another's subdomain.
 */
async function lookupOrgByAssetHost(host: string): Promise<HostEntry | null> {
  const labels = host.split(".");
  // Parent domains, nearest first, never a bare TLD. Capped: the Host is
  // attacker-supplied.
  const parents = labels.slice(1, -1).map((_, i) => labels.slice(i + 1).join(".")).slice(-3);
  if (!parents.length) return null;
  const rows = await readVerifiedOrgs([...new Set(parents.flatMap(hostCandidates))]);
  const match = rows.find((r) => {
    const domain = normalizeHost(r.custom_domain).replace(/^www\./, "");
    return host.endsWith(`.${domain}`) && parseRedirects(r.domain_config?.redirects)?.asset_hosts.includes(host);
  });
  return match ? toEntry(match) : null;
}

/** Uncached lookup: verified custom domain → org. Kept for the rare caller that
 *  must not read a cached answer (the Caddy cert gate); prefer `resolveOrgForHost`
 *  everywhere else. Returns null rather than throwing on a Directus failure. */
export async function fetchOrgByHost(host?: string | null): Promise<ResolvedHostOrg | null> {
  const key = normalizeHost(host);
  if (!key) return null;
  try {
    return (await lookupOrgByHost(key))?.org ?? null;
  } catch {
    return null;
  }
}

function cached(key: string, lookup: () => Promise<HostEntry | null>): Promise<HostEntry | null> {
  const hit = readCache(key);
  if (hit) return Promise.resolve(hit.value);

  const pending = inflight.get(key);
  if (pending) return pending;

  const p = lookup()
    .then((value) => {
      writeCache(key, value);
      return value;
    })
    .catch(() => {
      // Directus unreachable. Behave like "no match" for THIS request rather
      // than 500-ing every page on a custom domain — but do NOT cache it, or
      // the outage would outlive itself by a full negative TTL.
      return null;
    })
    .finally(() => {
      inflight.delete(key);
    });
  inflight.set(key, p);
  return p;
}

/**
 * Resolve the org that owns this request Host, or null. Cached; safe to call
 * many times per request.
 */
export async function resolveOrgForHost(host?: string | null): Promise<ResolvedHostOrg | null> {
  const key = normalizeHost(host);
  if (!key) return null;
  return (await cached(key, () => lookupOrgByHost(key)))?.org ?? null;
}

/**
 * The redirect map that applies to this Host: either a community's own domain,
 * or (`assetHost`) a listed file host under it. `domain` is the one to name to
 * a visitor of an asset host. Same cache and TTL as `resolveOrgForHost`.
 */
export async function resolveHostRedirects(
  host?: string | null
): Promise<{ redirects: DomainRedirects; assetHost: boolean; domain: string } | null> {
  const key = normalizeHost(host);
  if (!key) return null;
  const own = await cached(key, () => lookupOrgByHost(key));
  if (own) return own.redirects ? { redirects: own.redirects, assetHost: false, domain: key } : null;
  const parent = await cached(`asset:${key}`, () => lookupOrgByAssetHost(key));
  if (!parent?.redirects) return null;
  return { redirects: parent.redirects, assetHost: true, domain: parent.domain };
}

/**
 * Drop cached entries for a domain (and its www/bare twin) after a connect,
 * verify, or disconnect. Local to this instance — see the file header.
 * Called with no argument it clears everything (tests).
 */
export function invalidateHostCache(host?: string | null): void {
  if (host == null) {
    cache.clear();
    return;
  }
  const candidates = hostCandidates(host);
  for (const key of candidates) cache.delete(key);
  // Asset hosts under this domain.
  for (const key of cache.keys()) {
    if (key.startsWith("asset:") && candidates.some((d) => key.endsWith(`.${d}`))) cache.delete(key);
  }
}

/** Test seam: current cache size. */
export function hostCacheSize(): number {
  return cache.size;
}
