// settings-tab-moved — Features and Payment setup were tabs of Organization
// (?tab=modules, ?tab=payments) and are setup step pages of their own now
// (/admin/settings/features, /admin/settings/payments). An old link (a bookmark,
// an email, the help) goes to the new page. Redirects only: it refuses nobody.
const MOVED: Record<string, string> = { modules: "features", payments: "payments" };

export default defineNuxtRouteMiddleware((to) => {
  const page = MOVED[String(to.query.tab ?? "")];
  if (!page) return;
  const at = to.path.replace(/\/organization\/?$/, `/${page}`);
  return navigateTo(at, { replace: true });
});
