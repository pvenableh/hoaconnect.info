# Runbook: the 1033 Lenox cutover

Package M4a of `plan-1033-final-migration.md`. **P** = Peter does it. **C** = the conductor session does
it, or checks what Peter did, before the next step. Commands run from the repo root. Facts below were
read on 2026-12-08 with GETs and `dig` only.

## 0. What differs from the spec outline

| Outline said | Found | So |
|---|---|---|
| Move the SendGrid webhook at cutover | It **already** posts to `https://app.hoaconnect.info/api/email/activity` (signed) | Do not touch SendGrid. Turn off HOA Connect's *forward* to legacy instead (step 7) |
| Add the domain to Vercel days before | The domain is on the legacy Vercel project; adding it to HOA Connect **moves it** | Adding it **is** the cutover (step 6) |
| Connect and verify in Settings | Already done: org has `custom_domain = 1033lenox.com`, `domain_verified = true`, TXT present | Nothing to do |
| Change A and CNAME | Both already point at Vercel | No DNS change is needed to switch |

## 1. Facts

### DNS (`1033lenox.com`, nameservers at name.com: `ns1jlp`, `ns2nsw`, `ns3fhx`, `ns4fpy`; TTL 300)

| Name | Type | Value | At cutover |
|---|---|---|---|
| `@` | A | `76.76.21.21` (Vercel) | keep |
| `www` | CNAME | `cname.vercel-dns.com` | keep |
| `admin` | A | `167.99.54.2` (legacy Directus, Caddy) | keep until M5a |
| `@` | MX | `10 mx.zoho.com`, `20 mx2.zoho.com`, `50 mx3.zoho.com` | **never change** |
| `@` | TXT (SPF) | `v=spf1 include:zohomail.com include:spf.protection.outlook.com ip4:167.99.54.2 -all` | keep |
| `@` | TXT | `zoho-verification=zb68943161.zmverify.zoho.com` | keep |
| `@` | TXT | `google-site-verification=mCVGiElc-yBzf6b_xll3HA_XuJLVB1s9EqmAjFPg328` | keep |
| `_hoaconnect` | TXT | `hoaconnect-verify=b86c58546e9e46a6a2af6f089d54ff78` | keep |
| `s1._domainkey` | CNAME (DKIM) | `s1.domainkey.u8985616.wl117.sendgrid.net` | keep |
| `s2._domainkey` | CNAME (DKIM) | `s2.domainkey.u8985616.wl117.sendgrid.net` | keep |
| `em6063` | CNAME | `u8985616.wl117.sendgrid.net` | keep |
| `url3097`, `8985616` | CNAME | `sendgrid.net` | keep: **links in old emails go through these** |
| `url6025.www` | CNAME | `sendgrid.net` | keep, same reason |
| `_dmarc` | TXT | none | out of scope |

No AAAA or CAA of its own on the apex. `dig` cannot list a zone, so before any DNS edit **P** takes a
screenshot of the whole record list at name.com. Today `https://1033lenox.com` answers 308 to
`https://www.1033lenox.com/`.

### SendGrid

- **Legacy and HOA Connect use the same account** (user id 8985616): the HOA Connect key reports that id,
  and `1033lenox.com`'s DKIM, return path and link branding are authenticated in it. The two keys written
  into legacy's `passwordreset.post.js` and `announcementFiles.post.js` are dead (401).
- Event webhooks: `HOA Connect` → `https://app.hoaconnect.info/api/email/activity` (this is the URL it
  must stay; never a `1033lenox.com` URL) and `Earnest` (unrelated, leave it).
- Legacy still gets its events because `core/server/api/email/activity.post.ts` **forwards** them
  (`EMAIL_ACTIVITY_FORWARD_URL`, `EMAIL_ACTIVITY_FORWARD_CATEGORY`, set in Vercel, not in local `.env`)
  to legacy's `/api/email/activity`, which keeps category `1033 Lenox` only.
- HOA Connect **does not store** events for mail it did not send: it needs the `HOA Connect` category or an
  `organization_id` argument. After the forward is off, later opens of legacy emails are recorded nowhere.
- Sender domain: the org has no white-label sender (`email_domain_verified = false`, `from_email` empty),
  so HOA Connect mails 1033 from the platform address. Leave it so at cutover. Setting up
  `1033lenox.com` as the sender is a later choice; it is already authenticated in SendGrid, so check there
  before the app creates a second authentication.

### Legacy Directus write access today

