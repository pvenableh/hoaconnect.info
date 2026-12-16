# Spec: Phone line

> Package PH.0 of [plan-phone-line.md](plan-phone-line.md), written 2026-12-16 against `main` at `225bd7c0`.
> Where this spec and the plan disagree, **this spec wins**; §2 lists every difference.
> A worker needs this file, its row in §15 and §16, and the standing constraints in [plan-payments-easy.md](plan-payments-easy.md) §7. Earnest is a source of code to port, never a source of behaviour: if this spec does not answer a question, ask the conductor.

Contents: 1 Decided here · 2 What differs from the plan · 3 Words and constants · 4 Data · 5 Every spoken line · 6 Webhooks · 7 Signature check · 8 What the caller hears · 9 Voicemail: who hears it, how it is delivered · 10 Org routes · 11 Add-ons · 12 Spend limit · 13 Voices · 14 Screens and emails · 15 File ownership · 16 Tests · 17 Live walk and runbook · 18 Twilio facts and what they leave open

---

## 1. Decided here

Each was a design question. The recommendation is adopted; Peter can change any of them.

1. **A person must press 1 to take a forwarded call.** Without this, a phone that is off or declined sends the caller to that person's own carrier voicemail: the message leaves the community's system, and the recorded greeting usually gives away the person's name or number. So board-seat and person entries are *screened*: the person hears who the call is for and presses 1. Anything else, including a carrier voicemail that cannot press a key, drops that leg and the caller goes to the community's voicemail.
2. **"Other number" entries are not screened.** They are offices and vendors, often with their own menu or receptionist who cannot be asked to press 1. If that office's voicemail picks up, the message stays with the office. The admin page says so.
3. **A voicemail left for one person is heard by that person only.** Admins see that it happened (time, caller, length) but not the recording or transcript. Messages for a board seat follow the seat: whoever holds it *now* hears them, including older ones. If nobody can receive it (vacant seat, no sign-in, no longer an active member), it goes to all admins.
4. **Voicemail-only entries, other numbers, quiet hours, a blocked month and "no choice" all go to every admin.**
5. **A recipient who is not an admin gets a small page**, `/{slug}/voicemail`, opened from the bell and the email. Admins can open it too.
6. **Saying nothing at the menu goes to voicemail**, because the menu promises "or stay on the line to leave a message". A wrong key repeats the menu, three menus at most.
7. **At twice the monthly limit, calls get a busy signal.** Voicemail-only still costs money (about 6¢ a minute with transcription), so without this the limit is not a cap. A rejected call is free.
8. **A forwarded call ends after one hour.**
9. **Missed calls notify nobody.** They are in the call list. Only voicemails ring the bell and send email.
10. **Bell, push and email go out together, once the transcript is ready** (or has failed), usually within a minute or two. If Twilio never reports back, the 15-minute sweep sends any that are over 10 minutes old, without a transcript.
11. **The whole call is in one voice.** With the custom voice on, the fixed lines ("Please hold while we connect your call") are rendered too, not only the community's own text. It costs a few cents, once. Two exceptions are always in the standard voice: the "press 1 to take it" message the person hears, and "not taking calls" / "not in service".
12. **The sub-account token is sealed** with the same key the connections feature uses (`CONNECTIONS_SECRET_KEY`), as well as having no Directus policy.
13. **All Twilio REST calls use the platform's own credentials** scoped to the sub-account. The sub-account token is used for one thing: checking signatures. Playback and release then keep working while the sub-account is suspended.
14. **The cron runs every 15 minutes, not daily**, and does more than release numbers (§11.5).
15. **Losing the subscription turns the phone line off**; a late payment (`past_due`) does not. Today's reconcile keeps add-ons on after a cancel, which for this add-on would leave the platform paying Twilio.
16. **The usage meter is a percentage, never dollars.** The community does not pay by usage, so a dollar figure invites the wrong question.
17. **Releasing the number does not turn the add-on off**, and turning the add-on off does not release the number for 30 days. The page says which is which.
18. **A released line keeps its settings and menu**, so buying a new number later does not mean starting again.

## 2. What differs from the plan

| Plan | Here | Why |
|---|---|---|
| §2: a new `ADDONS` entry works in `SubscriptionSettingsCard.vue` by itself | It is *shown* by itself, but the card's switch posts to `/api/org/storage/addon`, which answers 400 "Unknown add-on" to anything but storage. PH.4 makes the switch choose the route by add-on. This also repairs the two connection add-ons there. | Factual error; corrected in the plan. |
| Six webhook routes | Nine: adds `screen`, `screen-result`, `leg-status` | Decision 1, and a reliable answered/duration record |
| `phone_lines.timezone` | Dropped | The community already has `hoa_organizations.timezone` (`orgTimeZone()`) |
| `phone_directory_entries.sort`, `label_audio` | Dropped | Order is the key number; audio lives in `phone_lines.audio` |
| `phone_lines.state` has three values | Adds `pending` | The row exists before Twilio answers |
| `phone_calls` | Adds `accepted_at`, `voicemail_for`, `entry_label`, `board_title`, `voicemail_duration`, `transcription_status`, `notified_at` | Screening, audience, delivery once |
| `phone_accounts` | Token sealed, plus `key_version`, `triggers_limit_usd` | Decision 12; re-create triggers when the limit changes |
| Daily `api/cron/phone-release.ts` | `api/phone/sweep.ts`, every 15 minutes | Decision 14. There is no `api/cron/` folder; crons live beside their feature |
| Routes in §5 | Adds `voicemails.get.ts`, `voice-render.post.ts` | Decision 5; "Try again" after a failed render |
| "About 650 forwarded minutes" | About 600 | $15 less the $1.15 number, at about 2.3¢ a minute |
| PH.3 adds env and runtime config | PH.4 adds all of it | PH.4 needs the Stripe names first; one owner per file |
| PH.4 "suspend on off" | PH.4 calls a seam; PH.3 fills it | PH.4 runs before the Twilio code exists |

## 3. Words and constants

On screen and in email: **phone line** (the feature), **number** (what people dial), **menu** and **choice** (an entry), **voicemail**, **call list**. Never: directory entry, IVR, sub-account, TwiML, webhook, E.164, provision, forward leg. Spoken text uses "pound", not "hash".

All in `core/shared/phone/` (PH.2):

| Constant | Value | File |
|---|---|---|
| `RING_SECONDS` | 25 | `limits.ts` |
| `MAX_CALL_SECONDS` | 3600 | `limits.ts` |
| `MENU_WAIT_SECONDS` | 6 | `limits.ts` |
| `MAX_MENU_TRIES` | 3 | `limits.ts` |
| `VOICEMAIL_MAX_SECONDS` | 115 (Twilio transcribes only recordings under 120 s) | `limits.ts` |
| `VOICEMAIL_MIN_SECONDS` | 3 | `limits.ts` |
| `DEFAULT_MONTHLY_LIMIT_USD` | 15 (env `PHONE_MONTHLY_LIMIT_USD`, then `phone_accounts.monthly_limit_usd`, override it) | `limits.ts` |
| `ALERT_RATIO` / `HARD_STOP_RATIO` | 0.8 / 2 | `limits.ts` |
| `HOLD_DAYS` | 30 | `limits.ts` |
| `MENU_KEYS` | 1–9 | `menu.ts` |
| `STANDARD_VOICE` | `Polly.Joanna-Neural`, language `en-US` | `twiml.ts` |
| Greeting / after-hours length | 1–300 characters | `limits.ts` |
| Label length | 1–40 characters | `limits.ts` |

**Numbers** (`numbers.ts`). `toE164(input)`: strip everything but digits and a leading `+`; ten digits become `+1…`; eleven starting with 1 become `+…`; otherwise null. `isDialableNumber(e164)`: matches `^\+1([2-9]\d{2})[2-9]\d{6}$` and the area code is not one of these, which look domestic but bill as international or premium: 242 246 264 268 284 345 441 473 649 658 664 721 758 767 784 809 829 849 868 869 876 900 976; the Pacific territories 670 671 684; and the service codes 500 521 522 533 544 566 577 588 600 700 710. The exchange 976 is refused in every area code. (787, 939 and 340 stay allowed.) `formatPhone(e164)`: `(555) 123-4567` for +1 numbers, the value as it is for others, "Unknown caller" when it does not match `^\+[1-9]\d{7,14}$` or is one of the keypad words Twilio may send for a hidden number (`+266696687`, `+7378742833`, `+2562533`, `+8656696`, `+86282452253`).

## 4. Data

`scripts/create-phone-line.ts`, modelled on `scripts/create-connections-collections.ts`. Idempotent. **Dry run is the default**; `--apply` writes. No Directus policy on any of the four. `package.json` entry: `"create:phone-line": "dotenv -- tsx scripts/create-phone-line.ts"`.

Conventions: every collection has a `uuid` primary key `id` and an `organization` M2O to `hoa_organizations`, required, **on delete CASCADE**. "Interface" is the Directus interface name. Nullable unless "required" is said.

### 4.1 `phone_accounts` (one per community)

| Field | Type | Interface | Notes |
|---|---|---|---|
| `organization` | uuid, required, **unique** | `select-dropdown-m2o` | CASCADE |
| `twilio_subaccount_sid` | string(34), unique | `input` readonly | `AC…` |
| `twilio_subaccount_token` | text | `input` readonly | Sealed string from `sealSecret`, never the raw token. **Not** the `conceal` interface or a `hash`/`conceal` special: those mask reads and break signature checks |
| `key_version` | integer | `input` readonly | From `sealSecret` |
| `twilio_subaccount_status` | string, default `active` | `select-dropdown` | `active` / `suspended` |
| `suspended_at` | timestamp | `datetime` | Start of the 30-day hold |
| `monthly_limit_usd` | decimal(10,2) | `input` | Null = the default |
| `triggers_limit_usd` | decimal(10,2) | `input` readonly | The limit the two triggers were made for |
| `alert_trigger_sid`, `limit_trigger_sid` | string(34) | `input` readonly | `UT…` |
| `usage_month` | string(7) | `input` readonly | UTC `YYYY-MM` |
| `usage_usd` | decimal(10,4), default 0 | `input` readonly | |
| `usage_checked_at` | timestamp | `datetime` | |
| `alert_sent_month`, `blocked_month` | string(7) | `input` | Equal to the current month = sent / blocked |
| `date_created`, `date_updated` | timestamp | | the usual specials |

