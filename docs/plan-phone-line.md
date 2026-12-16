# Plan — Phone line: a community number with a directory, as a paid add-on

> Drafted 2026-12-15 on `main` at `13a6cf4e`. Status: **not started**.
> Ported from Earnest (`~/Sites/earnest/earnest`, start with its `docs/phone-lines.md`), cut down to what an HOA needs.
> Run by its own conductor, from `main`, one package per commit, one nested session per package.
> Models: Sonnet builds; Opus conducts, writes the spec and reviews; Haiku for doc and mechanical work. **No Fable.**

## 0. What it is

A community turns on the **Phone line** add-on, picks a local number, and gets a phone directory behind it. A caller hears the community's greeting and a menu ("For the board president, press 1. For the property manager, press 2…"). The call is forwarded to that person's own phone. Nobody's personal number is ever shown to the caller or to other members. If nobody answers, the caller leaves a voicemail that reaches the right person in the app and by email.

This suits HOAs because the number stays with the community when the board changes: a menu entry can point at a board seat, and it follows whoever holds the seat.

## 1. What comes from Earnest, and what does not

Earnest's phone feature is much larger than this. HOA Connect takes the provisioning core and the simple voice path only.

| Taken (ported and adapted) | Earnest source |
|---|---|
| One Twilio sub-account per org, created on first use, suspended when the add-on is turned off | `server/utils/twilioMaster.ts` |
| Number search, buy (row first, then Twilio, roll back on failure), release | `twilioMaster.ts`, `server/api/org/[id]/phone/numbers.get.ts`, `lines/index.post.ts`, `lines/[lineId].delete.ts` |
| Webhook signature check using the token of the request's own account | `server/utils/twilio-webhook.ts` |
| Monthly spend limit with Twilio usage triggers at 80% and 100%; blocked means voicemail only | `server/utils/phone-account.ts`, `server/api/twilio/usage-trigger.post.ts` |
| Voice menu, forward, fall back to voicemail, transcription, call log | `server/api/twilio/voice.post.ts`, `handle-key`, `dial-complete`, `voicemail-complete`, `transcription`, `status-callback` |
| Recording playback through an ownership-checked proxy | `server/utils/phone-recordings.ts` |
| Spoken prompts: Twilio's built-in voice as the standard, and an ElevenLabs voice as a paid extra, rendered to MP3 once when the text is saved and played to the caller | `server/utils/phone-voice.ts`, `server/api/org/[id]/phone/voice-preview.post.ts` |
| Number helpers (`toE164`, `isDialableNumber`) | `shared/phone.ts` |
| Tests as a model | `tests/server/phone-lines`, `twilio-webhook`, `phone-voice-webhook`, `phone-guardrails` |

Not taken: the browser softphone, extensions and ring groups, conference rooms, hold music, MMS, number porting, CRM touchpoints, meeting dial-in, and all texting (see §9).

Three things are done differently from Earnest, on purpose:

1. **Sub-account credentials live in `phone_accounts`**, a collection with no Directus policy, not on the organization row. Earnest keeps the token on `organizations` and hides it with a field policy.
2. **Signature validation is `enforce` from the first day.** Earnest defaults to `log`. No org is live here, so there is nothing to protect by starting soft.
3. **One line per org.** Earnest allows five.

## 2. Where HOA Connect is today

- No Twilio code, no Twilio env vars. `docs/plan-payhoa-parity.md` Phase 7 plans SMS as its own add-on; this plan builds the sub-account that phase will reuse.
- Add-ons: registry in `core/shared/billing/addons.ts`, gate `requireAddon` in `core/server/utils/addons.ts`, toggle in `core/server/utils/addon-toggle.ts`, prices in `core/server/utils/addon-prices.ts`, reconcile in `core/server/api/stripe/webhook.post.ts`. The route template is `core/server/api/org/connections/addon.post.ts`. A new entry in `ADDONS` is listed in `SubscriptionSettingsCard.vue` by itself, but its switch does not work there: the card posts every add-on to `/api/org/storage/addon`, which refuses anything but storage. PH.4 routes the switch by add-on (spec §2).
- Add-ons are flat monthly items on the platform subscription. There is no usage billing for add-ons, and this plan adds none.
- People: `hoa_members.phone` (one number each), `hoa_board_members` (terms with `title`), managers are members with `is_manager`. Phone is admin-only in Directus permissions.
- Public webhooks are verified by signature and have no session: see `core/server/api/stripe/webhook.post.ts` and `core/server/utils/sendgrid-webhook.ts`.
- Notifications fan out through `core/server/utils/notify.ts`. Email is MJML in `core/server/emails/`.

