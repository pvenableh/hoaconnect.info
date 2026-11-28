/**
 * Launch intents: how the installed app says where a launch came from.
 *
 * The manifest's `start_url` carries `?source=pwa` and each shortcut
 * `?source=shortcut` (`manifest.ts`). The shortcut's path is already its surface
 * (Pay dues → `/{slug}/payments`, and so on), so the intent is only the param.
 * It is consumed on arrival: read once, then dropped from the address with a
 * replace, so a reload, Back, or a link shared from the installed app does not
 * carry a launch that did not happen.
 */
export const LAUNCH_SOURCES = ["pwa", "shortcut"] as const;
export type LaunchSource = (typeof LAUNCH_SOURCES)[number];

type Query = Record<string, unknown>;

/**
 * The launch source in a route query, and the query without it. `source` is
 * null (and the query untouched) when there is no launch param, or when
 * `source` holds something else: a `source` that is not ours is left alone.
 */
export function consumeLaunchParam(query: Query): { source: LaunchSource | null; query: Query } {
  const raw = query.source;
  if (typeof raw !== "string" || !(LAUNCH_SOURCES as readonly string[]).includes(raw)) {
    return { source: null, query };
  }
  const { source: _dropped, ...rest } = query;
  return { source: raw as LaunchSource, query: rest };
}
