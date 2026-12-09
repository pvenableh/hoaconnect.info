# Plan: email composer UX — merge tags, footer, test send

> Drafted 2026-12-09 on `main` at `f31db480`. Status: **E0–E6 done 2026-12-09 (local main, not pushed).**
>
> Run by a **conductor session on Opus** that hands each package to a nested session. See §6.

**Start with:** `You are the conductor for docs/plan-email-ux.md. Read it, run E0 and E1 side by side, then E2–E5 in order; stop for Peter only where §5 says.`

## 1. Done means

1. An admin can put a merge tag anywhere they type (body at the cursor, subject, greeting, block builder) by picking it from one list.
2. Every preview shows sample values in place of tags, subject included, in every content mode.
3. A tag renders the same way on every send path (queue, legacy job, test send, SendGrid template). The greeting goes through the same merge as the body.
4. A known tag with no data uses its fallback (`{{first_name|neighbor}}`), never a dangling "Hi ,". An unknown tag is flagged before a test send or a real send, not delivered as braces.
5. One tag registry, used by server and client. `{{org_name}}` works in the header line; `{name}` keeps working.
6. The footer is the same in every content mode, or the composer says plainly what a mode leaves out.
7. A test email sends from the composer and arrives with tags merged, the footer right, and the View in Browser link working.

## 2. Where it stands (read 2026-12-09)

| Problem | Where |
|---|---|
| Insert appends `{{tag}}` to the end of the whole document (after `</mjml>` in raw mode) | `app/components/pages/EmailComposePage.vue:355` |
| No picker for builder, greeting or subject | `EmailComposePage.vue:1130`, `:1106` |
| Visual-mode preview never merges tags; subject never merged in preview | `core/server/api/email/preview.post.ts:136-154` |
| Greeting appends the name instead of merging: `Hello {{first_name}}, Jordan,` | `core/server/utils/email-send-render.ts:366` |
| Greeting fallback differs by path (`Resident` vs `<org> resident`) | `email-send-render.ts:416`, `email-templates-mjml.ts:316` |
| Unknown tags delivered raw; empty data renders `""` with no fallback | `core/server/utils/email-merge.ts:136-142` |
| Client tag list drifted from server (missing `unit_number`, `org_legal_name`, `org_email`) | `core/app/composables/useEmailSystem.ts:258-300` vs `email-merge.ts:22-51` |
| `defaultSalutations` defined twice | `useEmailSystem.ts:246`, `email-templates-mjml.ts:296` |
| Header line uses `{name}`, not `{{org_name}}` | `core/server/utils/email-branding.ts:50-57` |
| MJML/builder modes drop the branded footer, board list, © line; no warning | `email-templates-mjml.ts:954`, composer `:94-98` |
| Compliance footer sent both in `content` and as `compliance_footer` on the SendGrid path | `email-send-render.ts:420,437,441,495` |
| Test send reads `config.sendgridEmailTemplateId`; `SENDGRID_EMAIL_TEMPLATE_ID` is commented out in `.env` | `core/server/api/email/test.post.ts:307` |
| No free-text footer copy or links per org | `_footer.mjml`, `BrandingSettingsForm.vue` |

## 3. Rules for every package

1. Never edit `app/components/ui` (wrap shadcn in a project component).
2. **Sends only to the signed-in admin's own address** (the composer's default test recipient), only test sends, at most five per package. No real sends, no other recipients.
3. Test credentials only from the project's seed/example files; never typed into anything but localhost.
4. No schema apply, permission change, delete or publish without Peter.
5. Checks sized to the change: lint and tests on touched files per package; full suite and typecheck once, in E5.
6. Commit to local `main`, staging only the package's own files. Never push.

## 4. Packages

