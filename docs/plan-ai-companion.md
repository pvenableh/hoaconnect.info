# Plan — Assistant companion: the assistant remembers, learns and follows through, as Earnest's does

> Drafted 2026-12-16 on `main` at `96080f94`. Status: **done 2026-12-17 on local main, not pushed; walk notes and open items under Progress**.
> Ported from Earnest (`~/Sites/earnest/earnest`), cut down to what an HOA board needs.
> Run by its own conductor, from `main`, one package per commit, one nested session per package.
> Models: Sonnet builds; Opus conducts and reviews; Haiku for doc and mechanical work. **No Fable.**
> Mockup of how this is sold: `docs/marketing-mockup-well-run-building.html` (the three items tagged "Planned" there are C5, C6 and C7 below).

**Start with:** `You are the conductor for docs/plan-ai-companion.md. Read that file, then run C1 to C12 in order, each in its own nested session, on local main, never pushing.`

## 0. What it is

HOA Connect's assistant already answers from the community's records, proposes actions as cards, and waits for a person to approve them. What it does not do is behave like someone who has worked with this board before. Every conversation starts from nothing, a skipped card teaches it nothing, and it sits in the account menu until someone goes looking.

This plan adds the parts that make Earnest's assistant feel like a colleague:

1. **It remembers**, and shows a receipt every time, with Undo.
2. **It learns from decisions.** A skipped or edited card changes what it proposes next time.
3. **It is honest about cost.** A mark on every control that spends credits, and a mark where something that looks like AI is free.
4. **It is where the work is.** A mark beside each page title that shows what is waiting there, and one "Waiting for you" list.
5. **It follows through.** After a Yes it offers the one next step, or says it is done.
6. **It has a manner.** A greeting on Home, a setting for how it talks, and it can read a reply aloud.

This suits HOAs for one reason above the rest: **boards turn over.** What a president learned about the building in three years leaves with them. A memory that belongs to the board, not the person, stays.

## 1. What comes from Earnest, and what does not

Workers read the Earnest files named here. The conductor does not.

| Part | Earnest files to model on | Taken | Not taken |
|---|---|---|---|
| Memory | `server/utils/llm/memory.ts` (pure rules), `server/utils/ai-memory.ts`, `server/utils/thread-memory.ts`, `server/api/ai/memories/*`, `app/components/AI/MemoryReceipt.vue`, `app/components/Account/EarnestMemoryReview.vue`, `scripts/add-ai-memories-collection.ts`; tools `REMEMBER_TOOL` / `FORGET_TOOL` in `server/utils/llm/tools.ts:1528-1596` | The collection, the pure rules (`pickForBlock`, `canForget`, `looksLikeSecret`), remember and forget tools, receipts with Undo and a scope switch, the review page, forget keeps the row | The `market` kind and "Saved for review — from the web" (no web search here). The block frozen per thread (needs `thread-replay.ts`; see §3.6) |
| Background learning | `server/utils/ai-memory-learn.ts`, `server/api/cron/memory-quiet-threads.ts`, `memory-nightly.ts`, `server/utils/llm/batch.ts`, `shared/ai-background.ts`, `server/utils/ai-background-guard.ts`, `scripts/add-ai-background-fields.ts` | Quiet-thread recap, the nightly pass, the org switch and daily ceiling, Message Batches | The external BullMQ jobs (`jobs/enqueue.post.ts`) |
| Lessons | `shared/ai-actions/feedback.ts` (`SKIP_REASONS`, `diffPayload`), `server/api/ai/actions/[id]/feedback.post.ts`, `scripts/setup-ai-action-feedback.ts`, `app/components/AI/ActionCard.vue:208-235, 1311-1324`, `renderProfileBlock` in `server/utils/person-profile.ts` | The "Why?" chips after Skip, the edit diff, `ai_actions.feedback`, a lessons block in the turn | The nightly Sonnet rebuild and the style profile (how the person writes). Lessons here are computed by rule, with no model (§3.3) |
| Cost marks | `app/components/AiSpendMark.vue`, `AiFreeMark.vue`, `server/utils/ai-thread-spend.ts`, `server/utils/ai-budget-notice.ts` | Both marks and their rule, the long-conversation line, the 80% notice | Earnest's credit ledger. HOA Connect's own wallet stays (`core/server/utils/ai-wallet.ts`) |
| Summon and Waiting | `app/components/Director/Summon.vue`, `app/components/Earnest/WaitingChip.vue`, `app/composables/useAiPendingActions.ts`, `app/components/AiActivityList.vue` | The mark, its two states, the single waiting list | Earnest's Column, Composer and Thread. HOA Connect keeps `AiAssistantPanel.vue` |
| Follow-through | `shared/follow-through.ts`, the chain rules in `docs/assistant-mode-plan.md` l.110-116 | "Every Yes ends with the next offer, or says it is finished." One next step, as a sentence | The Assisted and Manual modes |
| Letter card | `shared/email-letter.ts`, `app/components/AI/ActionCard.vue:283-340, 770-812`, `shared/reply-copy.ts` | An outbound card laid out as a letter, with Copy | "Open in my mail app", and Send from the card (§3.1) |
| Greeting | `server/utils/greeting-templates.ts` | Rotating template openers built from real counts, no model | The Haiku greeting (`greeting.get.ts`) |
| Manner | `WARMTH_MODIFIER` and `CONCISE_MODIFIER` in `server/utils/llm/personas.ts`, `app/composables/useEarnestControls.ts` | Two dials: warmth and length | Personas. One charter stays (`core/server/utils/llm/voice.ts`) |
| Voice | `app/composables/useSpeechOutput.ts`, `useSpeechInput.ts`, the speech-text helper and its tests | Read aloud and dictation on the device | The hosted voice (`/api/ai/speech`), the `<say>` block, hands-free and the wake word |