### 4.2 `phone_lines` (one per community)

| Field | Type | Interface | Notes |
|---|---|---|---|
| `organization` | uuid, required, **unique** | `select-dropdown-m2o` | CASCADE. The unique index is what enforces one line |
| `state` | string, required, default `pending` | `select-dropdown` | `pending` / `active` / `suspended` / `released` |
| `state_changed_at` | timestamp | `datetime` | A `pending` older than 5 minutes is stale |
| `phone_number` | string(16), **unique**, nullable | `input` readonly | E.164. Null when released; the wanted number while pending |
| `twilio_number_sid` | string(34) | `input` readonly | `PN…`. Null when released |
| `greeting_text` | text | `input-multiline` | Null = the default greeting |
| `after_hours_text` | text | `input-multiline` | Null = the default |
| `quiet_hours_enabled` | boolean, default false | `boolean` | |
| `quiet_start`, `quiet_end` | string(5) | `input` | `HH:mm`, the community's time zone |
| `show_on_site` | boolean, default false | `boolean` | |
| `voice` | string, required, default `standard` | `select-dropdown` | `standard` or a key from §13.1 |
| `audio` | json | `input-code` | §13.3 |
| `purchased_by` | uuid | `select-dropdown-m2o` | M2O `directus_users`, SET NULL. A plain field, so no second author write is needed |
| `purchased_at` | timestamp | `datetime` | |
| `date_created`, `date_updated` | timestamp | | |

The row is kept on release and reused by the next purchase.

### 4.3 `phone_directory_entries`

| Field | Type | Interface | Notes |
|---|---|---|---|
| `organization` | uuid, required | `select-dropdown-m2o` | CASCADE |
| `line` | uuid, required | `select-dropdown-m2o` | M2O `phone_lines`, CASCADE |
| `menu_key` | integer, required | `input` | 1–9. Unique per line is enforced in the routes; Directus cannot hold a two-column unique index |
| `label` | string(40), required | `input` | Spoken |
| `target_kind` | string, required | `select-dropdown` | `board_seat` / `member` / `number` / `voicemail` |
| `board_title` | string | `select-dropdown` | `president` / `vice_president` / `secretary` / `treasurer`; set only for `board_seat` |
| `member` | uuid | `select-dropdown-m2o` | M2O `hoa_members`, **SET NULL**; set only for `member` |
| `number` | string(16) | `input` | E.164; set only for `number` |
| `active` | boolean, default true | `boolean` | Off = not spoken, key not accepted |
| `date_created`, `date_updated` | timestamp | | |

If two rows ever share a key, the one with the older `date_created` wins everywhere (`resolveMenu`).

### 4.4 `phone_calls`

| Field | Type | Interface | Notes |
|---|---|---|---|
| `organization` | uuid, required | `select-dropdown-m2o` | CASCADE |
| `line` | uuid | `select-dropdown-m2o` | SET NULL |
| `call_sid` | string(34), required, **unique** | `input` readonly | The caller's leg |
| `from_number` | string(32) | `input` readonly | As Twilio sent it |
| `outcome` | string, required, default `missed` | `select-dropdown` | `missed` / `answered` / `voicemail` / `blocked` |
| `entry` | uuid | `select-dropdown-m2o` | M2O `phone_directory_entries`, SET NULL |
| `entry_label` | string(40) | `input` readonly | Label at the time, so the list still reads after an edit |
| `board_title` | string | `input` readonly | Set when the entry was a board seat |
| `routed_member` | uuid | `select-dropdown-m2o` | M2O `hoa_members`, SET NULL. Who was rung, or would have been |
| `accepted_at` | timestamp | `datetime` | The person pressed 1 |
| `duration` | integer | `input` readonly | Seconds connected |
| `voicemail_for` | string | `select-dropdown` | `person` / `admins`; set when the caller is sent to voicemail |
| `recording_sid` | string(34) | `input` readonly | `RE…` |
| `voicemail_duration` | integer | `input` readonly | Seconds |
| `transcription` | text | `input-multiline` | |
| `transcription_status` | string | `select-dropdown` | `pending` / `completed` / `failed` |
| `notified_at` | timestamp | `datetime` | When the people who may hear it were told |
| `notify_claimed_at` | timestamp | `datetime` | A server is telling them now; lapses after ten minutes |
| `heard_at` | timestamp | `datetime` | First play by anyone allowed to hear it |
| `date_created` | timestamp | | indexed |

Outcome moves one way: `missed` or `blocked` may become `answered` or `voicemail`; those two never change again.

### 4.5 Export and after the apply

`core/shared/export/collections.ts`: `phone_lines`, `phone_directory_entries` and `phone_calls` are exported, `FULL_ONLY`. Omit from `phone_lines`: `twilio_number_sid`, `audio`. Omit from `phone_calls`: `call_sid`, `recording_sid`, `transcription` (an export by an admin must not open a message left for someone else). `phone_accounts` goes in `PLATFORM_COLLECTIONS` with the reason "HOA Connect's own phone-provider account details and sealed credentials".

Types are hand-written in `core/types/directus.ts` with the script. After Peter applies: `pnpm generate:types` (must match), then `pnpm snapshot:layout`.

## 5. Every spoken line

`{community}` is `hoa_organizations.name`. Keys are the prompt keys used in `audio` (§13). All of these are in `PROMPTS` in `core/shared/phone/twiml.ts`.

| Key | Text |
|---|---|
| `greeting` | The admin's text, or: "Thank you for calling {community}." |
| `after_hours` | The admin's text, or: "Our phone line is closed right now. Please leave a message after the tone, and someone will get back to you." |
| `entry:<id>` | "For {label}, press {key}." |
| `menu_stay` | "Or stay on the line to leave a message for the board." |
| `wrong_key` | "That isn't one of the choices." |
| `connecting` | "Please hold while we connect your call." |
| `no_answer` | "No one is available to take your call. Please leave a message after the tone." |
| `leave_message` | "Please leave a message after the tone. When you're done, hang up or press pound." |
| `blocked` | "No one can take calls right now. Please leave a message after the tone." |
| `saved` | "Thank you. Your message has been saved. Goodbye." |
| `no_message` | "We didn't get a message. Goodbye." |

Always in the standard voice, never rendered:

| Where | Text |
|---|---|
| To the person being rung | "A call for {label}, from the {community} phone line. Press 1 to take it." Said twice, one second apart |
| Line suspended, pending, released or add-on off | "This number is not taking calls right now. Goodbye." |
| Line not found | "This number is not in service. Goodbye." |
| Our own failure | "Sorry, something went wrong. Please call again in a few minutes. Goodbye." |

A label is read after "For": the editor shows the whole sentence while typing. The tone is Twilio's beep.

## 6. Webhooks

### 6.1 Rules for all nine

- `core/server/api/twilio/*.post.ts`. POST only, no session.
- Each handler is wrapped by `twilioRoute(event, handler)` in `twilio-webhook.ts`: read the raw body, check the signature (§7), answer `text/xml; charset=utf-8` with `Cache-Control: no-store`. If the handler throws, log the route and CallSid and answer 200 with the "our own failure" line for caller-facing routes, or 204 for callbacks. Never a 5xx to a caller: Twilio would play its own error message.
- Twilio gives up at 15 s. Each handler aims for under 2 s: one batched read, at most one awaited write before answering. **No Twilio REST call on `voice`, `handle-key`, `screen`, `screen-result` or `dial-complete`.** Work is awaited, never detached.
- URLs inside TwiML are absolute, from the `APP_URL` origin, with `&` escaped as `&amp;`. Every text value and attribute is XML-escaped and stripped of control characters. `core/shared/phone/twiml.ts` writes the XML itself; it must not import `twilio` (shared code reaches the browser, and the package is not installed until PH.3).
- `line` in the query is the `phone_lines` id. Because the whole URL is signed, query values can be trusted once the signature passes. The handler still requires `line.organization === account.organization`.
- `loadLine(lineId)` (`phone-line.ts`) reads in one `readItemsBatch`: the line, the community (name, time zone, `active_addons`), the phone account and the active entries. A route that has to resolve a person also reads their member row or the board terms.
- The call row is found by `CallSid`. `ensureCall()` creates it if missing and, on a unique violation, reads the existing one, so a repeated webhook never makes a second row. If Directus fails, the caller still gets working TwiML and the log line is lost.

Notation: `P(key)` is one prompt: `<Say voice="Polly.Joanna-Neural" language="en-US">text</Say>`, or `<Play>signed audio URL</Play>` when the custom voice has that prompt (§13). `S(text)` is always `<Say>`. `{u}` is `https://{app}/api/twilio`, `L` the line id, `C` the call row id. Every document starts with `<?xml version="1.0" encoding="UTF-8"?>`.

**Voicemail block** `VM(key)`, used by several steps:

```xml
<Response>
  P(key)
  <Record maxLength="115" timeout="5" finishOnKey="#" playBeep="true" trim="trim-silence"
          action="{u}/voicemail-complete?line=L" method="POST"
          transcribe="true" transcribeCallback="{u}/transcription?line=L"/>
</Response>
```

**Menu block** `MENU(try)`:

```xml
<Gather input="dtmf" numDigits="1" timeout="6" finishOnKey=""
        action="{u}/handle-key?line=L&amp;try=T" method="POST">
  P(entry:…) for each active entry, lowest key first
  P(menu_stay)
</Gather>
<Redirect method="POST">{u}/handle-key?line=L&amp;try=T&amp;none=1</Redirect>
```