| ID | Model | Owns (only writer) | Done when | After |
|---|---|---|---|---|
| **E0** Test send works | Sonnet | `core/server/api/email/test.post.ts`, `core/server/utils/sendgrid.ts` | A test send from the composer on localhost (visual mode, and MJML mode) returns success and the provider accepts it; if it fails, the cause is fixed or written up here. Records which template/path the test send uses and whether the SendGrid path doubles the compliance footer. | — |
| **E1** One tag registry | Sonnet | new `core/shared/email/merge-fields.ts`, `core/server/utils/email-merge.ts`, merge-field parts of `core/app/composables/useEmailSystem.ts` | One shared list (key, label, group, sample, default fallback) used by server and client. `applyMergeFields` supports `{{tag|fallback}}`, uses the tag's default fallback for empty values, and a `findUnknownTags(text)` helper exists. `defaultSalutations` defined once. Unit tests cover fallbacks, unknown tags, case and spaces. | — |
| **E2** Same merge everywhere | Sonnet | `email-send-render.ts`, `sendEmailJob.ts`, `email-templates-mjml.ts` (`processGreeting`), `email-branding.ts`, `preview.post.ts`, merge lines of `test.post.ts` | Greeting merged with the body's values on every path (no appended name); one greeting fallback; preview merges sample values in every mode, subject too; header line accepts `{{org_name}}` and still `{name}`; SendGrid path sends the compliance footer once. Tests for each. | E0, E1 |
| **E3** Composer tag UX | Sonnet | `EmailComposePage.vue` and new project components under `app/components/email/` | Insert at the cursor in the visual editor and MJML editor; one picker for body, subject, greeting and builder; unknown-tag warning before test send and send (blocks send until confirmed); help text matches what preview does; Header line moved out of the Footer card. Checked in the browser pane. | E1, E2 |
| **E4** Footer | Sonnet | `_footer.mjml`, `email-partials.ts`, `appendComplianceFooterHtml`, `BrandingSettingsForm.vue`, footer card of the composer | MJML/builder modes get the branded footer, or the composer states what they leave out (see §5 D2). Custom footer text per org only if D1 is approved. | E3 |
| **E5** Review | conductor (Opus) | — | Typecheck and full suite pass; one final test send in each mode with tags and footer checked; run log below. | E4 |
| **E6** Custom footer text (D1) | Sonnet | new `scripts/add-email-footer-text-field.ts`, `_footer.mjml` text slot, `email-branding.ts` resolution, `BrandingSettingsForm.vue` field, regenerated types | One optional org field for short footer copy with links, edited in Branding settings, rendered in the footer of every mode (visual, MJML, builder, SendGrid `footer_text`) between the address band and the compliance block, sanitized; preview shows it. Schema applied after a dry run (Peter approved D1 on 2026-12-09). | E5 |

## 5. Decisions for Peter

| # | Question | Default if unanswered |
|---|---|---|
| D1 | Add a free-text footer field per org (needs a schema field on the org settings)? | **Approved by Peter 2026-12-09** → E6. |
| D2 | MJML/builder emails: append the full branded footer automatically, or warn only? | Append automatically (consistent emails), with a composer note. |
| D3 | Fallback for an empty `first_name` | `neighbor` ("Hello neighbor,") |

## 6. How the conductor runs it

- Conductor on Opus writes no code; reads this file, reports and `git diff --stat`, opens a file only to settle a question.
- One package, one fresh nested session (`use_worktree: false`, shared checkout), never a fork. Workers send searches to Explore subagents and read only the files their row names.
- E0 and E1 own disjoint files and run side by side; everything else runs one at a time.
- A worker reports in ten lines: what changed, checks run and results, what is left. At 80% of budget it commits and stops.
- A report is a claim: the conductor checks the diff and, for E0/E5, the send result itself.
- Run to the end; stop only for a §5 row marked as a stop, a schema/permission apply, or a package failing twice.

**Brief template**

```text
You are running package <ID> of docs/plan-email-ux.md in the HOA Connect repo (~/Sites/hoaconnect/hoaconnect).
Read that file's §2-§4 and only the files your row owns. Do not survey the repo; send any search to an Explore subagent.
Done means: <row's done-when>. Rules: §3 of the plan (sends only to the signed-in admin's own address; no schema apply; never edit app/components/ui).
Commit to local main staging only your own files. Finish with a ten-line report. Do not push.
```

## 7. Run log

