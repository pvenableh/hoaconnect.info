# Phone line: runbook

The phone line is a paid add-on: a Twilio number per community with a menu,
call forwarding and voicemail, and an optional natural voice (ElevenLabs).
Design: [spec-phone-line.md](spec-phone-line.md) (the spec wins over
[plan-phone-line.md](plan-phone-line.md)). This page is what to set, what runs
by itself, and the walk Peter does on a test community before any real one
turns it on.

Never put a value of any variable below in a chat, a commit, a log or this file.
Names only.

## 1. What has to be set

| Variable | What for |
|---|---|
| `TWILIO_ACCOUNT_SID`, `TWILIO_AUTH_TOKEN` | The main Twilio account. Each community gets a sub-account of it. |
| `ELEVENLABS_API_KEY` | Custom voices. **Must come from the account that owns the four voice ids in `core/server/utils/phone-voice.ts` (Earnest's account).** A key from another account makes every render fail with "voice not found" and calls fall back to the standard voice. |
| `CONNECTIONS_SECRET_KEY` | Seals each sub-account's token in `phone_accounts`. Without it nothing is bought. |
| `APP_URL` | The final public https address, with no redirect. Twilio signs the URL it was given, and the signature check builds it from this, never from `Host`. A redirect or a different host makes every webhook refuse. |
| `CRON_SECRET` | The sweep's gate (Vercel Cron sends it). |
| `PHONE_MONTHLY_LIMIT_USD` | Optional. The platform's default monthly limit per community; $15 when unset. A community's own figure wins. |
| `STRIPE_PRICE_ADDON_PHONE_LINE_{TEST,LIVE}`, `..._YEARLY_{TEST,LIVE}`, and the same four for `PHONE_VOICE` | Made by `pnpm stripe:addon-prices`. |

**Stripe stays in test mode for the whole walk.** Make the test prices, use test
cards, and do not make live prices until the walk is clean and Peter says so.

Schema: `pnpm create:phone-line` (four collections, no Directus permissions;
every read and write is a route with the app's token), then `pnpm generate:types`
and `pnpm snapshot:layout`.

## 2. Twilio console, once

1. On the **main** account, turn on **HTTP Basic auth for media** (Voice
   settings). It is off by default, and until it is on anyone with a recording's
   address can play it. Then open a **new sub-account** (the first purchase makes
   one) and check the setting holds there too.
2. Check the account can buy a local US number. A new account may need a
   customer profile first; the buy route then answers `provider` and the server
   log names Twilio's code.

## 3. What runs by itself: the sweep

`GET /api/phone/sweep`, Vercel Cron every 15 minutes, `CRON_SECRET` or an App
Administrator's session, `?dry=1` to count only. It records a heartbeat as
"Phone line sweep" on the operator console's health page (overdue after 15
minutes). Each step is separate, each community within a step is separate, and
one failure never stops the rest.

1. **Release.** A line `suspended` with `phone_accounts.suspended_at` over 30
   days ago, and the add-on still off, gives its number back to Twilio for good.
   Everything is read again just before: add-on off, line `suspended`, hold over
   30 days. Any doubt or failed read keeps the number. A release writes the line
   `released` with no number, `show_on_site` off, and clears `suspended_at`.
   If Twilio refuses because the account is suspended, it reactivates, removes
   and suspends again. Nobody is emailed first; the page shows the date from the
   day the add-on goes off.
2. **Heal.** Add-on off but the line active or Twilio behind: the line is held.
   Add-on on but the line suspended or Twilio suspended: it is brought back.
3. **Stale purchases.** A `pending` line over 5 minutes: if the number is on the
   sub-account the line becomes `active` (and its usage triggers are made);
   otherwise the row is deleted, or put back to `released` if it has menu
   entries. No `claim-...` mark is left in `twilio_number_sid`.
4. **Usage.** Missing usage triggers are made. Spend is read for lines with a
   call that may have ended since their last check, and for every line the first
   time in a new month.
5. **Voicemails.** Any over 10 minutes old and under 2 days with no
   `notified_at` is delivered (at most 20 a run; the claim makes it once).
   One whose server stopped in the middle is sent once more.
6. **Audio.** Custom voice files over a day old that no line points to are
   deleted.

The summary holds counts only: `released`, `healedOff`, `healedOn`, `stale`,
`recoveredActive`, `recoveredReleased`, `recoveredDeleted`, `usageRefreshed`,
`voicemails`, `promptFiles`, `failed`. A `failed` above zero means read the server log for
`[phone-sweep]`; lines name the step and an error class, never a number or SID.

## 4. The live walk (Peter, on a test community, Stripe in test mode)

Before: the variables in section 1 are set; `APP_URL` opens the app with no
redirect; test prices exist; section 2 is done.

1. Turn the Phone line on and buy a number. Call it. **Note which token signed
   the request** (the server log says main or sub-account); PH.10 removes the
   other.
2. Press a seat; answer; press 1; talk; hang up from the caller's side, then
   again from the person's side. Both calls show "Answered" with a length.
3. Let a call ring out; decline one; switch the phone off. Each time the caller
   must reach the **community's** voicemail, never the carrier's.
4. Leave a message. Check the bell, the email, the transcript, and playback by
   the right person and by an admin who is not that person. **Open the voicemail
   email in a real mail app** (Apple Mail on a phone, and one other), not the
   preview: check the layout, the button and that the transcript reads well.
5. Call with caller ID hidden. The call list must say "Unknown caller", and the
   person rung must see the community's number. If a number shows instead, note
   it: it belongs in `HIDDEN_CALLERS` (`core/shared/phone/numbers.ts`).
6. Wrong keys, silence, quiet hours.
7. Set `monthly_limit_usd` very low, wait for the sweep, and call: voicemail
   only. **Note whether the usage trigger callback was accepted or refused
   (403)** in the log. If it is refused, the sweep does the same work within 15
   minutes; say so in the PH.10 notes.
8. Turn the custom voice on, off and on. Confirm `ELEVENLABS_API_KEY` is from the
   account that owns the four voices: a render of each of the four must succeed.
9. Turn the line off and call; turn it back on and call. Turn it off again,
   then run the sweep with `?dry=1` and read the count (a hold under 30 days
   must show `released: 0`). Then release the number from the page.
10. Show the number on the site: the footer and the board page ("Call the
    board") appear only while the line is active, the add-on is on and "show on
    site" is on. Turn each off in turn and check the number goes.

Write down, for PH.10: which token signed the webhooks; whether the usage
trigger callback was accepted; whether HTTP Basic auth for media held on the
sub-account; whether the new account needed a customer profile; how the voicemail
email looked in a real mail app.

## 5. If something looks wrong

- **Every call says "not in service" or the line seems dead.** `APP_URL` has a
  redirect or the wrong host, so the signature check refuses. The log shows a
  refused signature, never the secret.
- **A purchase hangs as "setting up".** The sweep settles it within 20 minutes.
  To settle it by hand, call the sweep with the cron secret.
- **A number was kept past 30 days.** Read the heartbeat's `failed` and the
  `[phone-sweep] release failed` line. The number stays until the next clean run.
- **A voicemail did not arrive.** The sweep sends it within about 25 minutes. A
  voicemail nobody can hear (no admin, no holder) is logged and left.
- **Someone was told twice about one voicemail.** The server stopped in the
  middle of sending it, so the sweep sent it once more. There is never a third.
- **Spend looks wrong.** The number's monthly rent counts toward the limit, so the
  meter starts a little above zero. Twilio's figures can lag a few minutes.
