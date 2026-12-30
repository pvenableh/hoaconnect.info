# RUNLOG-H6: proof on a test community

2026-12-30, on Payments Test HOA, local dev server against the live Directus, signed in as the seeded test admin. No app code was changed.

**Result: the send path holds. The proof is not complete: unsubscribe and pay links through click tracking were not checked, no click event was seen, and the recipient timeline is broken.**

## Who got mail

- 6 members before, 7 after: one test member row was added for the second authorised address (active, email only, no user, no invitation).
- 5 emails left the app, all to the two authorised addresses: 1 test send (one address), 2 for the composed email, 2 for the quick notice. The recipient rows and SendGrid events name nobody else.
- The five fake members got nothing. The org has no default CC/BCC list; every email's `cc` and `bcc` were empty. The dry run gave exactly the two people before each audience send.
- The worktree's `.env` had `OUTBOUND_EMAIL_ONLY_TO` set to one address. It was widened to the two authorised addresses for this run, then restored.

## Steps

| Step | Seen | Result |
| --- | --- | --- |
| Create from blank | Sheet, blank, Builder; two blocks added | Pass |
| Edit, undo, redo | Add block and link edit undone and redone one step at a time | Pass, but see bugs 2 and 4 |
| Autosave | Draft id appears in the address; pill says Saved; blocks stored in `builder_canvas` | Pass, but see bug 4 |
| Reopen a builder draft | Opens as 2 blocks, audience kept (2 selected) | Pass, but see bug 3 |
| Save as template, start from it | Saved; opens as 2 blocks; audience starts at All members | Pass |
| Copy (duplicate) | "Copied to a new draft", 2 blocks, same two people, Essential kept | Pass |
| Preflight, Community | Blocked: no mailing address. Warnings: `{{unit}}` blank for 2 of 2, no test yet. Send off | Pass |
| Test send | Accepted and delivered; the test warning then went away | Pass |
| Preflight, Essential | Only the blank-field warning; Send stays off until ticked | Pass |
| Send to two | "Email sent to 2 recipients" | Pass |
| Second Send press | Three quick presses made one POST and two recipient rows. A replayed POST got 409 `already_sent` | Pass |
| Merge values | Stored values have no unit for either person and no first name for one. Those values through `applyMergeFields`: name or "neighbor", `[]` for the blank, "your home" for the fallback | Pass on the merge code; the inbox copy was not read |
| Events | Processed, delivered and open arrived for both, on both emails. Some opens came within a minute, so may be automatic | Pass; no click seen |
| Detail page | 2 recipients, 2 delivered, 2 opened (estimate), nothing reported back for 0 people | Pass |
| Status filter, search | Delivered (2); search narrows to one, and to none | Pass |
| Recipient timeline | Stays on "Loading..."; the API answers 200 with 3 events | **Fail**, bug 1 |
| Activity page | 386 events; 2 delivered, 2 opened, 1 clicked (older mail), 4 bounced (older mail), 0 no result yet | Pass |
| Quick notice | New notice is Community, so refused with the mailing-address sentence and kept as a draft. Marked Essential in the composer and reopened as a notice, it sent to 2 behind the plain confirm; opens tracked | Pass |
| Recurring schedule | Weekly, saved with next run and time zone, right audience; then unscheduled (draft, no date, no repeat) | Saved correctly; not fired |

Screenshot, names masked: `docs/email-h6/detail-page.jpg`.

## Bugs found, not fixed

1. **Recipient timeline never loads.** `EmailDetailPage.vue` `openTimeline` compares `timelineRow.value === row`. `timelineRow` is a deep `ref`, so it holds a proxy and the comparison is false. Likely fix: `shallowRef`. Cause read from the code.
2. **The editor remounts mid-edit.** Seen several times: block panels close and undo history is lost. It coincides with a session refresh, which runs on return to the tab. Likely cause: the page's `v-if="isLoading"` takes the editor down. To test the rest, the tab's visibility event was silenced in the page.
3. **Member checkboxes look unticked** when a draft reopens or the editor remounts, though the people are selected. `EmailComposePage.vue` passes `:checked`; the reka checkbox takes `modelValue`. Ticking someone who looks unticked removes them.
4. **A quick edit to two fields of one block loses the first.** A heading edit was lost when the body was typed straight after. `VariableEditor.vue` shares one 250 ms debounce across all fields.

Smaller: the plain-text part and the detail page's preview run a heading into the paragraph after it; the test-send box puts the signed-in user's own address back after a remount.

## Not checked

- **The unsubscribe link.** Only Community mail carries it, and this community has no street address, so Community mail is refused. The address was not added: it is an org setting outside the go-ahead.
- **Tracked links and their redirects.** They exist only in the delivered copies, and the inboxes were not opened. No pay link was sent; the first email has a button to the payments page and a link to the plain unsubscribe page. Read directly on the live site: `/unsubscribe` answers 200, its http address and the one-click address redirect with the token kept (made-up token), and the payments page redirects to sign-in.
- **A scheduled send firing.** It would have passed the 6-email limit, and the deployed site's cron would send it, not this branch.
- "No result yet" above zero, and phone layouts.

## Left in the test community

The new member row, two sent emails, one draft ("Copy of H6 proof one") and one template ("H6 proof one"). Nothing is scheduled.

## Questions for Peter

1. May the test community get a street address, so a Community email can prove unsubscribe?
2. Please click both links in "H6 proof one" to prove a tracked click.

## Addendum 2026-12-30: Community send with the unsubscribe link

Peter authorised, in chat: a fake street address on `payments-test`, and one Community email to the two authorised addresses.

- **Org setting changed (the only one).** `hoa_organizations` (Payments Test HOA): `street_address` null -> `1 Test Street`, `zip` null -> `33139` (city Miami Beach and state FL were already set). The check (`orgMailingAddress`) needs a street plus a city or zip. Reverting means setting both back to null.
- **Send.** "H6 community proof two", class Community, custom audience of the two authorised members (checked by member id in the send dialog: exactly two, nobody skipped). CC and BCC empty. One Send press, no schedule. Status `sent`, 2 recipient rows, both `sent`. The five test-*@ members got nothing.
- **Guard.** `OUTBOUND_EMAIL_ONLY_TO` in this worktree's `.env` widened to the two addresses for the send, then restored to the original single address (checked in the file after). The dev server started for this was stopped.
- **Read-only checks (no link opened or clicked).**
  - Both members hold a valid 32-character unsubscribe token. The send path reads it live per recipient and builds the footer link `/unsubscribe?token=...&e=<email id>`, plus a List-Unsubscribe header.
  - Tracking: the send carries the email id, so click and open tracking are switched on for the message (`withTracking`). The rewrite itself happens at SendGrid and shows only in the delivered copy; not seen from here.
  - The link's host is `APP_URL`, which is the live site. Live site, made-up token: `/unsubscribe?token=...` renders the "invalid link" state, not the no-token page. A real token therefore lands on the signed page (the bare link is what shows "doesn't say whose subscription").
  - The body has a link to https://example.com/h6-link for click tracking.
- **For Peter:** open "H6 community proof two" in either inbox. Click the example.com link in the body (tracked click), then the unsubscribe link in the footer. It should open a page naming the community and asking to confirm. Do not confirm unless you want to opt that member out.