## 2. Where HOA Connect is today

| Finding | Evidence |
|---|---|
| The chat turn has one tool round and a cached org prefix shared across people | `core/server/api/ai/chat.post.ts` 341-367 (system assembly), 385-456 (tool round) |
| Tools attach only on action verbs, and every question goes through guided search first | `core/shared/ai/route.ts:125` `routeQuestion`; `docs/plan-ai-access.md` decision 13 |
| No memory store | No `ai_memor*` collection, type or route. History is `ai_conversations` and `ai_messages`, 30 turns, clipped |
| Reject records no reason | `decideAiAction`, `core/server/utils/ai-actions.ts:563` writes only `status` and `approved_by` |
| Cost is shown only after the fact | "From your records · no credits used" at `app/components/ai/AiAssistantPanel.vue:529` and `AskTheHoa.vue:187` |
| The waiting count is org-wide and lives in the account menu | `GET /api/ai/actions/pending-count`, read in `app/components/App/Nav.vue:171-186`, shown in `App/AccountMenuBody.vue:110-120` |
| `Director/TrustBar.vue` is mounted nowhere | Only referenced by itself and a comment in `Director/Layer.vue` |
| The panel's empty state is a fixed "How can I help?" | `AiAssistantPanel.vue:465-468` |
| One fixed voice charter, no setting | `core/server/utils/llm/voice.ts`, composed in `core/server/utils/anthropic.ts:50,71` |
| The trust dial is per community, 0 to 3; outbound actions always wait | `core/shared/ai/actions.ts`; `hoa_organizations.ai_autonomy_tier` |
| Per-person state has a home | `directus_users.app_prefs` via `core/server/api/user/app-prefs.{get,patch}.ts` |
| Page headers are registered in one place | `App/PageHeader.vue` teleports into `App/HeaderOutlet.vue`, mounted at `app/layouts/auth.vue:243` |

## 3. Product rules

### 3.1 What does not change
- Outbound actions (`send_email`, `post_announcement`, `notify_board`) only ever create a draft that a person sends. Nothing in this plan sends anything.
- The trust dial stays per community and keeps its four levels.
- Owners' Ask the HOA gets none of this. It has no tools, no memory and no lessons.
- Turn content stays operator-only as `plan-ai-access.md` decisions 15-21 set it.
- A 403 or 402 flips a surface to its fallback and never shows an error toast.

