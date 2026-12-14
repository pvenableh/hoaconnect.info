# Spec — setup progress and Go live

Plan: `docs/plan-operate-first-ux.md` §3.1 (Session 2). Decision D3: a community is
**setting up** until an admin presses **Go live**, then **running**. The state belongs to the
community, not to a person.

## One stored fact

`hoa_organizations.launched_at` — timestamp, nullable. Null means setting up; a value means
running since then. Added by `pnpm add:launched-at` (`scripts/add-launched-at-field.ts`,
`--dry-run` first). Nothing else is stored: every step below is derived from data that already
exists, so a step can come undone (a schedule deleted) and the checklist says so.

No community is live, so nothing is migrated. `scripts/seed-demo.ts` stamps its two
communities so the demo opens on Today.

## The steps

Pure code: `core/shared/home/setup-progress.ts`, `setupProgress(org, counts)`. In order:

| Key | Step | Required | Done when | Opens |
|---|---|---|---|---|
| `units` | Units entered | yes | unit rows ≥ `declared_units` (≥ 1 when nothing was declared); shows "12 of 40" | `/admin/units` |
| `members` | Members added (was "Members invited", D-158) | yes | anyone besides the first admin: more than one member row, or any pending or accepted invitation | `/admin/members?tab=invite` |
| `board` | Board seated | no | at least one current, published board term (no end date, or ending today or later) | `/board` |
| `features` | Features chosen | no | the Features form has been saved once (`modules` is not null) | `/admin/settings/organization?tab=modules` |
| `payouts` | Payouts connected | yes, **only when payments is on** | Stripe Connect onboarding is `active` | `/admin/settings/organization?tab=payments` |
| `dues` | First dues schedule | yes, **only when payments is on** | at least one active or paused payment schedule | `/admin/payments` |
| `site` | Public site and branding | no | a logo is set and the site has a hero or a description | `/admin/settings/organization?tab=branding` |

"Payments is on" reads `modules.payments` the way `useModules().isEnabled` does: missing or null
means on, only `false` is off. With payments off (its toggle, or a finance level that leaves it out), `payouts` and `dues` are left out of the list,
not shown as optional.

**Why these are required.** The required steps are what residents meet on day one: their home,
their invitation, and (when the community collects online) a way to pay and something to pay.
The board, the feature choice and the public site matter, but a community can run without them
and fill them in later, so they never block Go live. Changing which steps are required is one
constant (`REQUIRED`).

## What `setupProgress` returns

- `steps`: each with `key`, `label`, `detail` (what is left, in words), `required`, `done`,
  `path` (org-relative) and, for units, `count` / `target`.
- `required` and `optional`: `{ done, of }` tallies.
- `canGoLive`: every required step is done and the community is not launched yet.
- `launched`, `launchedAt`, and `state`: `"setting_up"` or `"running"`.

A launched community keeps its state even if a step later comes undone: Go live is a decision,
not a reading. The list still shows the undone step.

`setupIssues` (the Setup health item on the running admin's home) stays as it is for its current
caller.

## Routes

- `GET /api/org/setup-progress?orgId=…` — admins of that community only (403 otherwise). One
  batched read: the org, its site settings, and the counts for units, members, invitations,
  current board terms and dues schedules, together with the caller's standing. Returns
  `setupProgress(…)`.
- `POST /api/org/go-live` with `{ orgId }` — admins of that community only. Reads the same data,
  refuses with 409 and the steps still missing when a required step is not done, answers the
  existing date when already launched (idempotent, no second write), and otherwise stamps
  `launched_at` with the server's time and returns the new progress. With the field not yet
  added it refuses with 503 and names the script.

## Not here

The checklist home, the deep links that return, and the dock that follows the state are
Session 3. Undoing Go live is not offered; a Directus admin can clear the field.
