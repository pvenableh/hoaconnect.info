/**
 * The pure half of `pnpm check:phone`: which routes, how the result prints, whether the
 * run passes. Kept out of check-phone-layout.ts so it can be tested without a browser.
 */

/** Every `/demo/admin/*` index route Session 9 swept (announcements and email redirect to communications), plus Today. */
export const DEFAULT_ROUTES = [
  "/demo",
  "/demo/admin/requests",
  "/demo/admin/payments",
  "/demo/admin/members",
  "/demo/admin/expenses",
  "/demo/admin/units",
  "/demo/admin/documents",
  "/demo/admin/users",
  "/demo/admin/communications",
  "/demo/admin/responsibilities",
  "/demo/admin/approvals",
  "/demo/admin/boardroom",
  "/demo/admin/channels",
  "/demo/admin/files",
  "/demo/admin/meetings",
  "/demo/admin/moderation",
  "/demo/admin/projects",
  "/demo/admin/settings",
  "/demo/admin/teams",
];

export interface ProbeResult {
  overflowCount: number;
  overflow?: Array<{ tag: string; cls: string; text: string; right: number }>;
  firstRowTop: number | null;
  firstContentTop?: number | null;
  scrollWidth?: number;
  vw?: number;
  pass: boolean;
}

export interface Parsed {
  base: string;
  routes: string[];
}

/** `--base URL` (or BASE_URL), then routes: anything starting with "/" (or a bare path after the flag). */
export function parseArgs(argv: string[], env: Record<string, string | undefined> = {}): Parsed {
  let base = env.BASE_URL || "http://localhost:3000";
  const routes: string[] = [];
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i]!;
    if (a === "--") continue;
    if (a === "--base") {
      base = argv[++i] ?? base;
    } else if (a.startsWith("--base=")) {
      base = a.slice("--base=".length);
    } else if (a.startsWith("/")) {
      routes.push(a);
    }
  }
  return { base: base.replace(/\/+$/, ""), routes: routes.length ? routes : [...DEFAULT_ROUTES] };
}

/**
 * The pixels the worst element's right edge passes the viewport; 0 when none does.
 * `scrollWidth` is not used: the app clips the page sideways (html/body overflow-x),
 * so a wide scroller's content can make it read 982 while nothing can scroll.
 */
export function overflowPx(r: ProbeResult, vw = 375): number {
  return Math.max(0, ...(r.overflow ?? []).map((o) => o.right - vw));
}

export function formatLine(path: string, r: ProbeResult): string {
  const kind = r.firstRowTop !== null ? "row" : r.firstContentTop != null ? "content" : "none";
  const top = r.firstRowTop ?? r.firstContentTop ?? null;
  return `${r.pass ? "PASS" : "FAIL"} ${path}  overflow=${overflowPx(r, r.vw ?? 375)}px  first-${kind}=${top === null ? "-" : `${top}px`}`;
}

export const exitCode = (results: ProbeResult[]): 0 | 1 => (results.length > 0 && results.every((r) => r.pass) ? 0 : 1);
