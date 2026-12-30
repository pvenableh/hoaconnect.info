# RUNLOG-H5: send confidence

2026-12-30. Nothing was sent, pushed or merged. No schema change (`builder_canvas` is still not applied), and no send queue file was edited.

## Built

- **Merge fallbacks.** `{{tag|fallback}}` already worked here. New: quotes around the fallback are optional (`{{unit|"your home"}}`), a value of only spaces counts as blank, and `{{tag|""}}` means "print nothing". Other existing tags give the same output.
- **Dry run.** `POST /api/org/communications/send-check` resolves the audience on the server with the scheduled send's own resolver. It returns who is skipped and why, the people each bare tag is blank for, tags that print as written, a missing mailing address, and whether the email already went out. It only reads.
- **Send dialog** (`Communications/SendCheckSheet.vue`), on the desk and for designed emails on a phone. It shows the checklist, and people can be left out one by one. Blocks stop Send, warnings need a tick, and if the check can't be read Send stays off. Send then uses the ids the server resolved. With someone left out, the email is stored as a `custom` list. A public email can't leave anyone out, because the server refuses that.
- `preflight.ts` (with its test) and `send-outcome.ts` are copied from Earnest, reformatted only.
- **Tracking:** `withTracking` in `sendgrid.ts`, see below.

## Could Send be pressed again?

- **While a send was running:** no. `useSaving` already ignored a second press.
- **After a lost answer or a 5xx:** yes, Send came back, and `send.post.ts` accepts an email whose status is `sent`. The same gap existed for a moment after a successful send, before the page changed.
- **Now:** `useSendOnce` keeps Send, Schedule and Save Draft off after a success or an unclear failure, and an unclear failure links to the email's own page. A 4xx sent nothing, so Send comes back. This covers the composer and the Quick notice.

## Tracking: every caller

`sendOrganizationEmail` applies `withTracking` only when the message carries `customArgs.email_id`, which is a `hoa_emails` row. That reaches the queue's mail without editing a queue file.

| Caller | Tracked |
| --- | --- |
| `email-send-tick.ts` deliver (all queued mail: composer, Quick notice, scheduled, recurring, retry and resend, CC/BCC copies, launch letter), essential included | yes |
| `send.post.ts` synchronous path and its CC/BCC copies (before the queue schema) | yes |
| `sendEmailJob.ts` (old scheduled path) | yes |
| `test.post.ts` (test sends, two calls) | no |
| `launch-kit/[id]/preview-email.post.ts` | no |
| `account-email.ts` (account mail such as invitations and welcome) | no |
| `transactional-email.ts` (`notify`, reminders, project notices, meeting papers, statements, pay-link receipts and resends, export ready) | no |
| `sendEmail`: `support.ts`, `platform-notify.ts`, `inquiry-routing.ts`, `public-inquiry`, `request-join`, `approve-join-request` | no |
| `sendBulkEmail` (no caller found in `core`, `server`, `app` or `scripts`) | no |
| `scripts/billing-worker.ts`, `scripts/notification-digest-worker.ts` (call SendGrid directly) | no |

## Skipped, and why

- **The checklist in the Quick notice:** it keeps its plain confirm, since H6 checks that notices did not change. It only gained the send-once lock.
- **The checklist on Schedule:** Schedule is unchanged, CC/BCC included.
- **Address checks and preview text:** HOA Connect has neither, so those checks do not run.
- **"No test sent"** is asked only for an email started in this sitting; nothing stores it for an older draft.
- **A server-side refusal to re-send a `sent` email:** it belongs in `send.post.ts`, which H5 does not name. The dialog blocks it from a fresh read, but two tabs that both passed the check could still send twice, one after the other.

## Verified

- Vitest on the changed files and the email routes and queue around them. The existing HTML fixtures are unchanged; `merge-blank.html` and `merge-filled.html` are new. `email-compose-phone.test.ts` proves a second press cannot send twice: during a send, after a success, after a lost answer, and past the button.
- ESLint is clean on changed files; the 34 repo audits pass in the commit hook. Prettier also reformatted some untouched lines of `NoticeComposer.vue`.
- **Failing, not from H5:** 7 tests in `tests/components/email-detail.test.ts`. The page reads `activityData.failed.noResult`, which the test's activity data does not have. H5 changed neither the page nor the test; it looks like H4's.
- **Not verified:** no typecheck, no browser run, and `send-check` has not run against a real Directus.

## Found, left alone

- Large-send CC/BCC copies are merged with no values, so `{{org_name}}` and the like are blank in them.
- A tag in the sign-off is never merged. The checklist now flags it.
- In "Select specific members", people picked before the filter was narrowed are still sent to, though the button's count leaves them out. The dialog shows the true number.

## Questions for Peter

1. May `send.post.ts` refuse an email that is already `sent`? That closes the two-tab gap.
2. Click tracking passes the launch letter's private pay links, and the footer's unsubscribe link, through SendGrid. Is that fine, or should those links be left alone? H6 should confirm that unsubscribe still works.
3. Meeting papers, reminders and statements go out as transactional mail and stay untracked. Is that right?

## Follow-ups after Peter's answers (2026-12-30)

1. **Send once, on the server (yes).** `send.post.ts` now refuses an email whose status is `sent`: 409, code `already_sent`, "This email has already been sent.", before any write. The snapshot lease also refuses a `sent` email (`send_in_progress`), so two tabs that both read `draft` cannot both send. `send-outcome.ts` gained `isAlreadySent`; `useSendOnce` locks as `sent` (not `unclear`) on it. Tests: `email-send-enqueue`, `email-send-outcome`, `useSendOnce`.
2. **Click tracking on private pay links and unsubscribe links (ok).** Accepted; nothing changed. H6 should still confirm unsubscribe works through SendGrid's link.
3. **Meeting papers, reminders and statements are now tracked.** `sendOrganizationEmail` takes `track: true` (opt-in, default off); `sendBrandedTransactionalEmail` and `NotifyEmail` pass it through. Set only at: `meeting-paper-send.ts` (papers), `reminders.ts` `sendReminder` (the email twin of every reminder), `statements/send.post.ts`. `sendEmail`, `sendBulkEmail`, account mail, invitations, resets, pay-link receipts and resends, project notices and export-ready stay untracked. No send-queue file touched. Tests: `sendgrid-tracking`, `meeting-paper-send`, `send-reminder`, `statements-send`.
- Prettier was not run on these files this time: it reformatted untouched lines and tripped the detached-promises audit.