### 3.2 Memory
1. **Two scopes.** A memory is the board's (`user` empty) or one person's. The receipt says which: "Remembered for the board: …" or "Remembered for you: …". The switch on the receipt reads "Keep This to Me" or "Share With the Board".
2. **Who reads a board memory:** everyone the community lets use the staff assistant (`core/shared/ai/access.ts`, surface `assistant`). Where that audience includes management, the review page says so in one sentence.
3. **Never about a resident.** A memory may be about the community, a vendor, a project, a meeting, a space or a document. It may not be about a member, a household or a unit. `about_type` has no value for them, the tool refuses, and the prompt says why. This is the rule that differs most from Earnest, and it is not a setting.
4. **Never a secret.** `looksLikeSecret` is ported and refuses passwords, codes, card and account numbers.
5. **Money memories** reach only roles that see money, as Earnest's do.
6. **Every write shows a receipt** in the thread with Undo. Undo reads "Forgotten".
7. **Forget keeps the row** with `status: forgotten` and who forgot it. `canForget`: a person for their own, an admin or officer for the board's, the person who taught it for 24 hours.
8. **A person can turn memory off for themselves**, and an admin can turn it off for the community. Off means nothing is read and nothing is written.
9. **The review page** is Account › Assistant › "What the assistant remembers", with the board's and the person's own in two grouped lists, and a Forget on each row.
10. **Board memories are the community's data.** They are in the full export and covered by `docs/data-continuity-policy.md`.

### 3.3 Lessons
1. After **Skip**, the card shows "Why?" for 10 seconds with four chips: Wrong Details · Wrong Person · Not Now · Not Needed. Picking one shows "Noted. The assistant will learn from it." Picking none is fine.
2. After **Edit then Approve**, the changed fields are recorded (`diffPayload`).
3. Lessons are **computed by rule, with no model and no cost**: per person and action type, from the reasons and the edited fields. Example lines: "You skipped 3 of the last 4 'Notify the board' proposals as not needed." "You usually change the time on a scheduled meeting."
4. At most 8 lessons reach a turn, under the heading Earnest uses: a record or the person's words in the conversation still win over a lesson.
5. The review page lists them under "Lessons from your decisions", each with Forget.
6. The card's **Reject** button is renamed **Skip**. The stored status stays `rejected`.

### 3.4 Cost marks
1. `AiSpendMark`: a small bolt on any control that spends credits when pressed. Tooltip: "Uses AI. Spends credits from your community's balance."
2. `AiFreeMark`: "Free · from your records", only where a person might assume a cost: Worth a look, a records answer, guided search with AI off.
3. The rule from Earnest holds: never on a free action, never missing from a paid one. A new gate, `audit:ai-marks`, fails when a component calls a model route without the mark or an `allow-ai-mark:` reason.
4. In a long conversation the panel says once: "This conversation is long, so each reply costs more. Start fresh? I'll bring what matters."
5. At 80% of the month's allowance, one notice in the panel.

### 3.5 Summon and Waiting
1. A mark sits in the page header outlet on every staff page. With nothing waiting it is quiet and its label is "Ask about {page}". With cards waiting for this page or record it shows the count and its label is "{N} waiting. Review".
2. Pressing it opens the panel focused on that page, on the waiting cards first.
3. `pending-count` takes an optional entity or route and counts within it.
4. One **Waiting for you** list holds every pending card in the community the person may decide. Approve Selected skips outbound cards, which are approved one by one.
5. `Director/TrustBar.vue` is removed in C7 if nothing mounts it by then; the dial itself stays in Settings and the panel.

### 3.6 The turn
1. Memory and lessons are per person, so they go **after** the cached org block, beside `recordsSection` (about `chat.post.ts:348`). The prefix stays byte-stable.
2. Because that part is not cached, the memory block is capped at 3,000 characters: standing instructions, preferences and decisions first, then newest first. Recaps are left out.
3. The remember and forget tools attach when the message asks for one ("remember", "from now on", "always", "never", "forget"), through `routeQuestion`. They are not attached to every turn.
4. A memory about the record in focus rides with that record's context, at most 8.
5. The awareness chip gains a "What it remembers" source that can be switched off for a conversation.

### 3.7 Follow-through
After an approved card runs, the assistant offers the one next step in a sentence ("Scheduled. Next: draft the notice?"), or says it is finished. Never a menu. Waiting on someone else is said plainly.

