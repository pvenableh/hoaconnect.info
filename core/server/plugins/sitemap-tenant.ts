// A community's own domain serves its own sitemap (plan session 13).
//
// @nuxtjs/sitemap builds one sitemap from the app's routes, and its URLs resolve
// against the site config, which site-config-tenant.ts already points at the
// community's origin per request. So on www.605lincolnroad.com the platform's
// sitemap came out on the community's origin: /auth/login, /signup, /pricing…
// listed as pages of 605 Lincoln Road. Here, before the module normalises the
// URLs (`sitemap:input`), a host that resolves to a community swaps them for that
// community's own: its landing, with the SEO tab's change frequency and priority,
// or nothing when the tab says not to index it. The platform host is untouched.
//
// robots.txt needs nothing: its `Sitemap:` line is resolved against the same
// per-request site URL, so it already points at the community's /sitemap.xml.
// The module caches the XML per host (10 minutes, production only), so an SEO
// tab save shows up there within that window.
import type { H3Event } from "h3";
import { readItem } from "@directus/sdk";
import { normalizeHost } from "#core/shared/domains/host";
import { communitySitemapEntries, type CommunitySitemapSeo } from "#core/shared/seo/sitemap";
import { resolveOrgForHost } from "../utils/host-resolver";

// @nuxtjs/sitemap's own hook types do not reach this layer's typecheck; the
// slice of its `SitemapInputCtx` this reads and writes.
interface SitemapInputCtx {
  event?: H3Event;
  urls: unknown[];
}
type SitemapHooks = { hook: (name: "sitemap:input", fn: (ctx: SitemapInputCtx) => Promise<void>) => void };

export default defineNitroPlugin((nitroApp) => {
  (nitroApp.hooks as unknown as SitemapHooks).hook("sitemap:input", async (ctx) => {
    if (!ctx.event) return;
    const url = getRequestURL(ctx.event, { xForwardedHost: true, xForwardedProto: true });
    const host = normalizeHost(url.host);
    if (!host) return;
    const org = await resolveOrgForHost(host);
    if (!org) return;

    let seo: CommunitySitemapSeo | null = null;
    try {
      const row = (await getTypedDirectus().request(
        readItem("hoa_organizations", org.id, { fields: [{ settings: ["seo"] }] })
      )) as { settings?: { seo?: CommunitySitemapSeo | null } | null } | null;
      seo = row?.settings?.seo ?? null;
    } catch {
      // The settings can't be read: list the landing with the defaults rather
      // than the platform's pages.
    }
    ctx.urls = communitySitemapEntries(seo);
  });
});