`finishOnKey=""` makes `#` an ordinary (wrong) key rather than silence. A key pressed while the menu is speaking is taken at once.

### 6.2 `voice` — a call arrives

Set as the number's voice URL when it is bought: `{u}/voice?line=L`, POST.
Uses: `CallSid`, `From`, `AccountSid`. Checks in this order:

| # | Condition | Answer | Logged |
|---|---|---|---|
| 1 | Bad signature | 403, `<Response/>` | Nothing in Directus |
| 2 | No such line, or another community's | `<Response>` S("This number is not in service. Goodbye.") `<Hangup/></Response>` | Nothing; server log |
| 3 | Line not `active`, or `phone_line` not on | `<Response>` S("This number is not taking calls right now. Goodbye.") `<Hangup/></Response>` | Nothing |
| 4 | Usage this month ≥ 2 × limit | `<Response><Reject reason="busy"/></Response>` | Row, `blocked` |
| 5 | Month blocked | `VM(blocked)` with `P(greeting)` first | Row, `blocked`, `voicemail_for: admins` |
| 6 | Quiet hours now | `VM(after_hours)`; no greeting | Row, `missed`, `voicemail_for: admins` |
| 7 | No active entries | `VM(leave_message)` with `P(greeting)` first | Row, `missed`, `voicemail_for: admins` |
| 8 | Otherwise | `<Response>` P(greeting) MENU(1) `</Response>` | Row, `missed` |

Row: `organization`, `line`, `call_sid`, `from_number`, `outcome`. If the account row cannot be read, treat the month as not blocked.

### 6.3 `handle-key` — a key, or silence

Uses: `Digits`, `CallSid`, `From`; query `try`, `none`. Repeats checks 2, 3 and 5 (5 without the greeting), since a setting can change mid-call.

| Condition | Answer | Logged |
|---|---|---|
| `none=1` or no `Digits` | `VM(leave_message)` | `voicemail_for: admins` |
| Not the key of an active entry, `try` < 3 | `<Response>` P(wrong_key) MENU(try+1) `</Response>` | — |
| Not a choice, `try` ≥ 3 | `VM(leave_message)` | `voicemail_for: admins` |
| Entry is `voicemail` | `VM(leave_message)` | `entry`, `entry_label`, `voicemail_for: admins` |
| Entry's number is not usable (§6.10) | `VM(no_answer)` | `entry`, `entry_label`, `board_title`, `routed_member`; `voicemail_for` by §9.1 |
| 10 other calls on this line are being forwarded now | `VM(no_answer)` | The same fields, `voicemail_for` by §9.1 |
| Entry has a usable number | Dial, below | The same fields, `voicemail_for` not yet set |

```xml
<Response>
  P(connecting)
  <Dial timeout="25" answerOnBridge="true" timeLimit="3600" callerId="+15551234567"
        action="{u}/dial-complete?line=L" method="POST">
    <Number url="{u}/screen?line=L&amp;call=C" method="POST"
            statusCallback="{u}/leg-status?line=L&amp;call=C" statusCallbackMethod="POST"
            statusCallbackEvent="answered completed">+15559876543</Number>
  </Dial>
</Response>
```

`callerId` is the caller's `From` when it is a real number (`callerIdFrom`, §3), otherwise the line's own number. For a `number` entry leave out `url` and its `method` (not screened). If the call row could not be written, leave out `url` and the status callback for a `number` entry; for a screened entry answer `VM(no_answer)`, because acceptance could not be recorded. While it rings, the caller hears ordinary ringing.

### 6.4 `screen` — the person answers

Runs on the person's leg (its own `CallSid`). Uses query `call`. Reads the call row for the label.

```xml
<Response>
  <Gather input="dtmf" numDigits="1" timeout="4" finishOnKey=""
          action="{u}/screen-result?line=L&amp;call=C" method="POST">
    S("A call for {label}, from the {community} phone line. Press 1 to take it.")
    <Pause length="1"/>
    S(the same)
  </Gather>
  <Hangup/>
</Response>
```

Row not found, or not this line's: `<Response><Hangup/></Response>`. Nothing logged. The caller still hears ringing.

### 6.5 `screen-result` — pressed 1, or not

- `Digits === "1"`: write `accepted_at` (awaited), answer `<Response/>`. An empty document lets Twilio connect the two.
- Anything else: `<Response><Hangup/></Response>`.
- If the write fails, still answer `<Response/>`; §6.6 has a fallback.

### 6.6 `dial-complete` — the forwarded part is over

Uses: `CallSid`, `DialCallStatus`, `DialCallDuration`, `DialBridged`. Reads the call row and its entry.

| | Answered when |
|---|---|
| Screened (row has `board_title` or the entry is `member`) | `accepted_at` is set, or `DialBridged === "true"` (the acceptance could not be written; the legs are joined only after the 1) |
| Not screened | `DialCallStatus` is `completed` or `answered` |

Do not use `DialCallStatus` for a screened call: a carrier voicemail that answered and was dropped may report `completed` (Twilio does not document it).

- Answered: `<Response><Hangup/></Response>`; log `answered`, `duration`.
- Not answered (`no-answer`, `busy`, `failed`, `canceled`, or not accepted): `VM(no_answer)`; log `voicemail_for` by §9.1. If the person's sign-in cannot be read, log `person`: the audience rule still falls back to admins, and a doubt never shows every admin a private message.

### 6.7 `leg-status` — the same facts from the person's leg

A callback; answers 204 with no body. Uses query `call`, and `CallStatus`, `CallDuration`. Twilio does not say whether `dial-complete` runs when the *caller* hangs up first, so this route also records the result.

- Not screened and `CallStatus` is `in-progress` or `completed`: `outcome: answered`.
- Screened: `answered` only if `accepted_at` is set.
- On `completed` for an answered call, write `duration` when it is empty.

### 6.8 `voicemail-complete` — the recording ended

Uses: `CallSid`, `RecordingSid`, `RecordingDuration`. Runs after the caller presses pound, stops talking for 5 s, reaches 115 s, or hangs up.

- 3 s or more: log `outcome: voicemail`, `recording_sid`, `voicemail_duration`, `transcription_status: pending`. Answer `<Response>` P(saved) `<Hangup/></Response>`. If `transcription_status` was already `completed` or `failed` (callbacks arrived out of order), keep it and call `deliverVoicemail()`.
- Shorter, or no recording: outcome unchanged, `recording_sid` stays empty. Answer `<Response>` P(no_message) `<Hangup/></Response>`.

A caller who hung up hears neither line. If `voicemail_for` is empty, write `person` when the row names a person or a seat, else `admins`. After the write, read the transcript once more: if it landed in between, set `completed` and deliver.

A transcript still `pending` an hour after the call is shown as failed.

### 6.9 `transcription` and `usage-trigger`

**`transcription`**: a callback, 204. Uses `CallSid`, `RecordingSid`, `TranscriptionStatus`, `TranscriptionText`. Writes `transcription` (trimmed, at most 5,000 characters) and `transcription_status` (`completed`, or `failed` for a failed status or empty text). Then, if the row's outcome is `voicemail`, calls `deliverVoicemail(callId)` (§9.2). Text is stored plain and always shown escaped.

**`usage-trigger`**: a callback, 204. Uses `AccountSid` only. It does not trust `CurrentValue`: it calls `refreshUsage(orgId, { force: true })` (§12), which reads Twilio.

### 6.10 Choosing who is rung (`menu.ts`, pure)

`resolveTarget(entry, { board, member, lineNumber, today })` returns `{ reach, number, memberId, boardTitle, screened }`.

| `target_kind` | Resolves to |
|---|---|
| `board_seat` | The `hoa_board_members` row with that `title`, `status: published`, `term_start` ≤ today or empty, `term_end` ≥ today or empty. Today is the community's date. More than one: latest `term_start`. Then that member |
| `member` | The member |
| `number` | The typed number |
| `voicemail` | Nobody |

| `reach` | When | Rings? |
|---|---|---|
| `ok` | A usable number | Yes |
| `vacant` | Nobody holds the seat | No |
| `inactive` | Member is gone or not `active` | No |
| `no_phone` | Member's phone is empty | No |
| `bad_number` | Not a number we can call (`toE164` then `isDialableNumber`), or the line's own number, which would call itself | No |
| `no_account` | Usable number, but the member has no sign-in | Yes; voicemails go to admins |
| `voicemail` | Voicemail-only choice | No |

## 7. Signature check

**Which URL is signed.** Twilio signs the full URL it was told to call, from `https://` to the end of the query string, followed by every POST field sorted by name with its value appended, as HMAC-SHA1 in base64, in `X-Twilio-Signature`.

**How it is rebuilt.** Vercel terminates TLS and may present another host, so nothing is taken from `Host` or `X-Forwarded-*`:

```
url = origin(runtimeConfig.public.appUrl) + event.node.req.url
```

`event.node.req.url` is the raw path and query, not decoded or re-encoded. `APP_URL` is also what every Twilio-facing URL is built from, so the two always agree. It must be the final address: a redirect (bare domain to `www`) would break calls.

**Body.** `readRawBody`, then `URLSearchParams`. Pass **every** field to the validator, not a known list; Twilio adds fields without notice.

**Which token.** Read `AccountSid` from the body, find `phone_accounts` by `twilio_subaccount_sid`, open the sealed token with `openSecret`. Check with `Twilio.validateRequest(token, signature, url, params)`. Twilio's docs do not say whether a sub-account's webhooks are signed with its own token or the main one, so if the first fails, try the main token. Both belong to the platform. The live walk records which one it is (§17), and PH.10 removes the other.

**Refused when** the header is missing, `AccountSid` is missing or unknown, the token will not open, or neither token matches. Answer: 403, `text/xml`, `<?xml version="1.0" encoding="UTF-8"?><Response/>`. Log the path and one of `no_signature`, `unknown_account`, `no_token`, `mismatch`. Never log the URL's query, the fields or a token.