### 3.8 Manner and voice
1. Home's first line is a greeting built from the person's real counts, from a rotating set of templates. No model, no "Good morning".
2. Account › Assistant has "How it talks": Direct · Plain · Warm, and Short · Full. Stored in `app_prefs`, sent with the turn, placed after the cached block.
3. A speaker button on a reply reads it aloud with the device's own voice. A microphone in the composer dictates with the browser's speech recognition. No audio reaches the server.

### 3.9 Background learning
1. A conversation left quiet for 45 minutes gets a short recap and up to 3 proposed facts. A nightly pass does the same across the community. Both use the fast model through Message Batches.
2. Each fact it writes is a memory with `learned_via` set, and shows on the review page marked "Learned overnight" until someone has seen it.
3. The community has a switch and a daily ceiling. The same never-about-a-resident and never-a-secret rules apply.

## 4. Data

One script, `scripts/create-ai-companion.ts` (`pnpm create:ai-companion -- --dry-run`), idempotent, in the shape of `scripts/add-ai-answer-cache.ts`.

**`ai_memories`** (new, server token only, no role permissions)
`organization`, `user` (empty = the board), `kind` (fact · preference · instruction · decision · recap), `fact` (400 characters), `about_type` (community · vendor · project · meeting · space · document), `about_id`, `about_label`, `money` (boolean), `taught_by`, `written_by`, `learned_via` (chat · recap · nightly · review), `source_conversation`, `source_message`, `status` (active · forgotten · superseded), `superseded_by`, `forgotten_by`, `reviewed_at`.

**`ai_person_profiles`** (new, server token only)
`user`, `organization`, `memory_enabled`, `lessons` (JSON, at most 8), `sources` (JSON high-water marks), `date_built`.

**`ai_actions.feedback`** (new field) JSON `{ edits[], reason, note }`.

**`hoa_organizations`** (new fields) `ai_memory_enabled` (default on), `ai_background_enabled` (default on), `ai_background_daily_cap`.

**`directus_users.app_prefs`** (no schema change) keys `assistant.warmth`, `assistant.depth`.

After the apply: `pnpm generate:types`, then `pnpm snapshot:layout`. Also in C1: hand-written types in `core/types/directus.ts`, entries in `core/shared/export/collections.ts` (`ai_memories` and `ai_person_profiles` as `FULL_ONLY`), and `tests/shared/export-collections.test.ts` passing.

## 5. Routes and files

New
- `core/shared/ai/memory.ts`, `core/shared/ai/lessons.ts`, `core/shared/ai/thread-spend.ts`, `core/shared/ai/follow-through.ts`, `core/shared/ai/greeting.ts` (all pure, all tested)
- `core/server/utils/ai-memory.ts`, `core/server/utils/ai-memory-learn.ts`, `core/server/utils/ai-background-guard.ts`
- `core/server/api/ai/memories/{index.get,[id].patch,[id].delete,settings.patch}.ts`
- `core/server/api/ai/actions/[id]/feedback.post.ts`
- `core/server/api/ai/lessons/{index.get,[id].delete}.ts`
- `core/server/api/ai/greeting.get.ts`
- `core/server/api/cron/{ai-memory-quiet,ai-memory-nightly,ai-batches}.ts`, with their `vercel.json` entries
- `app/components/ai/MemoryReceipt.vue`, `AiSpendMark.vue`, `AiFreeMark.vue`, `SummonMark.vue`, `WaitingList.vue`, `LetterCard.vue`
- `app/components/Account/AssistantMemory.vue`, `AssistantLessons.vue`, `AssistantManner.vue`
- `core/app/composables/useAiMemory.ts`, `useSpeechOutput.ts`, `useSpeechInput.ts`
- `scripts/audit-ai-marks.ts`

Changed
- `core/server/api/ai/chat.post.ts` (memory and lessons blocks, tools, receipts over SSE, follow-through line, manner)
- `core/shared/ai/route.ts` (remember and forget verbs), `core/server/utils/llm/tools.ts`, `core/server/utils/ai-actions.ts` (feedback, scoped count)
- `core/server/api/ai/actions/pending-count.get.ts`, `core/shared/ai/awareness.ts`
- `app/components/ai/ActionCard.vue`, `AiAssistantPanel.vue`, `App/HeaderOutlet.vue`, `App/AccountMenuBody.vue`, `Home/Page.vue`
- The demo seed, so the demo community has memories, lessons and waiting cards