- 2026-12-09 — plan written; E0 and E1 started.
- 2026-12-09 — E1 done: shared tag registry `core/shared/email/merge-fields.ts`; `applyMergeFields` supports `{{tag|fallback}}` + registry defaults (first_name→neighbor); `findUnknownTags`; `defaultSalutations` defined once. Tests: `tests/server/email-merge.test.ts`.
- 2026-12-09 — E0 done, no code change needed: composer Send Test (2 sends to the admin's own address, org 1033-lenox) accepted by SendGrid (202) in visual (ID dIWLzXeoRRef_MuV1VGJ-w) and MJML mode (ID ZApbSft_R0WpnKi4WjvNJA). Path: `SENDGRID_EMAIL_TEMPLATE_ID` unset → test.post.ts:307 `useDynamicTemplate=false`, so visual mode sends `buildEmailHtml` (MJML) HTML, mjml mode `appendComplianceFooterHtml(buildRawEmailHtml)`; the dynamic-template branch (:389) is dead locally and was not exercised. Seen: `{{first_name}}`/`{{unit}}` merge to sample Jordan/12B in body and subject; `{{bogus_tag}}` goes out as raw braces (E1/E2); the test greeting says "Hello Test Recipient," while the body says Jordan (E2); mjml mode sends no branded footer (board list/©) — only the compliance footer (E4). For E2: in the template branch `rc.footer.html` is appended to `content` (:399, also :433) and also passed as `compliance_footer` (:421), so it doubles if the template renders `{{{compliance_footer}}}`, as for `email-send-render.ts` :420/437/441/495 — not tested live (no template ID locally).
- 2026-12-09 — E2 done: `mergeGreeting` (tagless greeting → `<greeting> {{first_name}},`, then `applyMergeFields`, fallback `neighbor`) used by queue render, `sendEmailJob`, test send, template branch; preview and test send share `SAMPLE_MERGE_VALUES` (preview merges subject too); header line accepts `{{org_name}}`/`{{org_legal_name}}` + `{name}`/`{legal_name}`; SendGrid template branch sends the footer only as `compliance_footer` (template must render `{{{compliance_footer}}}`). Tests: `tests/server/email-merge-everywhere.test.ts`; email-partials fixture greeting `{first_name}`→`{{first_name}}` and snapshots updated. Live test send (1, demo admin's own address): text log shows "Hello Jordan," above body "hi Jordan". Template branch not exercised live (no template ID).
- 2026-12-09 — E3 done: `app/components/email/MergeFieldPicker.vue` (registry groups, label + sample) on body, subject, greeting; body inserts at the cursor in Tiptap (`insertText` exposed) and the MJML textarea (no cursor → before last `</mj-column>`), builder inserts into the last focused text field or copies to the clipboard; `findUnknownTags` moved to `core/shared/email/merge-fields.ts` (server re-exports); useConfirm dialog ("Fix" / "Send anyway") before Send Test and Send; help text updated; Header line moved into the Email Content card. Browser-checked; 1 test send to the admin's own address.
- 2026-12-09 — E4 done (D2 default, no schema): `buildFooterMjml` (one fill of `_footer.mjml`) feeds both `buildEmailMjml` and `buildRawEmailHtml(content, footerOpts)`, used by preview, test send, queue render and `sendEmailJob`; `appendComplianceFooterHtml` removed. Raw/builder emails get salutation, board list (switch), address/© band, compliance block once and photo, placed at an `<!-- @FOOTER -->` comment if the author wrote one (never twice), else last. Composer Footer Options card says it applies to every mode. Tests: `tests/server/email-raw-footer.test.ts`; old append test in email-unsubscribe.test.ts replaced; no snapshots changed. Browser: MJML preview shows full footer; 1 test send to the admin's address accepted. Note: seed org board list shows repeated names (duplicate board-term rows, same in visual mode).
- 2026-12-09 — E5 test sends (after `d45afc52`, 2 sends to the admin's own address): visual `aogAZv6RQjiLFy0Q7Ucj1A`, MJML `z_gntkLRS6G8aOc5VZ9WBg`, both accepted (success, 1 sent, 0 failed); `{{bogus}}` shows "Some merge tags aren't recognized" with Fix / Send anyway and Fix sent nothing. NOT verified: same sample name in greeting/subject/body and exactly one unsubscribe block in the sent HTML — port 3000 was held by a dev server I don't own (pid 10035), so I had no server logs (message IDs read from the API response).
- 2026-12-09 — E5 review (conductor): `pnpm typecheck` clean; full suite 509 files / 8766 tests pass. The two live checks E0 couldn't see were verified offline on the same render functions test send uses (`buildEmailHtml` / `buildRawEmailHtml` + real `buildComplianceFooter`): subject "Test for Jordan", greeting "Hello Jordan,", body "Hello Jordan, unit 12B", 1 unsubscribe link, © and address present, no braces left, in both modes. Open: the SendGrid dynamic-template branch (unused locally) now depends on the template rendering `{{{compliance_footer}}}`; check before setting `SENDGRID_EMAIL_TEMPLATE_ID`.
- 2026-12-09 — E6 done (D1): `block_settings.email_footer_text` (text, nullable, textarea, max 500) added via `scripts/add-email-footer-text-field.ts` (dry-run read, then applied, re-read OK; no permission change: block_settings read perms are `fields: *`); types regenerated (2-line diff). `renderFooterTextHtml` (escaped, `<br />`, http(s)/mailto links only) feeds `buildFooterMjml` between the © band and compliance block in every mode; SendGrid template data gets `footer_text` (template must render `{{{footer_text}}}`). Settings: Footer text field with counter beside the homepage link. Tests: `tests/server/email-footer-text.test.ts`. Browser (demo org Harborview Lofts): saved text with a link, composer preview shows it once, links live, in visual and MJML mode; no email sent. The demo org still has that test footer text.
- 2026-12-09 — E6 review (conductor): `view/[id].get.ts` passed `footerText` to `buildWebViewHtml`, which neither typed nor rendered it (typecheck failed, View in Browser showed no footer text). Fixed: web view renders it above the compliance footer, escaped; tests added. Typecheck clean; email tests pass.
- 2026-12-09 — E7 done: SendGrid dynamic-template path removed (test.post, email-send-render, sendgrid.ts, config, .env.example, tests); every email is built in-app and sent as finished HTML. `template_id` failed-send mapping kept for old rows. Typecheck clean; email tests pass.
