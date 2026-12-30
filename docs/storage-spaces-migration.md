# Migrating Directus file storage to DigitalOcean Spaces

**Done 2026-12-30** on the live Directus (11.13.4): bucket `hoaconnect-files`
in `nyc3`, objects under **`uploads/`** (see step 3), droplet disk kept as the
fallback. Record at the end.

This moves Directus's file storage from the droplet's **local disk** to a
**DigitalOcean Spaces** bucket (S3-compatible). It is a **Directus configuration
change on the server** — no HOA Connect app code changes. The app keeps serving
files through Directus at `/assets/<uuid>`, so nothing in the Files manager, the
quota meter, or the optimizer is affected.

> ⚠️ **Operator task.** This must be run against the live Directus instance on the
> droplet (its `.env` / compose file + object migration with `rclone`). It cannot
> be done from the app repo. Do a snapshot/backup of the droplet first, and run
> the migration during a low-traffic window.

---

## Why "keep the location name `local`"

Every `directus_files` row has a `storage` column naming the storage location it
lives in (default `local`). If you **reuse the location name `local`** but point
that driver at Spaces, existing rows keep resolving with **no database change**.

If you instead create a **new** location name (e.g. `spaces`), you must also
`UPDATE directus_files SET storage = 'spaces'` for every existing row and set
`spaces` as the default upload location — more steps, more risk. The steps below
use the reuse-`local` approach.

---

## 1. Create the Spaces bucket

1. In DigitalOcean → **Spaces** → create a bucket (e.g. `hoaconnect-files`) in a
   region close to the droplet (e.g. `nyc3`). Keep it **private** (Restrict File
   Listing on).
2. **API → Spaces Keys** → generate an access key + secret. Store them in the
   password manager.

Endpoint for a region `nyc3` is `https://nyc3.digitaloceanspaces.com`
(the bucket is addressed as a path/subdomain by the S3 driver).

---

## 2. Point Directus's `local` location at Spaces

In the Directus server env (droplet `.env` or the compose `environment:` block),
set the `local` location to the S3 driver against Spaces:

```bash
STORAGE_LOCATIONS="local"          # keep the name "local" — existing rows resolve unchanged
STORAGE_LOCAL_DRIVER="s3"
STORAGE_LOCAL_KEY="<DO Spaces access key>"
STORAGE_LOCAL_SECRET="<DO Spaces secret>"
STORAGE_LOCAL_BUCKET="hoaconnect-files"
STORAGE_LOCAL_REGION="nyc3"
STORAGE_LOCAL_ENDPOINT="https://nyc3.digitaloceanspaces.com"
STORAGE_LOCAL_ACL="private"        # Directus serves bytes via its own /assets proxy
# Some Directus/aws-sdk versions want this for non-AWS S3:
STORAGE_LOCAL_FORCE_PATH_STYLE="true"
```

Do **not** restart Directus yet — migrate the objects first (step 3), or new
lookups will 404 until the bytes are in the bucket.

---

## 3. Migrate existing objects (keys must match `filename_disk`)

Directus stores each object under `<root>/<filename_disk>`. **The root is not
empty:** with no `STORAGE_LOCAL_ROOT` set, Directus still uses its default
`./uploads`, and the S3 driver keeps it, so the key is
`uploads/<uuid>.<ext>`. Copy into `uploads/` in the bucket, or every file 404s
(and Directus reports it as 403 "You don't have permission", hiding the real
error).

Find the current local uploads directory (commonly `/directus/uploads` in the
container, or the host path bind-mounted to it), then sync it to the bucket root
preserving keys.

### Using `rclone` (recommended)

```bash
# One-time: configure a Spaces remote
rclone config create dospaces s3 \
  provider=DigitalOcean \
  access_key_id=<DO Spaces access key> \
  secret_access_key=<DO Spaces secret> \
  endpoint=nyc3.digitaloceanspaces.com \
  acl=private

# Dry run — verify the file list + that keys land at the bucket ROOT (no prefix)
rclone copy /path/to/directus/uploads dospaces:hoaconnect-files/uploads --dry-run -P

# Real copy
rclone copy /path/to/directus/uploads dospaces:hoaconnect-files/uploads -P

# Again right before restarting Directus (step 4): it sends only what's new, so
# a file uploaded since the first copy isn't left behind on the disk.
rclone copy /path/to/directus/uploads dospaces:hoaconnect-files/uploads -P

# Verify counts match
rclone size /path/to/directus/uploads
rclone size dospaces:hoaconnect-files/uploads
```

`s3cmd sync /path/to/directus/uploads/ s3://hoaconnect-files/uploads/` works
too. The requirement either way: keys are `uploads/<filename_disk>`.

Ubuntu's packaged rclone takes `rclone config create NAME s3 provider DigitalOcean
access_key_id … secret_access_key … endpoint nyc3.digitaloceanspaces.com acl private`
(space-separated, not `key=value`).

---

## 4. Restart Directus and verify

Restart Directus so it picks up the new `local` driver, then verify:

- [ ] **Old file** — open an existing file in the Files manager (`/…/admin/files`).
      It should load from Spaces via `/assets/<id>`.
- [ ] **New upload** — upload a file; confirm the object appears in the Spaces
      bucket and the file opens.
- [ ] **Image presets** — a thumbnail (`/assets/<id>?key=thumb-md`) renders
      (Directus reads from Spaces, resizes, and stores the copy beside the
      original). Sizes are named presets only (docs/plan-directus-image-presets.md).
- [ ] **Private ACL** — hitting the raw Spaces object URL directly is **denied**
      (403); only Directus's `/assets` proxy returns bytes.
- [ ] **Download** — the download action (`/assets/<id>?download`) returns the file.

Once verified, the local uploads directory can be archived/removed after a grace
period (keep the droplet snapshot until you're confident).

---

## Rollback

Revert the `STORAGE_LOCAL_*` env back to the local driver
(`STORAGE_LOCAL_DRIVER="local"` + the original root path) and restart. Because we
never renamed the location or touched `directus_files.storage`, the rows resolve
against the local disk again with no DB change. The objects you copied to Spaces
are harmless to leave in place.

## Record (2026-12-30)

- Bucket `hoaconnect-files`, `nyc3`, private, no CDN; a limited-access key for
  this bucket only, in the droplet's `docker-compose.yml` (`/var/www/admin`, the
  service is `directus`, the container `admin`).
- First switch failed: the objects were copied to the bucket root, Directus
  looked under `uploads/`. Every file answered 403 for about 15 minutes (twice,
  the second time on purpose to read the error). Found by asking Directus's own
  storage code for one file inside the container: config showed
  `root: "./uploads"`, `stat` → 404.
- Fixed by copying again into `uploads/` (969 objects, 468 MB). No restart.
- Checked from outside: 10 files byte-identical to before (originals and
  `thumb-md`), fresh presets made from the bucket, downloads, the app's proxy,
  1033's old-email files (47 public, 29 sign-in), direct bucket URL refused.
- Left to do: turn off `LOG_LEVEL: "debug"`; one real upload through the admin;
  delete the stray root-level copies in the bucket; keep the droplet's
  `/var/www/admin/uploads` and the snapshot for a grace period, then remove.