Nothing under `app/components/ui/` is touched. New parts are built from the `App*` primitives, `useSaving()`, and the rules in `docs/ux-standards.md`.

## 6. Packages

### Order

| Id | Package | Done when |
|---|---|---|
| C1 | Schema script, types, export map | The `--dry-run` output is shown to Peter. **Conductor stops here for Peter to apply it.** |
| C2 | Skip with a reason: Reject renamed, "Why?" chips, feedback route, edit diff, `lessons.ts` with tests | A skipped card stores its reason; an edited one stores its diff; tests pass |
| C3 | Lessons in the turn, and the "Lessons from your decisions" list with Forget | A turn after three same-reason skips carries the lesson; forgetting removes it from the next turn |
| C4 | Memory, server side: pure rules, store, remember and forget tools, verb routing, the block in the turn, the resident and secret refusals | Route tests cover write, read, forget, scope, money roles and both refusals; `measure:ai-tokens` shows the cached prefix unchanged |
| C5 | Memory, on screen: receipts with Undo and the scope switch, the review page, the two switches, the awareness source | Walked in the browser at 375 px and desktop: remember, undo, share, forget, switch off |
| C6 | Cost marks, the placement sweep, `audit:ai-marks`, the long-conversation line, the 80% notice | The audit passes at zero with every model route marked or reasoned |
| C7 | Summon mark, scoped waiting count, the Waiting for you list, TrustBar removed | The mark shows the right count on a project, a request and a hub page; the list approves selected and holds outbound back |
| C8 | Letter card for outbound actions, and the follow-through line | An email proposal reads as a letter with Copy; an approved meeting offers the notice next |
| C9 | Greeting on Home, and "How it talks" | The greeting changes with the counts and costs nothing; both dials change the next reply |
| C10 | Read aloud and dictation | Works in Safari and Chrome; the buttons are absent where the browser has no support |
| C11 | Background learning: quiet-thread recap, nightly pass, batches, the switch and ceiling, crons | Tests cover the ceiling, the switch, the refusals and a failed batch; nothing runs for a community with AI off |
| C12 | Review, the demo seed, the full suite, typecheck, and a signed-in walk of every new part | `pnpm test`, `pnpm typecheck`, `pnpm lint` and `pnpm audit:all` pass; the walk's notes are in this file |

### Progress

- C1: merged (`e6c1a001`). Applied 2026-12-17 (40 changes; a second dry run finds 0). `pnpm generate:types` was run and its output not kept: the hand-written C1 types already match the live schema (only descriptions differ), and the generated file reorders and loosens types across the whole file. Layout snapshot refreshed.
- C2: merged (`787a9620`). Not looked at in a browser.
- C4: merged (`980769e6`, `9c4f32cf`). `measure:ai-tokens` not run (needs keys); a chat test pins the cached prefix with and without memories.
- C3: merged (`a409daac`, `5da81fad`). Not looked at in a browser; `measure:ai-tokens` not run (the block sits after the breakpoint).
- C6: merged (`70fbaa9e`, `a92e0c55`). 24 spend marks, 5 free marks, `audit:ai-marks` at zero. The panel has not been looked at in a browser; C12 walks it.
- C7: merged (`2a9f5b6d`, `45e4e8b3`). Not looked at in a browser; C12 walks the mark's fit at 375px.
- C8: merged (`91b07385`, `ece3083d`, `ad0d9a6d`, `d021c475`). Not looked at in a browser; C12 opens a board-note draft in Communications and checks who it is addressed to.
- C9: merged (`9b61d8d1`, `67c5f285`, `1917a260`). Not looked at in a browser.
- C5: merged (`cd4b03f0`). Not looked at in a browser; C12 walks remember, undo, share, forget and switch-off at 375px and desktop.
- C10: merged (`8a1de472`, `cf0b8117`, `1ed7be9f`, `b23c88cc`). Tried in Safari and Chrome on 2026-12-17 (see the C10 real test below).
- C11: built on `companion/c11`; no real batch has been sent (needs a key).