**Enforced from the first day, in every environment.** There is no mode switch and no bypass. For local work set `APP_URL` to the tunnel's address.

The opened token may be cached in memory for 10 minutes per `AccountSid`. Unknown accounts are not cached.

## 8. What the caller hears

| Situation | The caller hears, in order |
|---|---|
| Normal call | Greeting. "For the board president, press 1." … "Or stay on the line to leave a message for the board." |
| Presses a choice that rings | "Please hold while we connect your call." Ringing. Then the person |
| Person does not answer in 25 s, is busy, declines, or their carrier voicemail picks up | Ringing (a few seconds longer if a carrier voicemail picked up), then "No one is available to take your call. Please leave a message after the tone." Beep |
| Seat is vacant, or the person has no usable number | The same line, with no hold message and no ringing |
| Presses a choice for an office or vendor, and its voicemail picks up | That office's own voicemail |
| Presses a voicemail-only choice | "Please leave a message after the tone. When you're done, hang up or press pound." Beep |
| Presses a wrong key | "That isn't one of the choices." and the menu again. After the third menu, voicemail |
| Presses nothing for 6 s | "Please leave a message after the tone. When you're done, hang up or press pound." Beep |
| Finishes a message with pound, or goes quiet for 5 s | "Thank you. Your message has been saved. Goodbye." |
| Talks for 115 s | The same line; the first 115 s are kept |
| Leaves nothing, or under 3 s | "We didn't get a message. Goodbye." |
| Quiet hours | The after-hours message only. Beep |
| Month's limit reached | Greeting. "No one can take calls right now. Please leave a message after the tone." Beep |
| Twice the limit reached | A busy signal |
| No choices set up yet | Greeting. "Please leave a message after the tone…" Beep |
| Add-on just turned off, or number still being set up | "This number is not taking calls right now. Goodbye." |
| Add-on off and Twilio has suspended the sub-account | Twilio refuses the call itself; what it plays is Twilio's and is not documented |
| Number released | The phone company's "not in service" message |
| Talks for an hour with the person | The call ends |
| Something fails on our side | "Sorry, something went wrong. Please call again in a few minutes. Goodbye." |

The person being rung sees the **caller's own number**, or the community's number when the caller's is hidden.

## 9. Voicemail

### 9.1 Who may hear it

`voicemailFor(target)` at call time writes `person` for a `board_seat` or `member` choice, unless the seat is vacant or the member is inactive or has no sign-in; then `admins`. Everything else is `admins`.

`voicemailAudience(call, ctx)` (pure, `core/shared/phone/audience.ts`, PH.2) decides at read time:

1. `voicemail_for` is `admins` or empty → every active admin.
2. `board_title` is set → the sign-in of whoever holds that seat today; nobody, or no sign-in → every active admin.
3. Otherwise → the sign-in of `routed_member` if still active; else every active admin.

It is the **only** rule used by the call list, the recording route, "heard", the voicemail page and delivery. The list, recording and heard routes answer 404 to anyone outside the audience who asks for the message; an admin outside it still gets the row with `message: null`.

### 9.2 Delivery

`deliverVoicemail(callId)` in `core/server/utils/phone-notify.ts` (stub by PH.3, filled by PH.7):

1. Return if `notified_at` is set, or `notify_claimed_at` is under ten minutes old. Claim: set `notify_claimed_at`, wait, read it back; not ours → return.
2. Recipients: the audience, as user ids (`adminUserIds(orgId)` for admins). None → log, set `notified_at` and return.
3. `notifyUsers()` with `category: "phone"`, `collection: "phone_calls"`, `item: callId`, `path: "/voicemail?call=<id>"`, and the email in §14.8. It already respects each person's preferences, scopes to the community, and sends no email from demo communities.

4. Set `notified_at`. When step 1 took over a lapsed claim (a server stopped in the middle), it is set before step 3 instead: one more try and never a third, so a person is told twice at worst.

Callers: `transcription`, `voicemail-complete` (out of order), and the sweep for voicemails over 10 minutes old with no `notified_at`.

**Preferences:** new category `{ key: "phone", label: "Phone line" }` in `NOTIFICATION_CATEGORIES`; missing key = on, so nobody needs a backfill. `bell.ts`: `phone_calls` and `phone_accounts` map to type `phone`, governed by category `phone`; a `phone_calls` row opens `/voicemail?call=<item>`, a `phone_accounts` row `/admin/phone`.

### 9.3 Audio

It stays at Twilio, and is played through our route. It is not copied to Directus or included in exports.

## 10. Org routes

### 10.1 Rules

- All under `core/server/api/org/phone/`. The community is `orgId` or `slug`, in the query for GET and DELETE, in the body otherwise.
- `requirePhoneAdmin(event, orgId, specs)` (`phone-line.ts`, PH.3) wraps `getRoleContextWith` and reads the role and the route's own rows in one batch. **An active admin (`context.hats.admin && context.active`) passes.** Everyone else, signed in or not, gets 404 "Not found", so nobody learns the feature exists.
- Then, where the table says so, `requireAddon(event, orgId, key)`: 402 `{ reason: "addon_required", addon }`. Never before the role check.
- Errors carry `data.reason`. The message is what the admin reads.
- Ids in a path must belong to the community; otherwise 404.
- No response holds a member's phone number. A typed `number` is returned to admins only. Nothing returns a Twilio SID or token.

Types, in `core/shared/phone/types.ts` (PH.2):

```ts
interface PhoneState {
  configured: boolean;                         // Twilio credentials, sealing key and an https APP_URL are all present
  demo: boolean;
  addons: { phone_line: boolean; phone_voice: boolean };
  line: null | {
    id: string; state: "pending" | "active" | "suspended" | "released";
    number: string | null; numberLabel: string | null;       // E.164; "(555) 123-4567"
    releaseOn: string | null;                                // ISO date, when suspended
    greeting: string | null; afterHours: string | null;      // null = default
    defaults: { greeting: string; afterHours: string };
    quiet: { enabled: boolean; start: string | null; end: string | null; timeZone: string };
    showOnSite: boolean;
    voice: { choice: VoiceKey; inUse: "standard" | "custom"; failed: string[] };  // failed = prompt keys spoken in the standard voice
  };
  entries: PhoneEntry[];                                     // by key
  usage: null | { percent: number; blocked: boolean; month: string };
}
interface PhoneEntry {
  id: string; key: number; label: string; active: boolean;
  target: { kind: "board_seat"; title: BoardSeat } | { kind: "member"; memberId: string | null }
        | { kind: "number"; number: string } | { kind: "voicemail" };
  reach: Reach;                                              // §6.10
  who: string | null;                                        // the person's name; never their number
}
interface PhoneCall {
  id: string; at: string; from: string;                      // from is formatted
  outcome: "answered" | "missed" | "voicemail" | "blocked";
  label: string | null; duration: number | null;
  voicemail: null | {
    duration: number; heardAt: string | null; forName: string | null;  // null = all admins
    message: null | { transcript: string | null; status: "pending" | "completed" | "failed" };  // null = you may not hear it
  };
}
```

### 10.2 The routes

| Method and path | Body or query | Add-on | Answer |
|---|---|---|---|
| GET `/` | — | none | `PhoneState`. Refreshes usage if last read over 10 minutes ago (failure ignored) |
| POST `/addon` | `{ addon: "phone_line" \| "phone_voice", enabled }` | none | `{ addon, enabled, addons, held: releaseOn \| null }` |
| GET `/numbers` | `areaCode` | `phone_line` | `{ numbers: [{ number, label, place }] }`, up to 20; `place` is "Oakland, CA" |
| POST `/line` | `{ number }` | `phone_line` | `PhoneState` |
| PATCH `/line` | any of `greeting`, `afterHours`, `quiet: { enabled, start, end }`, `showOnSite`, `voice` | `phone_line`; also `phone_voice` when `voice` is not `standard` | `PhoneState` |
| DELETE `/line` | `confirm=<number>` | none | `PhoneState` |
| POST `/entries` | `{ key, label, target, active? }` | `phone_line` | `{ entries }` |
| PATCH `/entries/:id` | any of the same | `phone_line` | `{ entries }` |
| DELETE `/entries/:id` | — | none | `{ entries }` |
| GET `/calls` | `page` (50 a page), `show=all\|voicemail` | none | `{ calls: PhoneCall[], more: boolean }` |
| POST `/calls/:id/heard` | — | none | `{ heardAt }` |
| GET `/calls/:id/recording` | — | none | `audio/mpeg` |
| GET `/voicemails` | `page` | none | `{ calls: PhoneCall[], more }` |
| POST `/voice-preview` | `{ voice }` | `phone_line` | `audio/mpeg` |
| POST `/voice-render` | — | `phone_line`, then `phone_voice` | `PhoneState` |

**Who, for the exceptions:** `voicemails`, `heard` and `recording` admit any active member of the community and then apply §9.1. `voicemails` returns what the caller may hear, which for most people is an empty list. Not a member: 404.

`heard` writes `heard_at` only if empty. `recording` fetches `https://api.twilio.com/2010-04-01/Accounts/{sub}/Recordings/{RE}.mp3` with the platform's credentials. `{sub}` comes from `phone_accounts` and `{RE}` from the call row, both matched against `^AC[0-9a-f]{32}$` / `^RE[0-9a-f]{32}$`; nothing in the address comes from the request. `Cache-Control: private, no-store`. Pass `Range` through so seeking works.

### 10.3 Errors