| Policy | Writes it allows (main ones) |
|---|---|
| Public | `requests`, `votes`, `email_activity`, `directus_files`, `directus_folders`, **`directus_extensions`** |
| Member Policy | files, people, pets, vehicles, requests, channels, comments, projects |
| Board Member Policy | the above plus units, vendors, user create |
| Website API (0 users) | files, folders, users, shares, `activity` |
| Administrator | everything. Admin policies ignore permission rows |

Users: 2 active Administrators with static tokens (the migrate scripts use one, so keep both), 1 active
Member, 2 invited Members, 5 unverified Board Members, 1 unverified Administrator.

The public write on `directus_extensions` is worth removing now, without waiting for cutover.

## 2. Days before

**1. P — Merge and deploy.** Merge `claude/1033-redirects-564f90` (after M3r) into `main`, push, let
Vercel deploy HOA Connect.
- Check: the deployment is Ready; `https://app.hoaconnect.info` loads and you can sign in.
- Back out: Vercel → Deployments → previous one → Instant Rollback.

**2. P — Note the current settings.**
- Vercel → legacy project → Settings → Domains: which hosts, which redirects to which.
- Vercel → legacy project: its `*.vercel.app` address (your back-out check).
- Vercel → HOA Connect → Settings → Environment Variables: copy the values of `EMAIL_ACTIVITY_FORWARD_URL`
  and `EMAIL_ACTIVITY_FORWARD_CATEGORY` somewhere safe. Leave `…_URL_2` / `…_CATEGORY_2` alone.
- name.com: screenshot of all records.