- C11: merged (`c88d2e32`, `2da55231`).
- C12: an independent Opus review found 11 defects, all fixed (`8dd699a5` and the background fix commit): the shared answer cache no longer stores person-shaped answers (so a community with memories rarely uses it), "remember" always reaches the model, officers are the four offices, Undo is safe on repeats and corrections, Learned overnight clears once seen, Keep This to Me follows the forget window, the background switch and cap are in Setup › Modules, resident-page conversations are never learned from, batch spend is recorded before sending, a failed read no longer drops paid answers, money memories stay out of the background prompt. Demo seed round added and run on both demo communities. Full suite 968 files / 15,012 tests, typecheck clean, lint 0 errors (66 warnings), 34/34 audits.
- C12 walk (2026-12-17, demo admin, Harborview Lofts): Account › Assistant (How it talks, What the assistant remembers with both lists and the management line, Lessons with the two seeded lessons) right on desktop and at 375px with no sideways scroll. Home greeting shows on desktop ("There are 14 things that need you. 4 are from your assistant."). Summon mark reads "4 waiting. Review" and opens the Waiting list: letter card with Copy, the outbound note, Skip keeps the card with the four Why? chips, a reason shows "Noted. The assistant will learn from it." Setup › Modules shows the memory switch, the background switch and the cap with its copy.
- C12 walk, fixed after the walk (checked in the browser): (1) phones get the greeting on its own line under the header; (2) a card's date with a time reads "January 7, 2027 at 1:00 PM" in the viewer's zone; (3) the Waiting list's top line stays hidden while the skipped card shows the same line; (4) `/dashboard` navigates inside the captured Nuxt instance and no longer 500s. As found: (1) at 375px the page header hides its description, so phones never see the greeting; (2) a schedule card shows its meeting date raw (`2027-01-07T18:00:00.000Z`); (3) after Skip, "Not done. Nothing was changed." shows twice (banner and card); (4) `/dashboard` returns a 500 in server render (`app/pages/dashboard.vue:28`, `navigateTo` after an `await` in a watcher), not companion work. Not walked: a memory receipt, the speaker and microphone, and the awareness source, all of which need a real model reply; Safari and Chrome dictation.

- Real remember test (2026-12-17, demo admin, Harborview Lofts, two paid turns, 14 credits): "Remember that the landscaper comes every other Friday morning…" saved a board memory, and the receipt showed "Remembered for the board: …" with Keep This to Me and Undo. A follow-up question was answered from the memory. The awareness chip lists "What it remembers" as a source with its own switch. The speaker hands the reply's text to the device voice (no audio in the pane, so not heard). The microphone was not pressed (it opens a permission prompt). Found and fixed: `parseMemoryTag` accepted only numeric ids while `ai_memories` ids are UUIDs, so Keep This to Me, Share With the Board, Undo, Forget and the forget tool all answered 404 for every real memory; the unit tests had used numeric ids. After the fix the scope switch went both ways and Undo showed "Forgotten" and removed the memory. Plain dates on cards now read "December 24, 2026".

