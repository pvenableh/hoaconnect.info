/**
 * The 1033 Lenox old-link map (docs/spec-1033-final-migration.md §5 M3d), kept
 * apart from redirects.ts so it can be tested without either Directus.
 */
import { normalizeRedirectPath } from "../../core/shared/domains/redirects";

/** Written pages that move to /p/<slug>: legacy path → page slug. */
export const WRITTEN_PAGES: Record<string, string> = {
  "/access-control": "access-control",
  "/door-numbers": "door-numbers",
  "/doorbell-cameras": "doorbell-cameras",
  "/elevator-interiors": "elevator-interiors",
  "/exterior-floor-colors": "exterior-floor-colors",
  "/paint-railings": "paint-railings",
  "/storage-lockers": "storage-lockers",
  "/volunteer": "volunteer",
  "/welcome": "welcome",
  "/2024-budget-surplus": "budget-surplus-2024",
};

export interface RedirectMapData {
  slug: string;
  /** Sent announcements: the legacy `url` and the target's web_slug or id. */
  announcements: Array<{ url: string; target: string }>;
  presentations: Array<{ url: string; id: string }>;
  /** Slugs of pages residents can open today; the rest go to the community home. */
  publishedPages: ReadonlySet<string>;
}

export function build1033Paths({ slug, announcements, presentations, publishedPages }: RedirectMapData): Record<string, string> {
  const org = `/${slug}`;
  const paths: Record<string, string> = {};
  const to = (target: string, ...from: string[]) => {
    for (const f of from) paths[normalizeRedirectPath(f)] = target;
  };

  for (const a of announcements) to(`${org}/announcements/email/${encodeURIComponent(a.target)}`, `/announcements/email/${a.url}`);
  for (const p of presentations) to(`${org}/presentations/${p.id}`, `/presentations/${p.url}`);
  for (const [from, page] of Object.entries(WRITTEN_PAGES)) to(publishedPages.has(page) ? `${org}/p/${page}` : org, from);

  to(`${org}/spaces`, "/parking-garage");
  to(`${org}/rules`, "/rules-regulations", "/rules-regulations/*");
  to(`${org}/governing`, "/corporation");
  to(`${org}/meetings`, "/board-meetings", "/meetings");
  to(`${org}/announcements`, "/announcements");
  to(`${org}/security`, "/security");
  to(`${org}/ideas`, "/community-ideas");
  to(`${org}/documents`, "/documents");
  to(`${org}/requests`, "/request", "/requests", "/requests/*");
  to(`${org}/projects`, "/projects", "/projects/*");
  to(`${org}/tasks`, "/tasks", "/tasks/*");
  to(`${org}/admin/channels`, "/channels");
  to("/units", "/units/*");
  to(`${org}/admin`, "/admin/*");
  to(`${org}/financials`, "/financials", "/financials/*", "/my-finances");
  to("/auth/login", "/auth/signin", "/auth/logout", "/auth/user-invite", "/pending");
  to("/auth/forgot-password", "/auth/password-reset");
  // The public landing covers the old intro (Peter, 2026-12-08: its page was deleted).
  to("/", "/feed", "/index-landing", "/intro");
  return paths;
}
