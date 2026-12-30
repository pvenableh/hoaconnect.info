// A community's Home Screen and manifest icon, as an opaque square PNG.
// `/api/app-icon/{slug}/{size}.png`, or `maskable-{size}.png` for the manifest's
// maskable entry. Source, from #core/shared/pwa/app-icon: the community's icon
// (cropped square), else its logo (trimmed and fitted on a white tile), else a
// redirect to the platform's icon. iOS fills a transparent icon with black, so
// every rendered icon is flattened onto white.

import sharp from "sharp";
import { readItems } from "@directus/sdk";
import { LOGO_FILL, appIconSource, parseAppIconFile, staticAppIcon } from "#core/shared/pwa/app-icon";

const SLUG = /^[a-z0-9][a-z0-9-]{0,63}$/;
const WHITE = { r: 255, g: 255, b: 255, alpha: 1 };

export default defineEventHandler(async (event) => {
  const slug = getRouterParam(event, "slug") ?? "";
  const parsed = parseAppIconFile(getRouterParam(event, "file") ?? "");
  if (!SLUG.test(slug) || !parsed) throw createError({ statusCode: 404 });
  const { size, maskable } = parsed;
  const config = useRuntimeConfig();

  const rows = (await getTypedDirectus().request(
    readItems("hoa_organizations", {
      filter: {
        _and: [{ slug: { _eq: slug } }, { status: { _in: ["active", "inactive"] as unknown as ["active"] } }],
      },
      fields: [{ settings: ["icon", "logo"] }] as any,
      limit: 1,
    })
  )) as Array<{ settings?: { icon?: string | null; logo?: string | null } | null }>;
  if (!rows?.length) throw createError({ statusCode: 404 });

  // A logo or icon change shows within the hour in a browser, a day at the CDN.
  setResponseHeader(event, "Cache-Control", "public, max-age=3600, s-maxage=86400, stale-while-revalidate=604800");

  const source = appIconSource(rows[0]?.settings);
  const fallback = () =>
    sendRedirect(
      event,
      !maskable && config.public.defaultIconId
        ? `${config.public.directus.url}/assets/${config.public.defaultIconId}?key=${size <= 192 ? "icon-192" : "icon-512"}`
        : staticAppIcon(size, maskable),
      302
    );
  if (!source) return fallback();

  let original: Buffer;
  try {
    const token = config.directusServerToken;
    const res = await $fetch.raw<ArrayBuffer>(`${config.public.directus.url}/assets/${source.fileId}`, {
      // Uncropped and see-through (a logo is fitted onto its tile below), at
      // most 1280 wide: an image preset (core/shared/asset-url.ts).
      query: { key: "w1280" },
      responseType: "arrayBuffer",
      headers: token ? { Authorization: `Bearer ${token}` } : undefined,
    });
    original = Buffer.from(res._data!);
  } catch (error) {
    console.error("[app-icon] could not fetch", source.fileId, error);
    return fallback();
  }

  let png: Buffer;
  if (source.kind === "icon" && !maskable) {
    png = await sharp(original).resize(size, size, { fit: "cover" }).flatten({ background: WHITE }).png().toBuffer();
  } else {
    // A logo, or any icon for the maskable slot: fit it inside the tile's safe area.
    const fill = source.kind === "icon" ? 0.8 : LOGO_FILL[maskable ? "maskable" : "any"];
    const box = Math.round(size * fill);
    const trimmed = source.kind === "logo" ? await sharp(original).trim({ threshold: 12 }).toBuffer().catch(() => original) : original;
    const mark = await sharp(trimmed)
      .resize(box, box, { fit: "contain", background: { r: 255, g: 255, b: 255, alpha: 0 } })
      .png()
      .toBuffer();
    // sharp composites last in its pipeline, so drop the alpha in a second pass.
    const tile = await sharp({ create: { width: size, height: size, channels: 3, background: WHITE } })
      .composite([{ input: mark, gravity: "centre" }])
      .png()
      .toBuffer();
    png = await sharp(tile).removeAlpha().png().toBuffer();
  }

  setResponseHeader(event, "Content-Type", "image/png");
  return png;
});