## 3. Product rules

1. The add-on key is `phone_line`. Every route that can spend money checks the caller's role first, then `requireAddon`. A plain member never sees a 402.
2. One number per community. US local numbers only in v1.
3. The menu holds up to nine entries, keys 1–9. An entry has a spoken label and one target:
   - **Board seat** (president, vice president, secretary, treasurer): rings whoever holds the seat today.
   - **Person**: a member or manager, rung on their `hoa_members.phone`.
   - **Other number**: typed in, for a vendor or management office.
   - **Voicemail only**: takes a message for the board.
4. A target with no usable phone number goes straight to voicemail. The admin screen says so beside the entry.
5. The forwarded call shows the caller's own number to the person answering. The person's number is never spoken, shown or logged where a member can read it.
6. No answer in 25 seconds goes to voicemail. Voicemail is transcribed. The target person gets a bell notification and an email with the transcript and a link to listen in the app. A voicemail-only entry notifies all admins.
7. Optional quiet hours: one daily window in the community's time zone. Calls in quiet hours hear the after-hours message and go to voicemail.
8. Spend limit: $15 of Twilio usage a month per community (constant `PHONE_MONTHLY_LIMIT_USD`, overridable per org in `phone_accounts`). At 80% the admins are told. At 100% calls go to voicemail only until the 1st.
9. Turning the add-on off suspends the sub-account at once. The number is kept for 30 days, then released by a daily cron. Turning it back on within 30 days restores it.
10. Demo orgs cannot buy a number (the toggle already refuses demo orgs). 1033 Lenox is never emailed, so no walk or seed puts it on a line.
11. Calls are not recorded. Only voicemails are.
12. **Standard voice** comes with the phone line: every prompt is spoken in Twilio's built-in voice, at no extra charge.
13. **Custom voice** is a second add-on, key `phone_voice`, and can only be turned on while `phone_line` is on. With it the admin picks one voice for the line from a short list of ElevenLabs voices. The greeting, each menu label and the after-hours message are rendered to audio when saved, never during a call.
14. Anyone with the phone line can hear a preview of the custom voices, with a fixed sample sentence, before paying. Rendering the community's own text needs the add-on.
15. A prompt with no audio (a failed render, no ElevenLabs key, or the custom voice turned off) is spoken in the standard voice, so a call never fails on a voice. Turning `phone_voice` off switches the line to the standard voice at once and keeps the rendered audio and the voice choice, so turning it back on costs no new render. Turning `phone_line` off turns `phone_voice` off with it.

## 4. Data

One script, `scripts/create-phone-line.ts`, dry run by default, `--apply` on Peter's word. No collection gets a Directus policy: all reads and writes go through server routes with the app token.

| Collection | Fields |
|---|---|
| `phone_accounts` (one per org) | `organization` (unique), `twilio_subaccount_sid`, `twilio_subaccount_token`, `twilio_subaccount_status` (`active`/`suspended`), `monthly_limit_usd`, `usage_month`, `usage_usd`, `usage_checked_at`, `alert_sent_month`, `blocked_month`, `alert_trigger_sid`, `limit_trigger_sid`, `suspended_at` |
| `phone_lines` (one per org in v1) | `organization`, `phone_number` (E.164), `twilio_number_sid`, `state` (`active`/`suspended`/`released`), `greeting_text`, `after_hours_text`, `quiet_hours_enabled`, `quiet_start`, `quiet_end`, `timezone`, `show_on_site`, `voice`, `audio` (json: prompt key to file id and the text it was rendered from) |
| `phone_directory_entries` | `organization`, `line`, `menu_key` (1–9), `label`, `target_kind` (`board_seat`/`member`/`number`/`voicemail`), `board_title`, `member` (M2O `hoa_members`), `number`, `sort`, `active`, `label_audio` (file) |
| `phone_calls` | `organization`, `line`, `call_sid` (unique), `from_number`, `outcome` (`answered`/`missed`/`voicemail`/`blocked`), `entry` (M2O, set null), `routed_member` (M2O, set null), `duration`, `recording_sid`, `transcription`, `heard_at`, `date_created` |