- C10 real test (2026-12-17, demo admin, Harborview Lofts, one paid turn per browser, about 14 credits; Peter listened and spoke, granted the microphone prompts himself, nothing was sent from dictation): Chrome: the speaker read the reply aloud in Samantha (the macOS default en-US voice, which `pickVoice` chose) and a second press on the square stopped it; the microphone filled the composer with "when is the next board meeting" and stopped on its own at the pause. Safari: the speaker read the reply aloud and a second press stopped it; the microphone filled the composer and stopped on its own at the pause. Nothing broken; "Works in Safari and Chrome" holds on macOS desktop (iPhone and Android not tried). Seen in passing, not C10: replies render as plain text, so the model's `**bold**` and `- ` list marks show raw (the speaker strips them), and the demo's reserve-fund question was answered with "I don't have details about the reserve fund".
- Follow-ups from the C10 test (2026-12-17): replies render bold and lists through `core/shared/ai/reply-format.ts`, never raw marks (`5971ac44`). "What is in the reserve fund?" is a quick answer, `fund_balance` (money staff, funds on), through `fundBalances`, free (`8e561931`). "What needs the board's attention?" is a quick answer, `needs_attention`: the open requests and the past due accounts, each only for a caller its own intent allows (`82d24aeb`). Not made a suggested prompt: staff already get `past_due` and `open_requests` with their counts, and it would push a prompt off a full list of six.
- Five everyday board questions (2026-12-17, demo admin, Harborview Lofts). Before: "How much in dues was collected this month?", "When is the next vote?", "Which leases are expiring soon?" and "Which vendor bills are due?" got model replies that said "I don't have…" (no records reached the model); "Which violations are open?" was free but listed all 7 open requests. After `f577cc23`, all five are free from the records: `dues_collected` ($0.00 collected, $1,760.00 billed due in December, 0%, the same as `GET /api/org/money/summary`), `next_vote` (4 open polls), `leases_expiring` (none within 90 days; the demo seeds no leases), `bills_due` (3 unpaid, $6,650.00, none approved yet) and `open_requests` narrowed to the 2 open violations.
- Checks after these (2026-12-17): `pnpm test` 969 files, 15 037 tests pass. `pnpm typecheck` ran out of memory at the default 4.4 GB heap; with `NODE_OPTIONS=--max-old-space-size=8192` it found one error, Forget's DELETE in `useAiMemory.ts` (from C4/C5), fixed in `94527897`, and is now clean.

### What differs from this plan

