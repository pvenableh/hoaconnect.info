// A community's own domain is its own site to search engines (plan session 12).
//
// The site config (@nuxtjs/seo) is built once from APP_URL and the platform's
// name, so on www.605lincolnroad.com every canonical link and og:url pointed at
// app.hoaconnect.info: the community's domain read as a copy of the platform's.
// Per request, a host that resolves to a community (the same cached resolver
// the routing layer uses) gets its own origin and name pushed over the defaults.
// A community reached as a path on the platform host keeps the platform origin;
// its canonical is that path.
import type { H3Event } from "h3";
import { normalizeHost } from "#core/shared/domains/host";
import { resolveOrgForHost } from "../utils/host-resolver";

export default defineNitroPlugin((nitroApp) => {
  nitroApp.hooks.hook("site-config:init", async ({ event, siteConfig }) => {
    // nuxt-site-config 5 types the event as `Pick<RequestEvent, "context">`, but
    // on nitro 2 it still passes the whole h3 event (runtime/server/init.js).
    const url = getRequestURL(event as H3Event, { xForwardedHost: true, xForwardedProto: true });
    const host = normalizeHost(url.host);
    if (!host) return;
    let org: Awaited<ReturnType<typeof resolveOrgForHost>> = null;
    try {
      org = await resolveOrgForHost(host);
    } catch {
      return; // the defaults stand
    }
    if (!org) return;
    siteConfig.push({
      _context: "community-host",
      _priority: 10,
      url: url.origin,
      ...(org.name ? { name: org.name } : {}),
    });
  });
});