The token field must not use the `conceal` interface (Earnest found it masks reads and breaks signing).

After the apply: `pnpm generate:types`, `pnpm snapshot:layout`, and all four collections join `core/shared/export/collections.ts`.

## 5. Routes and files

New code lives in the `core` layer.

- `core/shared/phone/`: `numbers.ts` (E.164, dialable check), `menu.ts` (entries to a resolved menu), `twiml.ts` (pure TwiML builders), `hours.ts`, `limits.ts`.
- `core/server/utils/`: `twilio-master.ts`, `twilio-webhook.ts`, `phone-account.ts`, `phone-line.ts`, `phone-voice.ts`.
- `core/server/api/org/phone/`: `index.get.ts` (state for the settings page), `addon.post.ts`, `numbers.get.ts`, `line.post.ts` (buy), `line.patch.ts`, `line.delete.ts`, `entries/` (CRUD), `calls/index.get.ts`, `calls/[id]/heard.post.ts`, `calls/[id]/recording.get.ts`, `voice-preview.post.ts`.
- `core/server/api/phone/audio/[fileId].get.ts`: a signed URL Twilio can fetch a rendered prompt from.
- `core/server/api/twilio/`: `voice.post.ts`, `handle-key.post.ts`, `dial-complete.post.ts`, `voicemail-complete.post.ts`, `transcription.post.ts`, `usage-trigger.post.ts`.
- `core/server/api/cron/phone-release.ts` with a `vercel.json` entry, behind `CRON_SECRET`.
- `core/server/emails/voicemail.mjml`.
- `app/pages/[slug]/admin/phone/index.vue` and `app/components/PhoneLine/`.
- Env (names only): `TWILIO_ACCOUNT_SID`, `TWILIO_AUTH_TOKEN`, `ELEVENLABS_API_KEY`, `PHONE_MONTHLY_LIMIT_USD`, `STRIPE_PRICE_ADDON_PHONE_LINE_{TEST,LIVE}` and `STRIPE_PRICE_ADDON_PHONE_VOICE_{TEST,LIVE}`, each with its `…_YEARLY_{TEST,LIVE}` pair. Added to `.env.example` and `core/nuxt.config.ts` runtime config.
- Dependency: `twilio` (server SDK, same major as Earnest's `^5.13`).

The buy webhook URL carries the line id (`/api/twilio/voice?line=<id>`), as in Earnest, so the row is created before the Twilio call.

## 6. Packages

Each is one commit to local `main` with its own route-specific checks. The full suite and typecheck run once, in PH.10.

| | Package | Model | Budget | Done when |
|---|---|---|---|---|
| PH.0 | **Spec.** Read Earnest's `docs/phone-lines.md` and the files in §1. Write `docs/spec-phone-line.md`: exact TwiML for each webhook step, every spoken line and screen label, error cases, the test list per package. | Opus | 120k | The spec answers every "what does the caller hear" and "what does the admin see" question without pointing at Earnest. |
| PH.1 | **Schema script.** `scripts/create-phone-line.ts` and a `pnpm create:phone-line` entry. Show the dry run. **Stops for Peter to apply.** Then types, layout snapshot, export registry. | Sonnet, then Haiku for the regeneration | 60k | Dry run is clean; after the apply, `generate:types` and `snapshot:layout` are committed and the export test passes. |
| PH.2 | **Shared core.** `core/shared/phone/` with tests in `tests/shared/phone/`. | Sonnet | 100k | Menu resolution (seat follows the current term, missing number falls to voicemail), TwiML builders, quiet hours and limits are all tested. |
| PH.3 | **Twilio plumbing.** `twilio-master.ts`, `twilio-webhook.ts`, `phone-account.ts`, env and runtime config, the `twilio` dependency. | Sonnet | 150k | Tests cover sub-account create and reuse, signature accept and reject (including a wrong-account token), usage trigger set-up, and the blocked state. |
| PH.4 | **Add-ons.** `phone_line` and `phone_voice` in `ADDONS`, prices, `addon.post.ts` for both, suspend on off and resume on on, `phone_voice` refused without `phone_line` and dropped with it, the same side effects in the Stripe webhook reconcile. | Sonnet | 120k | Toggle tests pass for on, off, demo org, free org and missing price, for both keys; voice without line is refused; line off removes both subscription items; both show in the subscription card. |
| PH.5 | **Org API.** Search, buy, edit, release, directory entries, call list, heard, recording proxy. | Sonnet | 150k | Route tests cover role-then-add-on order, buy rollback on Twilio failure, one-line limit, and that no response to a non-admin holds a phone number. |
| PH.6 | **Voice webhooks.** The six `api/twilio` routes and `phone_calls` logging, once per CallSid. | Sonnet | 150k | Route tests walk: menu, key to a seat, no answer to voicemail, quiet hours, blocked month, unknown line, bad signature (403, empty TwiML). |
| PH.6v | **Voices.** `phone-voice.ts` (render on save, re-render only when the text or voice changes), the preview route (fixed sample, open to any phone line), the signed audio route, and the webhooks play audio only while `phone_voice` is on and speak the text otherwise. Rendering is gated by `requireAddon(phone_voice)`. | Sonnet | 110k | Tests cover render on save, no re-render for unchanged text, a 402 on render without the add-on, the standard voice on a failed render, a missing key or the add-on off, and a rejected unsigned audio request. |
| PH.7 | **Voicemail delivery.** `notify()` event, `voicemail.mjml`, notification preference entry. | Sonnet | 80k | The target gets a bell row and an email with the transcript; a voicemail-only entry reaches all admins; the demo community sends nothing. |
| PH.8 | **Admin page.** Get-a-number sheet, greeting and quiet hours, the standard or custom voice choice (with previews, and the custom voice offered as an upgrade when it is off), directory editor, call list with voicemail playback, usage meter. Follows `docs/ux-standards.md`. | Sonnet | 180k | Component tests pass, `pnpm audit:all` passes, the page is walked in the browser against stubbed routes at phone and desktop widths. |
| PH.9 | **Finish.** The number on the board page and public site when `show_on_site` is on, the release cron, release notes entry, `docs/phone-line.md` runbook (Twilio set-up, env, the live walk). | Sonnet; Haiku for the runbook | 80k | Cron test passes; runbook lists every step Peter does by hand. |
| PH.10 | **Review.** Read every diff as a whole, security pass over the public webhooks and the token's storage, full `pnpm test`, then `pnpm typecheck` alone with `NODE_OPTIONS=--max-old-space-size=8192`, `pnpm lint`, `pnpm build`. Fix or send back. **Stops for Peter: the live walk.** | Opus | 150k | All gates pass and the live-walk checklist is ready. |

### Order

```
PH.0 → PH.1 (stop: apply) ┐
       PH.2 ──────────────┼→ PH.3 → PH.5 → PH.8 ┐
       PH.4 ──────────────┘      └→ PH.6 → PH.6v → PH.7 ┼→ PH.9 → PH.10 (stop: live walk)
```

PH.2 and PH.4 start as soon as PH.0 lands, so the wait for the schema apply costs nothing. PH.5 and PH.6 run side by side after PH.3: they touch different folders. No two running packages share a file.

### Progress

- [x] PH.0 Spec: [spec-phone-line.md](spec-phone-line.md) (2026-12-16). It wins where it differs from this plan; its §2 lists the differences.
- [x] PH.1 Schema, applied to Directus and read back (2026-12-16).
- [x] PH.2 Shared logic.
- [x] PH.3 Twilio account, webhook signature and lifecycle.
- [x] PH.4 Add-ons and billing.
- [x] PH.5 Admin routes.
- [x] PH.6 Call routes.
- [x] PH.6v Custom voices.
- [x] PH.7 Voicemail delivery and spend notices.
- [x] PH.8 Screens, walked in the browser at 375 px and desktop with stand-in phone data (2026-12-16).
- [x] PH.9 Sweep, website number, release notes, runbook.
- [ ] PH.10 Review and full checks done (2026-12-16); Peter's live walk is left ([phone-line.md](phone-line.md) §4).

### What differs from this plan

- Packages after PH.0 ran as subagents of the conductor's session, each in its own worktree: over Remote Control the app refuses chained session starts.
- A purchase Twilio doesn't confirm stays `pending` and is settled by the sweep (spec §10.4).
- Twilio's 21452 means no numbers in the area code, not that a number was taken (spec §18).

## 7. How it is run

The rules are `docs/plan-payments-easy.md` §7, with these points for this plan:

1. **The conductor writes no feature code and reads no Earnest code.** It reads this plan and the spec once, then only worker reports, `git diff --stat`, the test output, and the parts of a diff it needs to judge. Workers read Earnest.
2. **One package, one fresh nested session**, started with `context: "fresh"`, its own worktree cut from local `main`, and the model in the table. Never fork the conductor into a worker.
3. **The brief is short and points at files**: the package id, the spec section, the files in scope from §5, the Earnest files to read from §1, the checks, the done-when line, and the standing constraints from `plan-payments-easy.md` §7. It does not restate the spec.
4. **Workers report in ten lines or fewer**: what was built, checks run and their result, anything that differs from the spec.
5. **The conductor merges** a package once its diff and checks are read, then starts the next without asking. If a package runs past twice its budget, stop it and split it.
6. **Stops** are only: the PH.1 schema apply, the PH.10 live walk, and a design question the spec has no answer for. A package Sonnet fails goes to Opus. If Opus fails it too, stop and tell Peter; do not move to Fable.
7. **Start next-package sessions while Peter is at the machine.** Over Remote Control a chained start is refused, so at each stop the conductor names every session it will need next.
8. Per package: its own tests, lint on touched files, `pnpm audit:all`. Commit to local `main`, never push.

No package talks to Twilio or Stripe for real. Tests stub the Twilio client. Tests stub ElevenLabs too. The live walk is Peter's, on a test org, and it costs real money (about $1.15 for the number), so it needs: Twilio credentials and an ElevenLabs key in the env, test-mode Stripe prices for both add-ons, and a deployed URL Twilio can reach.

## 8. Calls, settled unless Peter changes them

| Call | Settled as | Why |
|---|---|---|
| Price | $19 a month, $190 a year | Twilio cost for a typical community is under $5 a month (number $1.15, about 2.3¢ a forwarded minute). Earnest charges $49 for a much larger feature. |
| Spend limit | $15 a month, voicemail only when reached | Covers about 650 forwarded minutes and caps the platform's loss on any one org. |
| Texting | Out of v1 | A2P 10DLC registration is the largest and slowest part of Earnest's feature, and `plan-payhoa-parity.md` Phase 7 already owns SMS. It will reuse this plan's sub-account. |
| Lines per org | One | Simpler to sell and to explain. `phone_lines` is a collection, so more can come later. |
| Who can be in the directory | Anyone an admin adds; no member-side consent switch | The person's number is never revealed, and an admin can already see it. |
| Voices | Standard voice included; custom ElevenLabs voice is its own add-on at $6 a month, $60 a year; one voice per line | Rendering on save costs a few cents per community, not per call, so the extra is nearly all margin, and a call never waits on ElevenLabs. |
| Number kept after turning off | 30 days | A lapsed card should not lose a community its published number. |

## 9. Left out, on purpose

Texting and A2P registration, toll-free numbers, porting an existing number, more than one line, extensions and dial-by-name, a browser softphone, call recording, uploaded or self-recorded greetings, an ElevenLabs conversational agent that answers and talks with the caller, outbound calling, usage billed to the community, and a member's own "do not ring me" switch.

---

**Next session starts with:** "Run docs/plan-phone-line.md as conductor: read §3, §6 and §7 first, then start PH.0 in a nested Opus session and carry on through the packages, stopping only where §7 says."