**3. P — Publish the pages you want** (members see a draft page's old link go to the community home).

**4. C — Write the redirect map.** Safe before the switch: it acts only on requests for that host.

```bash
pnpm exec dotenv -- tsx scripts/migrate-1033/redirects.ts --dry
```

```bash
pnpm exec dotenv -- tsx scripts/migrate-1033/redirects.ts
```

- It copies missing email images into the org's public folder and writes `domain_config.redirects`.
- Check: `--dry` again reports `to copy 0`; the "not public" ids are record files and stay refused.
- Back out: remove the `redirects` key from the org's `domain_config` in Directus. Keep the other keys.

## 3. Cutover, in order

Pick a quiet hour, with no send in progress in either system.

**5. P — Freeze legacy** (`https://admin.1033lenox.com/admin`). Do not suspend or retoken the two active
Administrators: the scripts need one.
1. Settings → Flows: set to Inactive every Active flow: `Send Announcement`, `Send Announcement Email`,
   `Send Task Assignment`, `email test`, all `Auto-Categorize Transactions`, all `Budget Variance Alert`.
2. Settings → Access Policies → `Public`, `Member Policy`, `Board Member Policy`, `Website API`: set every
   Create, Update, Delete and Share permission to "No access". Leave Read.
3. User Directory: set the 1 active and 2 invited Members to Suspended.
4. Tell the board not to use the old admin. Admin accounts and the legacy site's server token can still
   write; the freeze is a rule for them, not a lock.
- Check (**C**): GET `/policies?fields=name,permissions.action` shows read only on the four.
- Back out: restore permissions from the archive's `schema/permissions.json`, reactivate the flows and users.

**6. C — Delta, then the archive.** In this order; each `--dry` first, the real run only where it reports a
create, fill or link.

```bash
pnpm exec dotenv -- tsx scripts/migrate-1033/phase6-fixes.ts --dry
```

```bash
pnpm exec dotenv -- tsx scripts/migrate-1033/phase7-open-items.ts --dry
```

```bash
pnpm exec dotenv -- tsx scripts/migrate-1033/phase11-activity-links.ts --dry
```

```bash
pnpm exec dotenv -- tsx scripts/migrate-1033/redirects.ts --dry
```

```bash
pnpm exec dotenv -- tsx scripts/migrate-1033/final-archive.ts --verify
```

- If `--verify` reports a legacy count that moved, refresh and verify again (a new date means a new
  `~/Sites/1033/archive-<date>/` and a full download of about 949 MB):

```bash
pnpm exec dotenv -- tsx scripts/migrate-1033/final-archive.ts
```

- Check: a second `--dry` of each reports `created 0 filled 0`; `Verify passed`.
- A `503 Under pressure` from the target is load: wait a minute and run the same command again.
- Back out: nothing to undo; each real run is logged in `logs/`.
- The counts catch added and removed rows, not edits. The freeze is what stops edits.

**7. P — Move the domain (the switch).** Vercel → **HOA Connect** project → Settings → Domains → add
`1033lenox.com`, and let Vercel move it from the legacy project; then add `www.1033lenox.com` the same
way. Make the apex primary and set `www` to **redirect (308) to `1033lenox.com`**. Leave DNS as it is
unless Vercel shows "Invalid Configuration"; then use exactly the values it shows, on `@` and `www` only.
- Check (**C**), after about a minute:

```bash
curl -sI https://www.1033lenox.com/corporation
```

```bash
curl -sI https://1033lenox.com/corporation
```

  The first is 308 to the apex, the second 302 to `/1033-lenox/governing`. `https://1033lenox.com/` shows
  the community landing with a valid certificate, and sign-in works there.
- Back out: legacy project → Settings → Domains → add both again (move them back), with the redirect you
  noted in step 2 (apex → `www`).

**8. P — Stop the forward to legacy.** Vercel → HOA Connect → Environment Variables → remove
`EMAIL_ACTIVITY_FORWARD_URL` and `EMAIL_ACTIVITY_FORWARD_CATEGORY` for Production → redeploy. Do **not**
change anything in SendGrid. (If the URL was a `1033lenox.com` one, it stops reaching legacy at step 7
already and hits HOA Connect, which refuses it unsigned: harmless log noise until this step.)
- Check (**C**): from HOA Connect, send one email to yourself only and open it; its detail page shows
  delivered and opened. The newest legacy `email_activity` row stops advancing.
- Back out: put both variables back (if the URL was on `1033lenox.com`, use the legacy `*.vercel.app` host)
  and redeploy.

**9. C — The tail.** Copy the events legacy received between step 6 and step 8:

```bash
pnpm exec dotenv -- tsx scripts/migrate-1033/phase7-open-items.ts --dry
```

then without `--dry` if it reports a create, then phase 11 the same way, then `final-archive.ts` and
`final-archive.ts --verify`.

**10. C — Walk the old links.** A few of the `--dry` map's `/announcements/email/…` paths, both
presentations (signed in), and a real old email from the inbox: its links (via `url3097` / `url6025`) land
on the new site and its images load (still served by `admin.1033lenox.com` until M5a).
- Back out: fix the map and re-run step 4; the resolver caches for 60 seconds.

**No invitations at cutover** (plan §6 row 9). Peter sends them from Members when Peter chooses.

## 4. Backing out the whole cutover

Move both domains back to the legacy Vercel project (step 7), restore the two forward variables (step 8),
restore legacy permissions, flows and users (step 5). No DNS or SendGrid change is involved unless step 7
needed new records; then restore them from the screenshot. Nothing in HOA Connect or legacy is destroyed.

## 5. At shutdown (M5a, 30 days later), not now

1. **C** Last phase 7 and 11, archive refreshed and verified.
2. **P** Add `admin.1033lenox.com` to the HOA Connect Vercel project and point its A record there. The
   redirect map then answers `/assets/<id>`. Check one old email's image.
3. **P** Turn off the legacy Vercel project and Directus. Drop `ip4:167.99.54.2` from SPF (confirm nothing
   else mails from that server first). Keep the SendGrid CNAMEs for as long as old links should work.

## 6. Rehearsal, 2026-12-08 (`--dry`, nothing written to either Directus)

| Script | Result |
|---|---|
| `phase6-fixes.ts --dry` | exit 0. All created 0, filled 0 (meeting times 17, emails 108, recipients 116 skipped) |
| `phase7-open-items.ts --dry` | exit 0. `activity created 1 … skipped 10344` (one event of 2026-12-07); all else 0 |
| `phase11-activity-links.ts --dry` | first try 503 "Under pressure"; retry exit 0. `would link: 0` (events 10293, linked before 8806) |
| `redirects.ts --dry` (from the redirects worktree, before merge) | exit 0. `146 paths`; `asset ids found 78: listed 76, to copy 57, missing at legacy 2, not public 13`; 11 pages unpublished |
| `final-archive.ts --verify` | exit 0. `86 collections re-counted, 501/501 files re-hashed OK … Verify passed` |

- `final-archive.ts` without `--verify` has no dry mode; its last real run is M2a's. `--verify` is its
  rehearsal.
- `phase11-activity-links.ts` appends to `logs/1033-migration-phase11.md` even on `--dry` (local, ignored
  by git).
- "Not public" was 9 in M3d's run and 13 here, with "to copy" down from 61 to 57: four more listed images
  are on the target now but not readable anonymously. **C** looks at the 13 ids before step 4.
