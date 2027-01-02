// A community's Header image for the app's top bar, as a PNG:
// `/api/header-image/{slug}/on-light.png` and `on-dark.png`. An all-white or
// all-black image is turned over for the mode it would vanish in
// (#core/shared/branding/header-image). 404 when none is set or it can't be
// drawn; the top bar then shows the community's icon or logo.
import sharp from "sharp";
import { readItems } from "@directus/sdk";
import { inkFor, parseHeaderImageFile, singleInk } from "#core/shared/branding/header-image";

const SLUG = /^[a-z0-9][a-z0-9-]{0,63}$/;
/** Three times the size the bar shows it at. */
const BOX = { width: 840, height: 144 };

export default defineEventHandler(async (event) => {
  const slug = getRouterParam(event, "slug") ?? "";
  const ground = parseHeaderImageFile(getRouterParam(event, "file") ?? "");
  if (!SLUG.test(slug) || !ground) throw createError({ statusCode: 404 });

  const rows = (await getTypedDirectus().request(
    readItems("hoa_organizations", {
      filter: {
        _and: [{ slug: { _eq: slug } }, { status: { _in: ["active", "inactive"] as unknown as ["active"] } }],
      },
      fields: [{ settings: ["header_image"] }] as any,
      limit: 1,
    })
  )) as Array<{ settings?: { header_image?: string | null } | null }>;
  const fileId = rows?.[0]?.settings?.header_image;
  if (!fileId) throw createError({ statusCode: 404 });

  const config = useRuntimeConfig();
  const token = config.directusServerToken;
  try {
    const res = await $fetch.raw<ArrayBuffer>(`${config.public.directus.url}/assets/${fileId}`, {
      query: { key: "w1280" },
      responseType: "arrayBuffer",
      headers: token ? { Authorization: `Bearer ${token}` } : undefined,
    });
    const { data, info } = await sharp(Buffer.from(res._data!))
      .resize(BOX.width, BOX.height, { fit: "inside" })
      .toColourspace("srgb")
      .ensureAlpha()
      .raw()
      .toBuffer({ resolveWithObject: true });
    const ink = inkFor(singleInk(data), ground);
    if (ink) for (let i = 0; i < data.length; i += 4) data.fill(ink === "white" ? 255 : 0, i, i + 3);
    const png = await sharp(data, { raw: { width: info.width, height: info.height, channels: 4 } }).png().toBuffer();
    setResponseHeader(event, "Cache-Control", "public, max-age=3600, s-maxage=86400, stale-while-revalidate=604800");
    setResponseHeader(event, "Content-Type", "image/png");
    return png;
  } catch (error) {
    console.error("[header-image] could not draw", fileId, error);
    throw createError({ statusCode: 404 });
  }
});
