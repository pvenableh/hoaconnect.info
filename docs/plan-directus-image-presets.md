# Directus image presets — draft for approval

Status: **approved 2026-12-30; step 1 done (25 presets on the live Directus); step 2 done (code, 2026-12-30); step 3 waits a week, from 2026-12-30.** Drafted 2026-12-30.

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

## Presets (25)

Every preset sets **withoutEnlargement: true**, so a small picture is never blown
up, except `icon-192` and `icon-512`: the manifest declares those exact sizes. "Inside" keeps the whole picture; "cover" crops to fill the box.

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
| `email-logo-jpg` | 600 × 240, inside | JPEG, quality 82 | the same, for a logo stored as a JPEG |
| `email-icon` | 144 × 144, inside | PNG, quality 80 | email icon 72×72 (now sharp at 2×) |
| `email-footer` | 1200 wide, inside | PNG, quality 80 | footer image `width=1200&format=png&fit=cover` |
| `email-footer-jpg` | 1200 wide, inside | JPEG, quality 82 | the same, for a footer stored as a JPEG |

Email header and footer images may be PNG or JPEG (decision 2). A preset has
one fixed format, so each has a PNG and a JPEG version. The code (step 2) uses
the JPEG version when the stored file is a JPEG, and the PNG version for
everything else (PNG, and any older WebP, SVG or GIF), so transparency is kept.
Branding uploads are already JPEG or PNG only.
| `email-callout` | 1160 × 480, cover | JPEG, quality 75, transform `modulate brightness 0.45` | callout banner (`core/shared/email/callout.ts`) |

### Sharing and app icons

| Key | Size | Format | Replaces today |
|---|---|---|---|
| `og` | 1200 × 630, cover | JPEG, quality 82 | SEO share image, community page share image (`imageUrl(…, 1200)`) |
| `og-logo` | inside 1200 × 630, on white (`flatten`) | JPEG | SEO fallback when only a logo exists. A preset has no background setting, so the logo is fitted inside the box and flattened onto white, not padded out to exactly 1200 × 630 |
| `icon-192` | 192 × 192 | PNG | manifest icons |
| `icon-512` | 512 × 512 | PNG | manifest icons, and the app-icon route's default-icon fallback |

## Decisions (Peter, 2026-12-30)

1. **Yes**, two app icon sizes.
2. **Header and footer images may be PNG or JPEG**, keeping transparent PNGs:
   PNG and JPEG versions of `email-logo` and `email-footer` (above).
3. **Yes**, landing sections at 1600.
4. **Yes**, one 96 px avatar for chips.

### As drafted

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

## Step 1 record (2026-12-30)

- Live Directus 11.13.4 at `admin.hoaconnect.info`. Before: transformations
  "All", 9 older presets (`small-contain`, `medium`, `medium-contain`, `large`,
  `large-contain`, `xlarge`, `small-png`, `medium-png`, `large-png`), none used by
  the app's code. **Kept**; the 25 new presets were added after them (34 in all).
  Transformations stay "All".
- Logos use quality 90 and JPEG versions quality 82; the rest as listed.
- Checked: the demo community's 2400 × 1612 JPEG (`0effbba2…`) fetched through
  every new preset returned 200 with the right format and size (`w2560` kept
  2400, no enlargement; the footer photo was 443 KB as PNG, 173 KB as JPEG). This
  stored one copy per preset of that one demo image. Transparency through the
  PNG presets was not checked against a transparent source.
- Rollback: `PATCH /settings` with `storage_asset_presets` set back to the 9
  older presets.

## Step 2 record (2026-12-30)

- `core/shared/asset-url.ts` holds the preset list (`ASSET_PRESETS`, the 25 on
  Directus) and the only helpers that build a transform: `assetImageUrl`,
  `withPreset`, `widthPreset(px)` (the smallest `w*` that covers a width) and
  `emailImagePreset(kind, type)` (a JPEG logo or footer → the `-jpg` preset,
  anything else → PNG). `getUrl`, `imageUrl` and `getDirectusAssetUrl` take a
  preset name, not a size object; `getOptimizedUrl` is gone.
- **Audit `pnpm audit:asset-sizes`** (in `audit:all`, a gate at 0): flags a size,
  crop, quality or image format spelled out in a URL, a size object handed to an
  asset helper, and `key=<name>` on an asset URL where Directus has no such
  preset. Another service's URL (the avatar generator) is skipped; anything else
  needs `allow-asset-size: <why>`.
- Where the code differs from the table above:
  - **App icons:** the app-icon route fetches its source through `w1280` and
    sizes it with sharp itself, as before; only the default-icon fallback and the
    manifest use `icon-192` / `icon-512`. The favicon and Apple touch icon use
    `icon-192`.
  - **Printed documents** (letterhead logo) use `email-logo`.
  - **Ideas:** form thumbnail `thumb-md`, card `card-wide`, idea page `w1280`.
    **Pages:** a width maps through `widthPreset`; the page's share image is `og`.
  - **Files:** the preview is `w960`, no longer cropped; the list view
    `thumb-sm`, the grid and picker `thumb-md`.
  - **Email footers** are usually saved as a bare file id, so they get the PNG
    preset unless the file's type is known. Logos are read with their type and
    get the JPEG preset when they are JPEGs.
  - **A logo of unknown size** in an email (an SVG, or a logo read by id only)
    gets `width="200"`, because the preset's bitmap can be up to 600 × 240 and
    Outlook ignores `max-width`. Known sizes keep the explicit width and height
    as before.
  - **Demo seeds** crop their photos with sharp (`core/shared/demo/photo-crop.ts`)
    instead of asking Directus for a crop.
- Checked: full test suite, typecheck and all 35 audits green; in the browser the
  avatars and decision images load through `?key=`, every preset returns the right
  size through the app's proxy, an unknown preset is refused, and the app icons load.

### Before step 3 (presets only)

- Saved emails, templates and announcements: one email has a sized image
  address, the 1033 Lenox announcement "Update: March 22, 2024" (`ce50bfa7…`,
  sent 2024, imported 2026-08). Its image is served by 1033 Lenox's old
  Directus (`admin.1033lenox.com`), not this one. 55 sent 1033 emails link 78
  files there (`medium-png`, `large`, `xlarge`, `email` presets, one `width=100`);
  76 were copied here with the same ids and are in the domain's redirect map (2
  were already gone on the old server). When `admin.1033lenox.com` points here
  (cutover runbook §5), the redirect sends the **original** file: it used to pass
  the old sizes on, which "Presets only" would refuse. Fixed 2026-12-30. None of the rest has one (checked 2026-12-30). Recheck before the
  switch.

## Not covered

- Uploads (browser resizing to 4 MB, transparent PNG/WebP kept): unchanged.
- Server-side `sharp` optimization on the Files upload route: unchanged.
- Downloads (`?download`) and original files (no transform): unchanged.
