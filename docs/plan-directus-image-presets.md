# Directus image presets — draft for approval

Status: **draft, nothing changed on Directus.** Drafted 2026-12-30.

## Why

Today the app asks Directus for images at any size it likes
(`/assets/<id>?width=…&height=…&fit=…`). Directus makes each new size on
request and **saves a copy of it in storage**, so every distinct size of every
image is another stored file. The app asks for about 45 distinct sizes from 32
files, some of them worked out at runtime (`width=${box.width * 2}`), so there
is no upper bound.

Named presets (Settings → Files & Storage → Storage Asset Presets) fix a short
list of sizes, formats and qualities. Once every URL uses a preset
(`?key=thumb`), Directus can be set to **allow presets only**. Then:

- each image has at most one stored copy per preset it is shown at;
- nobody can make Directus generate arbitrary sizes (a cheap way to fill storage
  and burn CPU);
- email images are guaranteed PNG or JPEG, never WebP (Outlook and Gmail don't
  render WebP).

Presets apply when images are **shown**. They don't help with uploads, so the
browser resizing before upload (4 MB, Vercel's 4.5 MB body limit) stays.

## Proposed presets (23)

Every preset sets **withoutEnlargement: true**, so a small picture is never blown
up. "Inside" keeps the whole picture; "cover" crops to fill the box.

### Thumbnails and avatars: square, cover, WebP, quality 80

| Key | Size | Replaces today |
|---|---|---|
| `thumb-sm` | 96 × 96 | avatars (`ASSET_IMAGE.avatar` 96), holder chips 40, task 40, project card 48, editing presence 56, thread 56, spaces 56 and 64, meeting attachments 64, unit items 72, project files 80, pet and vehicle 96 |
| `thumb-md` | 320 × 320 | account avatar 256, poll slide and room motion 160, file picker 160, decision card 240, meeting photos 240, channel attachments 240, Files grid 320 |

### Cards and crops: cover, WebP, quality 80

| Key | Size | Replaces today |
|---|---|---|
| `card` | 800 × 600 (4:3) | `ASSET_IMAGE.card` 800×600, decision compare 640×480 |
| `card-wide` | 960 × 540 (16:9) | decision option images 960×540 and 480×270 |
| `card-3x2` | 384 × 256 | decision editor option thumbnails 192×128 |
| `banner` | 1600 × 600 (8:3) | poll cover 1600×600, decision editor cover preview 320×120 |
| `gallery` | 1400 × 1000 | landing gallery 1400×1000 |

### Full-width pictures: inside (never cropped), WebP, quality 82

| Key | Width | Replaces today |
|---|---|---|
| `w480` | 480 | landing builder small preview 400, slides at 480 |
| `w960` | 960 | slides at 960 |
| `w1280` | 1280 | slides at 1280 |
| `w1600` | 1600 | lightbox 1600, page covers and page images 1600, landing sections and location 1400, slides at 1600 |
| `w1920` | 1920 | landing closing 1920, slides at 1920 |
| `w2560` | 2560 | slides at 2560 |

### Logos in the app: inside, WebP

| Key | Box | Replaces today |
|---|---|---|
| `logo` | 200 × 200 | `ASSET_IMAGE.logo` (org selector, sign-in, landing nav) |
| `logo-wide` | 600 × 200 | `ASSET_IMAGE.logoWide` (app nav) |

### Email: PNG or JPEG only, never WebP

| Key | Size | Format | Replaces today |
|---|---|---|---|
| `email-logo` | 600 × 240, inside | PNG, quality 80 | invitation, resend, pay page and template logos (`width=200`, `width=${logoWidth*2}`, `width=${box.width*2}&height=…`, `&height=${maxHeight}`). The email's own `width` attribute sets the shown size; one 2× source covers every box |
| `email-icon` | 144 × 144, inside | PNG, quality 80 | email icon 72×72 (now sharp at 2×) |
| `email-footer` | 1200 wide, inside | PNG, quality 80 | footer image `width=1200&format=png&fit=cover` |
| `email-callout` | 1160 × 480, cover | JPEG, quality 75, transform `modulate brightness 0.45` | callout banner (`core/shared/email/callout.ts`) |

### Sharing and app icons

| Key | Size | Format | Replaces today |
|---|---|---|---|
| `og` | 1200 × 630, cover | JPEG, quality 82 | SEO share image, community page share image (`imageUrl(…, 1200)`) |
| `og-logo` | 1200 × 630, contain, white background | JPEG | SEO fallback when only a logo exists |
| `icon-192` | 192 × 192 | PNG | manifest icons |
| `icon-512` | 512 × 512 | PNG | manifest icons, and the app-icon route's default-icon fallback |

## Decisions for you

1. **App icon sizes.** The manifest asks Directus for 8 sizes (72, 96, 128,
   144, 152, 192, 384, 512). Current browsers need only 192 and 512. Proposal:
   keep those two and drop the rest. The app-icon route
   (`/api/app-icon/{slug}/{size}.png`) resizes a community's icon itself with
   sharp, so it doesn't need presets; only its fallback to the default icon asks
   Directus for a size, and that would use `icon-512` (sharp scales it down).
2. **Email footer format.** Footer images are PNG today, which is heavy for a
   photo. Proposal: keep PNG, since some footers are logos with transparency.
   JPEG would be roughly 5× smaller but turns clear parts white.
3. **Landing sections at 1400.** These move up to `w1600`: slightly larger
   files, one fewer preset.
4. **`thumb-sm` at 96 for chips shown at 40 px.** A few KB more per avatar, one
   stored size instead of seven.

## Rollout (each step only on your yes)

1. **Add the presets on the live Directus** (Settings → Files & Storage → Storage
   Asset Presets). Leave **Asset transformations on "All"**, so nothing that
   works today stops working. This is a settings change on the live instance.
2. **Code: every image URL uses `?key=`.** Expand `ASSET_IMAGE` in
   `core/shared/asset-url.ts` into the preset list and route the 32 files through
   it (`getUrl` options, `usePages().imageUrl` widths, `slideImageWidth` steps, the
   email templates, the manifest). Add an audit to `pnpm audit:all` that fails on
   any `width=`/`height=` asset URL outside `asset-url.ts`. The asset proxy
   (`core/server/utils/asset-stream.ts`) already forwards `key`.
3. **Watch for a week**, then set **Asset transformations to "Presets only"**.
   Rollback is setting it back to "All": no data changes.
4. **Optional clean-up:** remove stored copies of sizes no preset makes (Directus
   keeps them as extra objects in the bucket). Only after step 3, and only once
   the Spaces migration is done.

## Not covered

- Uploads (browser resizing to 4 MB, transparent PNG/WebP kept): unchanged.
- Server-side `sharp` optimization on the Files upload route: unchanged.
- Downloads (`?download`) and original files (no transform): unchanged.