| Route | Status and reason | Message |
|---|---|---|
| `addon` | 400 `unknown_addon` | Unknown add-on |
| | 409 `phone_line_required` | Turn on the phone line first. |
| | 503 `not_configured` (turning on only, before Stripe) | Phone service isn't set up on this server yet. / Custom voices aren't set up on this server yet. |
| | 403 / 409 / 503 from `toggleAddon` | As today |
| `numbers` | 400 `area_code` | Enter a three-digit area code. |
| | 429 (20 a minute per community) | Too many searches. Wait a minute and try again. |
| `numbers`, `line` POST | 503 `not_configured` | Phone service isn't set up on this server yet. |
| | 502 `provider` | We couldn't reach the phone company. Try again in a minute. |
| `line` POST | 400 `bad_number` | Pick a number from the list. |
| | 409 `has_line` | Your community already has a number. |
| | 409 `setting_up` | A number is already being set up. Give it a few minutes. |
| | 409 `number_taken` | Someone just took that number. Pick another. |
| | 502 `setup_unfinished` (Twilio didn't answer) | The phone company didn't confirm your number. Give it a few minutes, then check here again. |
| | 500 `setup_unfinished` (bought, not saved) | Your number was bought but we couldn't finish setting it up. It will finish on its own in a few minutes. |
| `line` PATCH, `entries` writes, `voice-render` | 409 `no_line` | Choose a number first. |
| `line` PATCH | 400 `greeting` / `after_hours` | Keep the greeting under 300 characters. / Keep the message under 300 characters. |
| | 400 `quiet_hours` | Choose a start and an end. / The start and end can't be the same. |
| | 400 `voice` | Pick a voice from the list. |
| `line` DELETE | 400 `confirm` | That isn't this community's number. |
| | 502 `provider` | We couldn't release the number. Nothing has changed. Try again. |
| `entries` | 400 `label` | Give this choice a name, up to 40 characters. |
| | 400 `key` | Pick a key from 1 to 9. |
| | 409 `menu_full` | All nine keys are in use. |
| | 400 `target` | Choose who this rings. |
| | 400 `number` | That isn't a US or Canada number we can call. |
| | 400 `own_number` | That's this phone line's own number. |
| `recording` | 404 | Not found |
| | 502 `provider` | We couldn't load this message. Try again. |
| `voice-preview` | 503 `not_configured` | Voice previews aren't available right now. |
| | 429 (30 an hour per community) | That's a lot of previews. Try again in an hour. |

### 10.4 How the writes work

**Buy.** (1) Check `configured`. (2) Claim the row: create `phone_lines` as `pending` with the wanted number, or move a `released` row to `pending` with a `claim-…` mark, wait 1.2 s and read it back; the last mark wins, the other answers `setting_up`. The mark is checked again before buying, before an undo and before step 6; a number bought after the row was lost is given back. A unique violation is `has_line`. An existing `pending` row younger than 5 minutes is `setting_up`; an older one is recovered first (§11.5). (3) `getOrCreateSubAccount(orgId)`. (4) `incomingPhoneNumbers.create({ phoneNumber, friendlyName, voiceUrl, voiceMethod: "POST" })`. (5) `ensureUsageTriggers`; a failure is logged, not fatal. (6) Write `active`, the number's SID, `purchased_by`, `purchased_at`. If 3 or 4 fails: delete the row if it was new, or put it back to `released`. If 6 fails: leave it `pending`; the sweep finishes it. If Twilio's answer to 4 is unknown (no reply, or a 5xx), the number may be ours: leave the row `pending` for the sweep and answer 502 `setup_unfinished`, as when 6 fails. Twilio error 21422 is `number_taken`; others are `provider`, with Twilio's code in the server log.

**Sub-account.** `getOrCreateSubAccount`: use the row's SID if there is one. If the *read* fails, throw; never treat a failed read as "none". Otherwise look for an existing account named `HOA Connect {org id}` (left by a failed save), else create it. Seal the token, then write the row.

**Release.** Only with the exact number in `confirm`. Remove the number at Twilio first (404 counts as done), then write `released`, `phone_number: null`, `twilio_number_sid: null`, `show_on_site: false`. Entries, texts, voice and calls are kept. The sub-account is kept.

**Entry keys.** Choosing a used key swaps the two entries' keys. `key` left out on POST takes the lowest free one. Changing the target clears the fields of the old kind.

**After a save** that changes text, voice, label, key or active: commit, then `await renderLineVoice(orgId)` (§13), then answer. A failed render never fails the save.

## 11. Add-ons

### 11.1 Registry (PH.4)

| Key | Name | Blurb | Description | Price |
|---|---|---|---|---|
| `phone_line` | Phone line | A local number with a menu for your board | "Your community gets its own local number. Callers pick who they need, and the call goes to that person's phone without showing their number. Unanswered calls leave a voicemail you can read." | $19 / $190 |
| `phone_voice` | Custom voice | A natural voice for your phone line | "Your greeting and menu in a natural recorded voice you choose. Needs the Phone line." | $6 / $60 |

Both have `storageBytes: 0` and `connectionCategory: null`. Add `isPhoneAddon(key)`. `addonPriceIds()` gets `pair("PhoneLine")` and `pair("PhoneVoice")`. `scripts/create-stripe-addon-prices.ts` today handles only connection add-ons; include the phone ones. Env: `STRIPE_PRICE_ADDON_PHONE_LINE_{TEST,LIVE}`, `STRIPE_PRICE_ADDON_PHONE_LINE_YEARLY_{TEST,LIVE}`, and the same four for `PHONE_VOICE`.

### 11.2 The lifecycle seam

`core/server/utils/phone-lifecycle.ts`, created by PH.4 with the signatures and empty bodies, filled by PH.3:

```ts
applyPhoneAddonChange(orgId, before, after): Promise<void>   // never throws
onPhoneLineOff(orgId); onPhoneLineOn(orgId); onPhoneVoiceOn(orgId)
```

`applyPhoneAddonChange` compares the two maps and calls the right function. The route and the Stripe webhook both use it, so the two paths cannot differ.

### 11.3 On and off

| Event | Subscription | Line and Twilio |
|---|---|---|
| `phone_line` on, never had a number | Item added | Nothing until a number is bought |
| `phone_line` on, number held | Item added | Reactivate the sub-account; line `active`; `suspended_at` cleared. If reactivating fails, the line stays `suspended` and the sweep retries |
| `phone_line` on, number gone | Item added | Line is `released`; the admin picks a new number; settings are still there |
| `phone_line` off | **Voice item removed first, then the line item** | Line `suspended` and `suspended_at` written first, so our webhook stops taking calls at once; then the sub-account is suspended. A Twilio failure is logged and the sweep retries |
| `phone_line` off, no number | Both items removed | Nothing |
| `phone_voice` on while the line is off | 409 `phone_line_required`, nothing charged | — |
| `phone_voice` on | Item added | `renderLineVoice`: only texts that changed since are rendered |
| `phone_voice` off | Item removed | Calls use the standard voice from the next call. Choice and audio are kept |

If removing the voice item succeeds and the line item fails, the route answers the error and the voice stays off; trying again finishes. Calls in progress when the line goes off are not cut. Free communities go through the same route without Stripe. Demo communities are refused by `toggleAddon`.

### 11.4 Stripe webhook

The handler reads the subscription from Stripe as it is now (`deleted` events excepted): events can arrive out of order, and an old one would leave the line on unbilled, or off while billed. A failure is thrown on, so Stripe sends the event again.

Ending a free account (`comp.post.ts`) works out the phone keys the same way from the live subscription, and holds the line if it is not paid for. Turning an add-on off needs no subscription.

In `handleSubscriptionEvent`, after `reconcileActiveAddons(subscription)`:

```ts
updateData.active_addons = phoneAddonsAfterReconcile(org, orgStatus, reconciled);   // core/shared/phone/addons.ts (PH.4)
…write the org…
await pauseConnectionsForAddonChange(…);                                            // as today
await applyPhoneAddonChange(org.id, org.active_addons, updateData.active_addons);
```

| Case | Phone keys become |
|---|---|
| Community is free (`is_free_account`) | What they were; a leftover subscription must not cut the line |
| Status `canceled` (deleted, canceled or unpaid) | Both off |
| Voice item without a line item | Line off, voice off |
| Anything else, `past_due` and trial included | What the subscription's items say |

Other add-ons are not affected. A community billed through a parent billing account returns earlier in this handler, as today; its add-ons are not touched. Replayed events do nothing, since before and after are equal.

### 11.5 The sweep

`core/server/api/phone/sweep.ts` (GET, `CRON_SECRET`, `cronJobHandler("phone-sweep", …)`, supports dry run), `vercel.json` `*/15 * * * *`, `OPS_JOBS` row "Phone line sweep", `everyMinutes: 15`. Each step is separate, per community, and one failure never stops the rest:

1. **Release.** Line `suspended` and `suspended_at` over 30 days ago: remove the number with the platform's credentials. If Twilio refuses because the account is suspended, reactivate, remove, suspend again. Then write as in §10.4. The sub-account stays suspended.
2. **Heal.** Add-on off but line `active`, or Twilio status behind: run `onPhoneLineOff`. Add-on on but line `suspended`: run `onPhoneLineOn`.
3. **Stale purchases.** `pending` over 5 minutes: look for the number on the sub-account. Found → `active`. Not found → delete the row, or back to `released` if it has entries.
4. **Usage.** `ensureUsageTriggers`, then `refreshUsage` for each active line with a call that began after 75 minutes before `usage_checked_at` (Twilio bills a call when it ends), and for every active line at the start of a month.
5. **Voicemails.** Deliver any over 10 minutes old and under 2 days with no `notified_at` and no claim under ten minutes old.
6. **Audio.** Delete prompt files over a day old that no line points to.

Summary: counts of each. Nobody is emailed before a release; the page shows the date from the day the add-on goes off.

## 12. Spend limit

`core/server/utils/phone-account.ts` (PH.3). Month is UTC `YYYY-MM`, as Twilio counts.

- `refreshUsage(orgId, { force? })`: at most every 10 minutes unless forced. Reads `usage.records.thisMonth.list({ category: "totalprice", limit: 1 })` for the sub-account, then `applyUsage`.
- `applyUsage(account, usd, now)` (pure, `limits.ts`): a new month clears the old figures. At 80% and `alert_sent_month` not this month → set it, event `alert`. At 100% and `blocked_month` not this month → set it, event `blocked` (only this one, if both cross together). Below the limit while blocked, because the limit was raised → clear `blocked_month`.
- Events go to `notifyPhoneUsage(orgId, "alert" | "blocked")` in `phone-notify.ts`: every admin, once a month each.
- `ensureUsageTriggers(orgId)`: two monthly triggers on the sub-account (`usageCategory: "totalprice"`, `triggerBy: "price"`, `recurring: "monthly"`, `callbackMethod: "POST"`, `triggerValue` to two decimals) at 80% and 100%, calling `{u}/usage-trigger`. Re-created when `triggers_limit_usd` differs from the limit.
- `isBlocked(account)`: `blocked_month` is this month. If it cannot be read: not blocked.

Twilio checks triggers about once a minute on figures that can lag, and does not say whether it signs the trigger callback. If it does not, the callback is refused and the sweep does the same work within 15 minutes.

The limit is not a hard cap. A call already connected is not cut, and can run an hour; at most 10 are forwarded at once on a line, which bounds the overrun.

The number's monthly rent counts towards the limit, so the meter starts a little above zero.

## 13. Voices

### 13.1 The list

`core/shared/phone/voices.ts` (PH.2) has keys and labels; the ElevenLabs ids are in `phone-voice.ts` (PH.6v).

| Key | Label | ElevenLabs id |
|---|---|---|
| `standard` | Standard voice | — |
| `us-woman` | Woman, American | `1hjxX3gl4RxJXOrfvtwc` |
| `us-man` | Man, American | `Fj051ymhfeOrWMCtoaKk` |
| `gb-woman` | Woman, British | `YgCEAipIrFdGtJBUCtDo` |
| `gb-man` | Man, British | `YiiXyWkBRocVZ3HPQKXo` |

These were designed in the platform's ElevenLabs account, so `ELEVENLABS_API_KEY` must be from that account. Peter's own voice is not offered.

### 13.2 When audio is made

Only by `renderLineVoice(orgId)`, awaited: after a save (§10.4), when `phone_voice` goes on, and from "Try again". Never during a call. It does nothing unless `phone_voice` is on and `voice` is not `standard`.

For each prompt key in §5's first table: if `audio.items[key]` has the same text, voice and model, keep it. Otherwise render: `POST https://api.elevenlabs.io/v1/text-to-speech/{id}?output_format=mp3_44100_128`, header `xi-api-key`, body `{ text, model_id: "eleven_multilingual_v2", voice_settings: { stability: 0.65, similarity_boost: 0.75, style: 0, use_speaker_boost: true, speed: 0.9 } }`. Two at a time; a 429 is retried up to four times, waiting 600 ms longer each time. Nine choices and nine fixed lines are 18 short renders, so the first save with a voice takes several seconds; the button shows its saving state.

Then write `audio` once, and leave the replaced files for the sweep: another server may be about to point at one, and a caller may be sent one. Changing the voice re-renders everything; going back to an earlier voice renders again. Two saves at once: after writing, re-read the texts, and run once more if they changed.

### 13.3 What is kept

```json
{ "model": "eleven_multilingual_v2/mp3_44100_128/v1",
  "items": { "greeting": { "voice": "us-woman", "text": "Thank you for calling Elm Court.", "file": "<directus file id>" } },
  "failed": ["after_hours"] }
```

Files are marked `record-phone-prompt` (new kind `phonePrompt` in `RECORD_FILE_MARKS`, folder `records/phone`, "Phone line"), so they stay private and unlisted to members. They skip the storage limit check: the platform makes them and they are about 100 KB each.

### 13.4 What plays

`speak(line, key, text)` returns `{ play: url }` only if `phone_voice` is on, `voice` is not `standard`, and the item's voice, model and **text** match exactly. Otherwise `{ say: text }`. So a failed render, a missing key, the add-on being off, or a text changed a second ago is spoken in the standard voice. `speak` makes no network call.

### 13.5 The audio address

`GET /api/phone/audio/{fileId}?e={expiry}&s={signature}`. Signature: base64url HMAC-SHA256 of `{fileId}.{e}`, key `sha256("phone-audio:" + app token)`, compared with `timingSafeEqual`. `e` is the end of the next UTC day in Unix seconds, so the address is the same all day and Twilio can cache it, and it lasts at least 24 hours. Bad, missing or expired: 404. The file must also carry the `record-phone-prompt` mark. Answer: `audio/mpeg`, `Cache-Control: public, max-age=86400`, `ETag` the file id.

### 13.6 Preview

`POST /voice-preview` speaks one fixed sentence: "Thank you for calling. To reach the board, press 1." Any community with the phone line may hear it, before paying for the custom voice. It never uses the community's text. Kept in memory per voice; `Cache-Control: private, max-age=86400`. `standard` is refused (400 `voice`): Twilio's voice cannot be fetched this way, and the page says "Call your number to hear it".

## 14. Screens and emails

### 14.1 Where

- `app/pages/[slug]/admin/phone/index.vue`: `definePageMeta({ middleware: ["admin", "subscription"], layout: "auth" })`, renders `PagesPhoneLinePage`. Component parts in `app/components/PhoneLine/`. Data through `core/app/composables/usePhoneLine.ts`.
- Nav (`core/shared/nav/registry.ts`): id `phone`, app `setup`, group `site-and-data`, after `connections`, icon `phone`, label "Phone line", path `/admin/phone`, needs admin, description "Your community's number, its menu and voicemails." Also the setup order list and `SettingsHubPage.vue`.
- `app/pages/[slug]/voicemail.vue`: `middleware: ["auth", "subscription"]`, layout `auth`. Not in the nav; opened from the bell and email, and linked from the admin page.

Model: `SettingsConnectionsPage.vue`. Follow `docs/ux-standards.md`: project components (never edit `app/components/ui`), grouped lists, `useConfirm`, `useSaving`, toasts, `failureReason(e, fallback)`, short tasks in `AppBottomSheet`, 375 px first.

### 14.2 The page, by state

Title "Phone line". One state shows at a time:

| State | What the admin sees |
|---|---|
| Loading | Skeleton rows |
| Failed to load | "We couldn't load your phone line." · **Try again** |
| Off, never had a number | Card: "Give your community its own phone number" / "Callers hear your greeting and pick who they need. The call goes to that person's phone, and their number is never shown. If nobody answers, the message is written out and sent to them." / "$19 a month, or $190 a year, on your HOA Connect subscription. Calls are included, up to about 600 minutes a month." · **Turn on phone line** |
| Off, demo | The same card, button disabled: "Add-ons can't be turned on in the demo." |
| Off, number held | "Your phone line is off" / "We're holding (555) 123-4567 until January 15. Turn the phone line back on before then to keep it." · **Turn back on**. Below: the call list |
| Off, number gone | "Your phone line is off" / "Your old number has been released. Your greeting and menu are saved for when you choose a new one." · **Turn on phone line**. Below: the call list |
| On, server not set up | "Phone service isn't ready yet" / "We're finishing the set-up on our side. Contact support if this doesn't clear." |
| On, no number | "Choose your number" / "Pick a local number for your community. It stays yours when the board changes." · **Choose a number** |
| On, pending | "Setting up (555) 123-4567…" / "This usually takes a few seconds." Re-reads every 5 s, for 1 minute |
| On, suspended (turning back on failed for now) | "Turning your phone line back on…" / "This can take up to 15 minutes. Your number is safe." |
| On, released | "Choose a new number" / "Your greeting and menu are saved." · **Choose a number** |
| On, active | The full page, below |

Turning on asks first: "Turn on the phone line?" / "$19 a month is added to your subscription today, for the part of the month that's left." · **Turn on** · **Cancel**. (Yearly plans: "$190 a year".) Toast: "Phone line is on".

### 14.3 The full page

In order:

1. **Header**: the number, large, with **Copy number** ("Number copied"). Status: "Taking calls", or "Quiet hours: calls go to voicemail", or "Voicemail only until January 1".
2. **Notice**, when it applies:
   - Blocked: "You've used this month's calls" / "Callers can still leave a voicemail. Calls go through again on January 1."
   - 80%: "You've used 84% of this month's calls" / "At 100%, callers can only leave a voicemail until January 1."
   - No active choices: "Your menu is empty" / "Callers can only leave a message. Add a choice so they can reach someone." · **Add a choice**
3. **Menu** (§14.5)
4. **Greeting and hours** (§14.6)
5. **Voice** (§14.7)
6. **Calls** (§14.9)
7. **This month**: a bar and "About 32% of this month's calls used" / "About 600 minutes are included each month. The count starts over on the 1st."
8. **Number**: switch "Show this number on your website and board page" / "It replaces the phone number shown there now." Then **Release this number** and **Turn off phone line**.

Confirms:

- Release: "Release (555) 123-4567?" / "Your community loses this number for good and someone else can take it. This can't be undone. The phone line add-on stays on, so you can choose another number." Type the number's last four digits to confirm. · **Release number**. Toast: "Number released". The page sends the full number as `confirm`.
- Turn off: "Turn off the phone line?" / "Calls stop right away. We'll hold (555) 123-4567 for 30 days, then release it. You won't be charged after today." and, with the custom voice on, "This turns off the custom voice too." · **Turn off**. Toast: "Phone line is off. Your number is held until January 15."

The same two confirms (on, off) are used by the switch in `SubscriptionSettingsCard.vue`.

### 14.4 Choose a number (sheet)

"Choose a number". Field "Area code", three digits, filled in from the community's current phone number when there is one. **Search**. Results: "(510) 555-0142 · Oakland, CA", one to pick. Button: **Get this number**; saving: "Getting your number…".

- Before a search: "Enter an area code to see numbers near you."
- None: "No numbers are free in 212 right now. Try a nearby area code."
- `number_taken`: the message, and the list is searched again.
- Success: the sheet closes; toast "(510) 555-0142 is yours"; the page scrolls to Menu.

### 14.5 The menu

Intro: "What callers hear after your greeting." Rows by key: the key, the label, and a line underneath:

| Reach | Line |
|---|---|
| `ok`, seat | "Rings Ana Ruiz, current president" |
| `ok`, person | "Rings Ana Ruiz" |
| `ok`, number | "Rings (555) 222-3333" |
| `voicemail` | "Takes a message for the admins" |
| `vacant` | Warning: "Nobody is president right now. Callers go to voicemail." |
| `no_phone` | Warning: "Ana Ruiz has no phone number on file. Callers go to voicemail." · **Add number** (opens the member) |
| `bad_number` | Warning: "We can't call the number on file for Ana Ruiz. Callers go to voicemail." |
| `bad_number`, typed number | Warning: "We can't call this number. Callers go to voicemail." |
| `inactive` | Warning: "This person is no longer an active member. Callers go to voicemail." |
| `no_account` | Warning: "Ana Ruiz hasn't signed in to HOA Connect. Messages go to the admins." |

An entry that is off shows "Off" and "Callers don't hear this choice."

After the rows, always: "No key pressed: takes a message for the admins". **Add a choice**; at nine it is hidden and "All nine keys are in use" shows.

**Choice sheet** ("Add a choice" / "Edit choice"):

- "Who should it ring?" Four cards: **A board seat** "Rings whoever holds the seat, even after an election." · **A person** "Rings one member or manager." · **Another number** "For a management office or vendor." · **Voicemail only** "Takes a message for the admins."
- Board seat: President, Vice president, Secretary, Treasurer, each with the current holder's name or "Nobody right now". Person: the member picker, names only.
- Another number: field "Phone number" / "If nobody answers there, their own voicemail may pick up, and the message stays with them."
- For a seat or a person: "They'll hear who the call is for and press 1 to take it. Their number is never shown to callers."
- "Name" with the live line under it: Callers hear: "For the board president, press 1." Filled in for a seat ("the board president"); for a person, left for the admin, with the hint "Try a job rather than a name, like 'the property manager'."
- "Key": 1–9. A used key says "Swaps with the property manager".
- Switch "On".
- **Save**. **Remove choice** in edit: "Remove 'the board president'?" / "Callers won't hear this choice anymore." · **Remove**.

Toasts: "Choice added", "Choice saved", "Choice removed".

### 14.6 Greeting and hours

- **Greeting**: text, 300 characters, counter from 250. Empty shows the default as its placeholder. Under it: "The menu is read right after this."
- **Quiet hours**: switch "Send calls to voicemail at set hours". On: "From" and "To" time fields, "Every day, in your community's time (Eastern)". A window past midnight adds "Ends the next morning".
- **After-hours message**, shown while quiet hours are on: text, as above.
- **Save**. Toast "Saved"; with failed prompts, the notice in §14.7.

### 14.7 Voice

- **Standard voice**: "Included. Call your number to hear it."
- The four custom voices, each with **Play** / **Stop** (one at a time).
- Custom voice off: the list is headed "Custom voice · $6 a month" / "Listen first. Your greeting and menu are recorded in the voice you pick." Choosing one asks: "Add a custom voice?" / "$6 a month is added to your subscription today. You can turn it off any time." · **Add custom voice**. It turns the add-on on, then saves the voice.
- Custom voice on: choosing one saves it ("Recording your greeting and menu…", then "Voice changed"). Below: **Turn off custom voice**: "Go back to the standard voice?" / "Your recordings are kept in case you turn it back on." · **Turn off**.
- Some prompts failed: "Some lines are using the standard voice" / "We couldn't record 2 of them. Calls still work." · **Try again**.
- Previews unavailable: "Voice previews aren't available right now."

### 14.8 Bell and email

Template `core/server/emails/voicemail.mjml`, on the model of `reminder-meeting.mjml`; the caller escapes every value. Link base: the community's usual address.

| Event | Bell and push | Email |
|---|---|---|
| Voicemail | "Voicemail from (555) 123-4567" / the first 140 characters of the transcript, or "Listen to the message." | Subject "Voicemail from (555) 123-4567". Heading "You have a voicemail". Intro for a person: "Someone called {community} and asked for {label}." For admins: "Someone left a message on the {community} phone line." Facts: From, When (community time), Length, For ({label} or "The board"). Transcript headed "What they said", with "Written out by a computer, so some words may be wrong." No transcript: "We couldn't write this one out. You can still listen to it." Button **Listen** → `/{slug}/voicemail?call=<id>` |
| 80% | "Your phone line has used 80% of this month's calls" | Subject the same. "At 100%, callers can only leave a voicemail until {1st}." Button **See your phone line** |
| 100% | "Your phone line is voicemail only until {1st}" | Subject the same. "You've used this month's calls. Callers can still leave a voicemail, and calls go through again on {1st}." Button **See your phone line** |

The 80% and 100% emails use the ordinary notification layout, not the new template.

### 14.9 Calls and voicemail

Filter: All, Voicemail. Newest first, 50 at a time, **Show more**. A row: caller, time, and:

| Outcome | Text |
|---|---|
| `answered` | "Answered · the board president · 4 min" |
| `missed` | "Missed" with the choice if one was pressed |
| `voicemail` | "Voicemail · 0:42", with a dot until heard |
| `blocked` | "Missed · monthly limit reached" |

Opening a voicemail the viewer may hear: the player, the transcript, the "written out by a computer" note, and **Call back** (a `tel:` link). `pending`: "Writing out the message…". `failed`: "We couldn't write this one out." Playing marks it heard. Player error: "We couldn't load this message." · **Try again**.

A voicemail for someone else: "For Ana Ruiz. Only they can hear it."

Empty: "No calls yet" / "Calls to your number show up here." Voicemail filter: "No voicemails".

**Voicemail page** (`/{slug}/voicemail`): title "Voicemail". The same rows, only what this person may hear, with the one in `?call=` open. A `call` they may not hear, or that is gone: "That message isn't available." Empty: "No voicemails for you" / "Messages left for you on the community phone line show up here."

### 14.10 Website and board page (PH.9)

When the line is `active`, the add-on is on and `show_on_site` is on, the public organization answer gets `phone_line_number` (E.164), read on the server in the existing batch. `LandingFooter.vue` and the contact section (`LandingContact.vue`) show it in place of `phone`; a property manager featured as the contact keeps their own number. The board page shows "Call the board: (555) 123-4567". Any other state: both as today. Nothing else about the line is public.

## 15. File ownership

A package edits only its own files. "Creates" means a later package in the list fills or extends it, never at the same time.

Order: PH.0 → **PH.1, PH.2, PH.4 together** → PH.3 alone → **PH.5, PH.6 together** → **PH.8 beside PH.6v then PH.7** → PH.9 → PH.10.

| Package | Files |
|---|---|
| **PH.1** | `scripts/create-phone-line.ts`, `package.json` (script entry), `core/types/directus.ts`, `core/shared/export/collections.ts`, the files `generate:types` and `snapshot:layout` write, `tests/shared/export-collections.test.ts` |
| **PH.2** | `core/shared/phone/`: `numbers.ts`, `menu.ts`, `audience.ts`, `twiml.ts`, `hours.ts`, `limits.ts`, `voices.ts`, `types.ts`; `tests/shared/phone/` except `addons.test.ts` |
| **PH.4** | `core/shared/billing/addons.ts`, `core/shared/phone/addons.ts`, `core/server/utils/addon-prices.ts`, `core/nuxt.config.ts`, `.env.example`, `scripts/create-stripe-addon-prices.ts`, `core/server/api/org/phone/addon.post.ts`, `core/server/api/stripe/webhook.post.ts`, `core/app/composables/useOrgStorage.ts` (`setAddon` only), `app/components/Settings/SubscriptionSettingsCard.vue`; creates `core/server/utils/phone-lifecycle.ts`; their tests |
| **PH.3** | `package.json` and the lockfile (`twilio` `^5.13.1`), `core/server/utils/twilio-master.ts`, `twilio-webhook.ts`, `phone-account.ts`, `phone-line.ts`; fills `phone-lifecycle.ts`; creates `phone-voice.ts` (`speak` answers `{ say }`, `renderLineVoice` does nothing) and `phone-notify.ts` (both functions do nothing); `scripts/reseal-connection-secrets.ts` (also reseals `phone_accounts`); their tests |
| **PH.5** | `core/server/api/org/phone/` except `addon.post.ts`, `voice-preview.post.ts`, `voice-render.post.ts`; `core/server/utils/phone-state.ts` (builds `PhoneState` and `PhoneCall`), `phone-recordings.ts`; `tests/server/phone-org-routes.test.ts` and siblings |
| **PH.6** | `core/server/api/twilio/`, `core/server/utils/phone-calls.ts` (`ensureCall`, outcome rule), `tests/server/phone-webhooks*.test.ts` |
| **PH.6v** | Fills `phone-voice.ts`; `core/server/utils/phone-media.ts`, `core/server/api/phone/audio/[fileId].get.ts`, `voice-preview.post.ts`, `voice-render.post.ts`, `core/shared/records/files.ts`, `core/server/utils/org-storage.ts`; `tests/server/phone-voice*.test.ts` and tests that list record kinds |
| **PH.7** | Fills `phone-notify.ts`; `core/server/emails/voicemail.mjml`, `core/server/api/email/preview-mjml.get.ts`, `core/shared/notifications/preferences.ts`, `core/shared/notifications/bell.ts`; their tests |
| **PH.8** | `app/pages/[slug]/admin/phone/index.vue`, `app/pages/[slug]/voicemail.vue`, `app/components/pages/PhoneLinePage.vue`, `app/components/pages/VoicemailPage.vue`, `app/components/PhoneLine/`, `core/app/composables/usePhoneLine.ts`, `core/shared/nav/registry.ts`, `app/components/pages/SettingsHubPage.vue`, nav fixtures and tests |
| **PH.9** | `core/server/api/phone/sweep.ts`, `vercel.json`, `core/shared/ops/jobs.ts`, `core/server/utils/public-org.ts`, `core/server/api/hoa/find.get.ts`, `by-slug.get.ts`, `app/components/Org/Landing/LandingFooter.vue`, `app/pages/board.vue`, `app/pages/[slug]/board.vue`, `core/shared/app/release-notes.ts`, root `package.json` version, `docs/phone-line.md` |

Shared files at a glance: `core/nuxt.config.ts` and `.env.example` are **PH.4** only, and PH.4 adds *every* name in the plan's §5 at once, Twilio and ElevenLabs included (`twilioAccountSid`, `twilioAuthToken`, `elevenlabsApiKey`, `phoneMonthlyLimitUsd`, and the eight price keys). `package.json` is PH.1, then PH.3, then PH.9, never side by side. `vercel.json` is **PH.9** only. `core/types/directus.ts` is PH.1 only.

PH.2 and PH.4 must not import the new collection types from PH.1: PH.2 declares the plain row shapes it needs in `types.ts`. PH.5 to PH.9 must not edit `core/shared/phone/`; a bug there goes back through the conductor.

A package that needs a change in someone else's file reports it and stops on that point.

## 16. Tests

Twilio, Stripe and ElevenLabs are always stubbed. Server tests use the fake Directus in `tests/server/__fixtures__/ideas-db` as `connections-routes.test.ts` does. No test or seed uses 1033 Lenox or a real number; use 555-01xx.

**PH.1** Export test passes with the four collections; `transcription`, `recording_sid`, `call_sid`, `audio` are omitted; `phone_accounts` is excluded with a reason. Dry run printed twice gives the same list and writes nothing.

**PH.2**
- Numbers: 10, 11 and formatted digits; each refused area code; 787 allowed; `formatPhone` with unknown callers.
- Targets: seat follows the term on its first and last day, and the day after; vacant; two holders; draft term ignored; inactive member; no phone; bad number; own number; no sign-in; entry off; two entries on one key.
- Audience: every row of §9.1, including a seat that changed hands and a person who left.
- TwiML: snapshot of every document in §6; a label with `<`, `&`, quotes and a control character is escaped; `&` in URLs is `&amp;`; a `number` entry has no `url`.
- Hours: inside, outside, both edges, past midnight, a daylight-saving day, start equal to end.
- Limits: 79, 80, 99, 100 and 200%; both crossing at once; a new month; a raised limit; events once a month.

**PH.4**
- On, off, demo (403), free (no Stripe call), no price (503), no subscription (409), for both keys.
- Voice without the line: 409 and no Stripe call. Line off: both items removed, voice first; line item failing leaves the line on.
- Webhook: every row of §11.4; storage and connection add-ons unchanged; a replay calls nothing.
- Not an admin: 404, and Stripe untouched.
- The subscription card calls the phone route for phone keys, the connections route for theirs, the storage route for storage, and asks before turning the line off.

**PH.3**
- Sub-account: created once; reused; a failed read throws and creates nothing; an orphan is found by name; the stored token is sealed and opens only for its community.
- Signature, against signatures made in the test: accepted with the sub-account's token and with the main token; refused with another sub-account's token, a changed field, a changed query, a missing header, an unknown account. The URL comes from `APP_URL` even when `Host` and `X-Forwarded-Host` say otherwise. An encoded query survives. Refusal is 403 with an empty `<Response/>`, and nothing secret is logged.
- Usage: 10-minute rule; triggers made once and re-made on a new limit; a Twilio failure leaves the last figures.
- Lifecycle: off writes `suspended` before calling Twilio; a Twilio failure does not throw; on within the hold restores; on after release leaves `released`.

**PH.5**
- For every route: signed out, plain member, board member who is not an admin, manager and inactive admin get 404 with nothing about the feature; an admin without the add-on gets 402 only where §10.2 says.
- No response contains any seeded member's number, a SID or a token, checked over the whole JSON.
- Buy: happy path; Twilio failure removes a new row and restores a reused one; second line 409; pending 409; taken number; not configured.
- Release: wrong `confirm`; Twilio 404 counts as done; Twilio failure changes nothing.
- Entries: swap, tenth entry, each bad target, another community's member, another community's entry id.
- Calls: an admin sees another person's voicemail as a row with `message: null`; recording and heard give 404 to that admin and work for the person; a past seat holder loses access and the new one has it.
- Recording: the address is built only from stored ids; `Range` passed through.

**PH.6**
- Each row of §6.2 and §6.3, plus: key to a seat, accepted, answered; a carrier voicemail (answered, no key, `DialCallStatus: completed`) goes to voicemail; office entry not screened; no answer; busy; failed.
- Three wrong keys; silence; `#`; a key for an entry that is off.
- Voicemail of 2 s and 3 s; hang-up during the message; transcript before completion; failed transcript.
- The same webhook twice makes one row. `answered` is never changed by a late event. The caller hanging up first still records `answered` from `leg-status`.
- Directus failing gives a spoken apology, not a 5xx. Another community's line id with a valid signature is "not in service". Every route refuses a bad signature.

**PH.6v**
- Renders on save; nothing for unchanged text; one prompt for one changed label; all for a new voice; old files deleted.
- 429 retried; one failed prompt is listed in `failed` and spoken; no key → spoken.
- `speak`: add-on off, voice `standard`, changed text, changed voice → `say`.
- `voice-render` without the add-on: 402. Preview works without it and never contains community text.
- Audio route: good; unsigned; changed id; expired; a file without the mark: 404.

**PH.7**
- A person's voicemail reaches only them; a seat's, the holder; a vacant seat's, all admins; voicemail-only, all admins.
- Delivered once when called twice. No transcript text. Transcript containing HTML is escaped in the email. Muted category respected. Demo sends no email.
- 80% and 100% messages. Bell rows open the right page.

**PH.8**
- Each state in §14.2; each reach line in §14.5; the confirms; swap hint; live "Callers hear" line; failed prompts notice; someone else's voicemail; the voicemail page with a good, a refused and no `call`.
- Nav tests and fixtures updated. `pnpm audit:all` with no baseline raised. Walked in the browser against stubbed routes at 375 px and desktop.

**PH.9**
- Sweep: day 29 kept, day 31 released; refused while suspended → reactivate, remove, suspend; each heal; stale purchase found and not found; late voicemail sent once; one community failing does not stop the next; dry run writes nothing; no secret → refused.
- Public organization: number present only when active, add-on on and shown; no other line field.
- Release notes test passes.

**PH.10** runs the full suite, typecheck, lint and build, as in the plan.

## 17. Live walk and runbook

PH.9 turns this into `docs/phone-line.md`. Peter, on a test community:

Before: Twilio account SID and token; `ELEVENLABS_API_KEY` from the account that owns the voices; `CONNECTIONS_SECRET_KEY`; `APP_URL` is the final public https address, with no redirect; test-mode prices made with `pnpm stripe:addon-prices`; in the Twilio console turn on **HTTP Basic auth for media** for the main account, then check it holds for the new sub-account. It is off by default, and until it is on, anyone with a recording's address can play it.

1. Buy a number and call it. **Note which token signed the request** (server log); PH.10 removes the other.
2. Press a seat; answer; press 1; talk; hang up from the caller's side, then again from the person's side. Both show "Answered" with a length.
3. Let it ring out; decline it; switch the phone off. Each time the caller must reach the *community's* voicemail, never the carrier's.
4. Leave a message; check the bell, the email, the transcript, and playback by the right person and by an admin who is not that person.
5. Call with caller ID hidden.
6. Wrong keys, silence, quiet hours.
7. Set `monthly_limit_usd` very low, wait for the sweep, and call: voicemail only. Note whether `usage-trigger` was accepted or refused (403).
8. Turn the custom voice on, off and on.
9. Turn the line off and call; turn it back on and call. Then release the number.

## 18. Twilio facts and what they leave open

Read on 2026-12-16: [webhook security](https://www.twilio.com/docs/usage/webhooks/webhooks-security), [sub-accounts](https://www.twilio.com/docs/iam/api/subaccounts), [Dial](https://www.twilio.com/docs/voice/twiml/dial), [Number](https://www.twilio.com/docs/voice/twiml/number), [Gather](https://www.twilio.com/docs/voice/twiml/gather), [Record](https://www.twilio.com/docs/voice/twiml/record), [Reject](https://www.twilio.com/docs/voice/twiml/reject), [usage triggers](https://www.twilio.com/docs/usage/api/usage-trigger).

Relied on: a suspended sub-account takes no calls, keeps its numbers and is still billed for them; the main account's credentials can act on a sub-account's numbers and recordings; `<Number url>` runs after the person answers and before the two are connected, and allows Say, Play, Gather, Pause and Hangup; with `answerOnBridge` the caller keeps hearing ringing meanwhile; transcription covers recordings over 2 s and under 120 s, in American English; a webhook has 15 s; `<Reject>` is free when it is the first verb.

Not stated in the docs, and how this spec stays safe:

| Not documented | Handled by |
|---|---|
| Which token signs a sub-account's webhooks | Either is accepted (§7) |
| Whether usage triggers are signed | Refused if not; the sweep does the work (§12) |
| `DialCallStatus` after a screened hang-up | Not used; `accepted_at` decides (§6.6) |
| Whether the Dial action runs when the caller hangs up | `leg-status` records it too (§6.7) |
| Whether a number can be released while suspended | The sweep reactivates if refused (§11.5) |
| What a caller hears from a suspended account | Our own line covers the gap until Twilio suspends (§8) |
| Whether a new Twilio account needs a customer profile to buy numbers | `provider` error with the code logged; runbook item |

PH.5 checked the error codes of §10.4: 21422 is a number that is no longer available; 21452 is an area code with no numbers, so it is `provider`, like any unrecognised code.