- Packages run as sub-agents of the conducting session, each in its own worktree, not as separate app sessions.
- C6 to C10 need no new schema, so they go ahead while C1 waits for its apply. C2 to C5 and C11 follow it.
- `ai_background_daily_cap` is in credits per UTC day. Empty means 40 credits ($0.04) for each active staff member; 0 stops it. C11's guard must read it that way.
- `written_by` is `person` or `assistant`; §4 gave no values.
- C6: "Start fresh" carries the person's last three questions, not a summary, so no paid call hides behind it. Publishing a document or report spends about a credit on search indexing and is left unmarked: nobody asked for AI there.
- C7: a page counts cards about its records, and cards with no record whose action belongs to it (`core/shared/ai/waiting.ts`). Money, documents and settings have no cards. Pages with no title (Messages) have no mark. The trust dial was not in Settings, so it was added to Setup > Features. `GET /api/ai/actions/trust` has no caller left.
- C8: announcement and board-note drafts used to go into the retired `hoa_announcements`, where no screen could open them. Both now save as Communications drafts: an announcement to all members, a board note to the active members in published board seats (a custom list fixed at approval; none means no draft). Undo refuses once an email is no longer a draft.
- C9: no `greeting.get.ts`; the greeting uses the stack Home already loads. Home's title still says "Good morning, {name}" to everyone, with the greeting under it: Peter's call. The app_prefs save is queued per person on one server instance only.
- C10: some browsers send dictation to their own speech service, so the copy says "your browser's speech recognition" and never that audio stays on the device.
- C2: the edit diff is written when an edit is saved (`edit.post.ts`), not at approval, because that is the only place the first proposal is still in hand; later edits merge, and a field put back drops out. The "Why?" state is shared (`useSkipWhy`): the Waiting list keeps a just-skipped card on screen while it asks, and hosts that drop the card at once (Home, Director, Boardroom) don't ask. Lessons: 3 of the last 4 skipped, or the same field edited on 3 of the last 5; ids like `skip:notify_board:not_needed`. `computeLessons` takes one person's rows; C3 reads and filters them.
- C3: lessons are stored on `ai_person_profiles.lessons` and rebuilt when a person approves, skips or gives a reason (not on edit: the card is still pending). Bulk rebuilds once per run. Forgotten ids sit in `sources.forgotten`. The turn reads the profile inside its existing guided-search request, so a failure of that read fails the turn, as the conversation read already does.
- C4: the SSE receipt is `{type:"memory", memory:{op, id, scope:"board"|"me", text, kind, aboutLabel, replacedId}}`; Undo is `DELETE /api/ai/memories/:id?orgId=`. Remember and forget tools stay attached for the rest of a conversation once asked, as the action tools do. A money memory is refused when the writer can't see money. The switches govern conversations only: with memory off, the review list, forget and the scope switch still work, so people can always clear what is stored. Card numbers are 13 to 19 digits, so phone numbers pass.
- C5: the footer now reads "It proposes actions, and you approve them." `GET /api/ai/memories` also returns `managementReads` (the staff assistant's audience includes management) and each row `reviewedAt`. A receipt always offers both scope switches, since it only shows a memory this person just taught; a refusal toasts. The awareness chip's "What it remembers" appears only while memory is on for the person; like the other sources its switch resets when the page's focus changes, and when off the turn still makes its one memory read but uses none of it. The community switch sits in Setup > Features under the trust dial.
- C11: the crons live at `core/server/api/cron/ai-memory-quiet`, `ai-memory-nightly` (03:30 UTC) and `ai-batches` (every 15 min), quiet every 20 min. Spend is `ai_activity` rows (surface `background`, route queued then done or failed, no `transaction`) at the batch's half price with no margin; the wallet is not touched. The guard fails closed. Learned memories are the conversation owner's own (scope me), unreviewed. The nightly pass is the catch-up for conversations the quiet pass has not finished, and the only one that retries after two failures.

## 7. How it is run

The rules are `docs/plan-payments-easy.md` §7, with these points for this plan:

1. **The conductor writes no feature code and reads no Earnest code.** Workers read Earnest, from the files in §1.
2. **One package, one fresh nested session**, in its own worktree cut from local `main`.
3. **The brief is short and points at files**: the package id, the rules in §3 it implements, the files in §5, the Earnest files in §1, the checks, and the done-when line.
4. **Workers report in ten lines or fewer.**
5. **The conductor merges** a package once its diff and checks are read, then starts the next without asking.
6. **Stops** are only: the C1 schema apply, and a design question §3 and §8 have no answer for. A package Sonnet fails goes to Opus. If Opus fails it too, stop and tell Peter.
7. **Start next-package sessions while Peter is at the machine.** Over Remote Control a chained start is refused.
8. Per package: its own tests, lint on touched files, `pnpm audit:all`. The full suite and typecheck run once, in C12. Commit to local `main`, never push.
9. No baseline is raised to make a commit pass. Every model route keeps `requireAiAccess` and `recordAiActivity`.
10. Tests stub the model. No package emails anyone; 1033 Lenox is never a test target.

## 8. Calls, settled unless Peter changes them

| Call | Settled as | Why |
|---|---|---|
| Who pays for background learning | The platform, under a daily ceiling per community | Earnest does not charge for it either, and a board should not see credits leave overnight for something it did not ask for. The ceiling caps the platform's cost. **This is the call most worth a second look, since it is a running cost with no income against it.** |
| Lessons | By rule, no model | It fits "algorithm first" (`plan-ai-access.md` decision 13), costs nothing, and every lesson can be traced to the decisions behind it. |
| Memories about residents | Never | A board's assistant holding notes on named neighbors is the one way this feature could do real harm. |
| Shared scope | The board's, read by everyone who may use the staff assistant | One shared scope is simple to explain. A second, board-only scope can come later if managers seeing it turns out to matter. |
| Reject or Skip | Skip | It is what Earnest uses, and it reads as "not this time", which is what the chips then ask about. |
| Memory block | Rebuilt each turn, 3,000 characters | Earnest freezes it per thread, which needs its turn replay. Not worth porting for this. |
| Feature key | None new; memory and lessons ride `ai_ask` with their own switches | A fifth child key would touch the operator lock and the Features page for little gain. |
| Hosted voice for the assistant | Out | The device voice is free. The phone line's custom voice add-on could be offered here later. |

## 9. Left out, on purpose

- Notes saved from a message (`ai_notes`). `add_comment` covers the need.
- Agent keys for outside agents.
- Web search, and so the "from the web" review state.
- Personas, the style profile, and the nightly model rebuild of a profile.
- A multi-round tool loop and Earnest's read tools. Guided search and the one tool round stay.
- Hands-free and the wake word.
- Anything for owners' Ask the HOA.
- The marketing page itself. Once C5, C6 and C7 are in, the three "Planned" tags in the mockup can come off.
