/**
 * Old links on a custom domain: pure rules for the redirect map a community
 * keeps in `hoa_organizations.domain_config.redirects`. No Directus, no H3.
 *
 * Targets are always paths on the same site, so a bad map can't turn the domain
 * into an open redirect. Anything malformed is ignored, not repaired.
 */

export interface DomainRedirects {
  /** Legacy path (lowercase, no trailing slash, optionally `prefix/*`) → path. */
  paths: Record<string, string>;
  /** Hosts that used to serve files, e.g. the old CMS. */
  asset_hosts: string[];
  /** File ids an asset host may send on. */
  assets: string[];
  /**
   * The `assets` ids that aren't public images: Directus refuses them
   * anonymously, so they open on the community's domain after sign-in.
   * Absent in older maps.
   */
  documents?: string[];
}

/** Legacy image presets → widths. */
const ASSET_PRESETS: Record<string, number> = { small: 400, medium: 800, large: 1600 };
const ASSET_PARAMS = ["width", "height", "fit", "quality"];
const FILE_ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

/** Decoded, lowercase, no trailing slash. "" when it isn't an absolute path. */
export function normalizeRedirectPath(path: string): string {
  if (!path || path[0] !== "/") return "";
  let decoded = path;
  try {
    decoded = decodeURI(path);
  } catch {
    // A stray `%`: match it as written.
  }
  return decoded.toLowerCase().replace(/\/+$/, "") || "/";
}

/**
 * A single leading `/`: never `//`, a scheme, a backslash (browsers read `/\`
 * as `//`) or a space or control character (stripped by URL parsers).
 */
export function isSafeTarget(target: unknown): target is string {
  // eslint-disable-next-line no-control-regex
  return typeof target === "string" && /^\/(?!\/)/.test(target) && !/[\\\u0000- \u007f]/.test(target);
}

/** Read whatever is stored into a usable map; null when there is nothing in it. */
export function parseRedirects(raw: unknown): DomainRedirects | null {
  if (!raw || typeof raw !== "object") return null;
  const r = raw as Record<string, unknown>;
  const paths: Record<string, string> = {};
  if (r.paths && typeof r.paths === "object" && !Array.isArray(r.paths)) {
    for (const [from, to] of Object.entries(r.paths)) {
      const key = normalizeRedirectPath(from);
      if (key && isSafeTarget(to)) paths[key] = to;
    }
  }
  const strings = (v: unknown) =>
    Array.isArray(v) ? v.filter((s): s is string => typeof s === "string").map((s) => s.trim().toLowerCase()) : [];
  const asset_hosts = strings(r.asset_hosts).filter(Boolean);
  const assets = strings(r.assets).filter((id) => FILE_ID.test(id));
  if (!Object.keys(paths).length && !asset_hosts.length) return null;
  const documents = strings(r.documents).filter((id) => assets.includes(id));
  return { paths, asset_hosts, assets, ...(documents.length ? { documents } : {}) };
}

