/**
 * Old links on a community's own domain (domain_config.redirects): emails keep
 * pointing at the paths and image hosts of the site the community moved from.
 * Runs before app routes, so a mapped path wins over the app's page there.
 */
import { isPlatformHost, normalizeHost } from "#core/shared/domains/host";
import { assetRedirectPath, documentRedirectPath, matchRedirect } from "#core/shared/domains/redirects";
import { resolveHostRedirects } from "../utils/host-resolver";

export default defineEventHandler(async (event) => {
  if (event.method !== "GET" && event.method !== "HEAD") return;
  const url = event.path;
  if (url.startsWith("/api/") || url.startsWith("/_nuxt/")) return;

  const config = useRuntimeConfig(event);
  const host = normalizeHost(getRequestHost(event, { xForwardedHost: true }));
  if (isPlatformHost(host, config.public.mainDomain as string)) return;

  const found = await resolveHostRedirects(host);
  if (!found) return;

  // 302 while the move can still be backed out; 301 after the soak.
  if (!found.assetHost) {
    const target = matchRedirect(url, found.redirects);
    return target ? sendRedirect(event, target, 302) : undefined;
  }

  // A document needs a session, which lives on the community's own domain.
  const document = documentRedirectPath(url, found.redirects);
  if (document) return sendRedirect(event, `https://${found.domain}${document}`, 302);

  const asset = assetRedirectPath(url, found.redirects);
  const directusUrl = (config.public.directus as { url?: string } | undefined)?.url?.replace(/\/+$/, "");
  if (asset && directusUrl) return sendRedirect(event, `${directusUrl}${asset}`, 302);

  setResponseStatus(event, 410);
  setResponseHeader(event, "content-type", "text/plain; charset=utf-8");
  return `This file moved. Sign in at ${found.domain}`;
});