/** Re-attach the request's query string, ahead of any `#fragment`. */
function withQuery(target: string, search: string): string {
  const query = search.replace(/^\?/, "");
  if (!query) return target;
  const [base = "", hash] = target.split(/#(.*)/s);
  return `${base}${base.includes("?") ? "&" : "?"}${query}${hash === undefined ? "" : `#${hash}`}`;
}

/**
 * Where does this request URL (path plus query) go? Exact match first, then the
 * longest `prefix/*`, which covers paths below the prefix, not the prefix itself.
 * Null means leave the request alone.
 */
export function matchRedirect(url: string, redirects: DomainRedirects | null): string | null {
  if (!redirects) return null;
  const q = url.indexOf("?");
  const path = normalizeRedirectPath(q === -1 ? url : url.slice(0, q));
  if (!path) return null;
  const { paths } = redirects;
  let target = Object.hasOwn(paths, path) ? paths[path] : undefined;
  for (let at = path.lastIndexOf("/"); target === undefined && at >= 0; at = path.lastIndexOf("/", at - 1)) {
    const key = `${path.slice(0, at)}/*`;
    if (Object.hasOwn(paths, key) && path.length > at + 1) target = paths[key];
    if (at === 0) break;
  }
  // A target that is the requested path would loop.
  if (!isSafeTarget(target) || normalizeRedirectPath(target.split(/[?#]/)[0]!) === path) return null;
  return withQuery(target, q === -1 ? "" : url.slice(q));
}

/** App route that opens a file for a signed-in viewer. */
export const FILE_OPEN_PATH = "/files";

/** `/files/<id>` and nothing else: one of the two `?redirect=` targets sign-in follows. */
export function isFileOpenPath(path: unknown): path is string {
  return typeof path === "string" && path.startsWith(`${FILE_OPEN_PATH}/`) && FILE_ID.test(path.slice(FILE_OPEN_PATH.length + 1));
}

/**
 * App route that opens an owner's receipt or year-end statement PDF from an
 * email (2.6): `/money-docs/receipt/<transaction>?org=<id>` or
 * `/money-docs/year-end/<year>?org=<id>`. Signed out, it goes to sign-in, which
 * comes back here; signed in, to the API route that draws the PDF.
 */
export const MONEY_DOC_PATH = "/money-docs";
const MONEY_DOC = /^\/money-docs\/(receipt\/[\w-]{1,64}|year-end\/\d{4})\?org=[\w-]{1,64}$/;

/** A money-doc link and nothing else: the third `?redirect=` target sign-in follows (a full load). */
export function isMoneyDocPath(path: unknown): path is string {
  return typeof path === "string" && MONEY_DOC.test(path);
}

/** The API route a money-doc link opens, or null when it is not one. */
export function moneyDocApiPath(path: string): string | null {
  const m = isMoneyDocPath(path) ? /^\/money-docs\/(receipt|year-end)\/([\w-]+)\?org=([\w-]+)$/.exec(path) : null;
  if (!m) return null;
  const [, kind, id, org] = m;
  return kind === "receipt" ? `/api/org/money/receipts/${id}.pdf?orgId=${org}` : `/api/org/money/statements/year-end.pdf?orgId=${org}&year=${id}`;
}

/**
 * `/<community>/announcements/email/<slug or id>` and nothing else (the
 * community is absent on its own domain): the other `?redirect=` target
 * sign-in follows, so a private email's link comes back to the email.
 */
export function isEmailWebPath(path: unknown): path is string {
  return typeof path === "string" && /^(?:\/[A-Za-z0-9][\w-]*)?\/announcements\/email\/[A-Za-z0-9][\w-]*$/.test(path);
}

/**
 * The member pages a letter from the board links (core/shared/email/quick-links.ts)
 * and nothing else: `/<community>/requests?new=request`, `/meetings`, `/documents`,
 * `/payments`. Another `?redirect=` target sign-in follows; each page has its own gate.
 */
export function isLetterPagePath(path: unknown): path is string {
  return typeof path === "string" && /^\/[A-Za-z0-9][\w-]*\/(?:requests(?:\?new=request)?|meetings|documents|payments)$/.test(path);
}

/**
 * The path on the community's own domain for a document an asset host was asked
 * for, or null when the request isn't a listed document.
 */
export function documentRedirectPath(url: string, redirects: DomainRedirects): string | null {
  const id = assetRedirectPath(url, redirects)?.slice("/assets/".length).split("?")[0];
  return id && redirects.documents?.includes(id) ? `${FILE_OPEN_PATH}/${id}` : null;
}

/**
 * The Directus path (`/assets/<id>?…`) for a request on an asset host, or null
 * when the path isn't a listed file.
 */
export function assetRedirectPath(url: string, redirects: DomainRedirects): string | null {
  const q = url.indexOf("?");
  const path = q === -1 ? url : url.slice(0, q);
  // Directus also serves /assets/<id>/<filename>.
  const id = /^\/assets\/([0-9a-f-]{36})(?:\/[^/]*)?$/i.exec(path)?.[1]?.toLowerCase();
  if (!id || !redirects.assets.includes(id)) return null;
  const from = new URLSearchParams(q === -1 ? "" : url.slice(q));
  const to = new URLSearchParams();
  const preset = from.get("key") ?? "";
  if (Object.hasOwn(ASSET_PRESETS, preset)) to.set("width", String(ASSET_PRESETS[preset]));
  for (const name of ASSET_PARAMS) {
    const value = from.get(name);
    if (value) to.set(name, value);
  }
  const query = to.toString();
  return `/assets/${id}${query ? `?${query}` : ""}`;
}
