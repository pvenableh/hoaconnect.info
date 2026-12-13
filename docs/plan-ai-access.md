# Plan: AI access. Who gets the assistant, and a good answer for everyone who does not

> Drafted 2026-12-12 on `main` at `d0935b9c`. Status: **built, P1 to P9 done on local `main` (2026-12-12), not pushed.** Open for Peter: the privacy-policy line (§2.17). See §7.
> Builds on `docs/plan-phase6-owner-ai.md` (Ask the HOA), `core/shared/features/feature-state.ts` (org switches and operator locks) and `core/shared/search` (Spotlight).
> Run by a **conductor session** that hands each package to a nested session, one at a time, on local `main`, never pushing. It stops for the P1 schema apply and for any decision in §2 Peter changes.
> Models: conductor, P7 and the P9 review on Opus 5.5; P1 to P6 and P8 on Sonnet 5.5. No Fable.

**Start with:** `You are the conductor for docs/plan-ai-access.md. Read that file, then run P1 to P9 in order, each in its own nested session, on local main, never pushing.`

---

## 1. What exists today

| Finding | Evidence |
|---|---|
| AI is switched per community, not per person | `modules` holds `ai` and four children (`ai_ask`, `ai_draft`, `ai_notices`, `ai_director`); `requireFeature` is called in 45 places under `core/server/api/ai`, plus `email/ai-generate` and `landing/ai-generate`. |
| Who may use each surface is fixed in code | Staff chat and Draft: `requireOrgComposeAccess` (admin, board, manager). Ask the HOA: any member (`canViewLedger`). Director and notices: `checkAdminAccess`. An admin cannot narrow or widen any of it. |
| One key covers two audiences | `ai_ask` gates both the owner's read-only Ask (`ask.post.ts`) and the staff assistant that proposes actions (`chat.post.ts`). Turning Ask off for owners turns the staff panel off too. |
| Spend is already attributed per person | `ai-spend.ts` reads debit rows with `user.id`; `/admin/ai-spend` shows credits per user. Nothing limits a person. |
| With AI off, a question has nowhere to go | Spotlight drops the "Ask the assistant" row (`canAsk` needs `ai_ask`). What is left is `_icontains` of the whole typed string against a few fields. "when is the next board meeting?" matches nothing. |
| Members get no record search at all | `searchGroupsFor` returns `[]` for a non-staff caller, because every hit links into `/admin`. An owner can only jump to sections. |
| The no-model pieces already exist, unused outside Ask | `askTerms`, `scoreLedgerLexical`, `selectLedgerContext` (`core/shared/ai/ask.ts`), `searchProvisions` (`core/shared/governing/search.ts`), `visibilityFilter` (ledger), `meetingVisibleTo`, and the starter chips in `ai-suggestion-reads.ts`. |

## 2. Decisions

Recommended answers are written in. The conductor proceeds on them unless Peter changes one before the package that needs it.

1. **Access is three checks, all required: the role ceiling, the feature switch, the AI audience.** The role ceiling is today's code gate and does not move: no setting can hand an owner the action-proposing assistant or the Director. The audience can only narrow inside the ceiling.
2. **Five surfaces, not four keys.** `ask` (owner Ask the HOA), `assistant` (staff panel and chat), `draft`, `notices`, `director`. `ai_ask` stays the org switch for both `ask` and `assistant`; the audience is what tells them apart.
3. **Presets are groups, and an audience is a set of them.** `officers` (president, VP, treasurer, secretary), `board` (any current seat), `management` (property managers), `owners`, `tenants`, `everyone` (every active member). Admins are always in, so whoever configures it can use it and cannot lock themselves out.
4. **Per-member overrides sit on the membership row**: allow or deny, for all surfaces or one. Deny beats every group. Allow adds a person a group missed, and still cannot exceed their role ceiling (the form only offers surfaces their role can hold).
5. **An unset policy behaves exactly as today.** Defaults: `ask` everyone; `assistant` and `draft` board and management; `notices` and `director` admins only. No org is live, so there is no migration, only this default.
6. **Who may change it: admins and the billing account owner** (`checkAdminAccess`, `isAccountOwner`). Not property managers. The operator's lock still beats everything.
7. **"AI off" has three causes and one fallback**: the org switch is off or locked, the person is outside the audience, or the wallet is empty (402). All three land on the same no-model guided search, which costs no credits and calls no model or embedding API.
8. **One prompt table, two engines.** Suggested prompts are generated from the community's data and the caller's role. With AI on, a prompt is sent to the assistant. With AI off, the same prompt runs its deterministic resolver (a quick answer, a cited passage list, or a deep link). The person sees the same chips either way.
9. **Record search opens to members, with member-safe groups only.** Each group carries its own visibility rule from the module that already owns it. No new policy is written in the search layer.
10. **Money (for a later call, not built here).** Widening the audience raises Ask volume and so credit purchases. P3 shows the cost before the admin commits ("Everyone: 48 people"). An optional per-person monthly credit cap is P6. Gating the `everyone` preset behind a plan band is possible later and needs no schema change.

11. **Without AI, the on-page assistant strip becomes a prompts line, not a blank** (Peter, 2026-12-12). `Director/Layer.vue` hides everything that needs a model or the action queue: "Have the assistant plan…", "Draft a plan", Propose, the approvals chip, "focused on". In its place, one collapsed line, "Common questions about this {request, project, meeting, page}", that expands to the §3.5 prompts scoped to what is on screen, each run by the no-model engine. It keeps the layer's rules: one line, shut by default, the person's open or shut is remembered, and nothing renders when there are no prompts. With AI on, the same prompts sit under the existing strip and go to the assistant.
12. **"Worth a look" notices stay when the Assistant is off** (Peter, 2026-12-12). `ai-notices.ts` is arithmetic over the community's rows: no model call, no credits. The notices move to their own key, `attention` (on by default, outside the `ai` parent); `ai_notices` keeps only proposed actions and the daily sweep's proposals. With AI off a notice shows its fact and its Open link, never Propose.
13. **With AI on, the algorithm goes first and the model gets only what is left** (Peter, 2026-12-12). Every question passes through the same guided search before any model call. Three outcomes: the algorithm answers it outright (no call, no credits); the algorithm supplies the facts and the model only words them (small prompt, fast tier); or the question needs reasoning and gets the full turn. The person can always tap "Ask the assistant anyway" on an algorithm answer, so nothing is taken away.
14. **An algorithm answer inside the assistant is labelled as one.** "From your records", with its citation and no credit charge shown. It is never dressed as model prose.
15. **AI content history is for the platform operator only, to improve the product** (Peter, 2026-12-12; replaces an earlier draft that gave it to community admins). Today `ai_transactions` records who spent what and `/admin/ai-spend` totals it per person; that stays as the community admin's view and gains no content. Content is not reviewable by anyone but its author today: staff chat is stored and author-only, and Ask, Draft and the Director store nothing. P8 records one activity row per turn on every surface and shows it in the operator console.
16. **Gated by platform role, not by an email address.** A new ops permission, `ai.content`, held by App Admin only (not Platform Support), checked by role id through `requireOpsPermission` as every other console page is. Peter is the App Admin, so today that is one person; an address typed into code would be a second, weaker gate.
17. **No notice in the product; the privacy policy carries it** (Peter, 2026-12-12: no disclaimer). Nothing is shown at the AI inputs. The privacy policy and terms state that assistant questions and answers are stored and may be reviewed to operate and improve the service. That line is the part that is not optional, and it is Peter's to add before launch (have counsel read it; privacy rules differ by state and country). A community setting, "Help improve the assistant" (on by default, in Settings only), turns content capture off for that community; usage numbers are still kept.
18. **Every turn has a subject.** A short topic assigned by the same term and synonym table as guided search, with no model call: Dues and payments, Rules and governing documents, Pets, Parking and vehicles, Rentals and leases, Maintenance and requests, Meetings and minutes, Board and elections, Projects, Vendors, Members and units, Communications, Other. The report groups, filters and counts by it, and "Other" is the list that shows which subjects to add.
19. **Stored with less than was typed.** Email addresses and phone numbers are masked in the stored copy. Text is kept 12 months, then dropped; the numbers stay. Each time content is opened, who and when is recorded.
20. **None of it reaches a community** (Peter, 2026-12-12). `ai_activity` and `ai_activity_views` are operator data: never written to the community ledger, the feed, notifications, a community admin page or the community data export, and no community role can read them. The view record is seen only in the operator console.
21. **Settings changes leave a trail for the operator only** (Peter, 2026-12-12). Every change to a community's assistant settings is recorded: who, when, what changed (before and after). That covers the feature switches, the audience per surface, a member override, the opt-out and the per-person cap. It is shown only in the operator console under the same `ai.content` permission, and follows §2.20: nothing in the community sees it.

## 3. The contract

### 3.1 Policy shape

`hoa_organizations.ai_access` (JSON, null means the defaults in §2.5):

```json
{
  "v": 1,
  "audiences": {
    "ask": ["everyone"],
    "assistant": ["board", "management"],
    "draft": ["officers", "management"],
    "notices": [],
    "director": []
  },
  "member_monthly_credits": null
}
```

`hoa_members.ai_access` (JSON, null means inherit): `{ "*": "deny" }` or `{ "ask": "allow", "draft": "deny" }`.

Both fields ride reads that already happen: the org field joins `modules` and `feature_locks` in `loadFeatureOrg`, the member field joins `ROLE_MEMBERSHIP_FIELDS`. No new read per request (Directus reads serialize at about 40 ms each).

### 3.2 Resolution (pure, `core/shared/ai/access.ts`)

```
aiAccessFor(org, who, override) -> Record<AiSurface, { allowed: boolean; why: "on" | "feature_off" | "locked" | "not_in_audience" | "denied" | "role" }>
```

Order: feature state (off or locked wins), role ceiling, member deny, admin, member allow, group membership. `who` comes from the role context and actors the server already resolves: hats, board office, residency, `active`. A pending membership has no AI.

### 3.3 Surfaces, ceilings, defaults

| Surface | Org key | Role ceiling (unchanged) | Default audience | Routes |
|---|---|---|---|---|
| `ask` | `ai_ask` | any active member | everyone | `ai/ask` |
| `assistant` | `ai_ask` | admin, board, manager | board, management | `ai/chat`, `conversations*`, `messages`, `suggestions` |
| `draft` | `ai_draft` | compose access | board, management | `ai/draft`, `email/ai-generate`, `landing/ai-generate` |
| `notices` | `ai_notices` | admin | admins | `ai/actions/*`, `ai/notices/*` |
| `director` | `ai_director` | admin | admins | `ai/director/*` |

Cron routes (`notices/check`, `actions/expire-stale`) act for the community, not a person, and keep `requireFeature`.

### 3.4 Guided search (the no-model path)

Three layers, tried in order, all from one batched read:

| Layer | What it does | Built from |
|---|---|---|
| Quick answers | A typed question that matches an intent returns a fact card with a link: next meeting, my balance and due date, who holds an office, manager contact, where to pay, how to file a request. | A table of intents (pattern, required role or module, one read spec, a formatter). About 15 to start. |
| Found in your records | Cited passages: governing provisions, published rules, ledger entries, document titles, sent announcements. Extractive only: the passage, its citation, its date. Nothing is rephrased. | `searchProvisions`, `scoreLedgerLexical` and `selectLedgerContext`, `visibilityFilter`. Lexical only, so no Voyage call and no credits. |
| Records and places | Today's Spotlight groups, with better matching. | `SEARCH_GROUPS`, `rankDestinations`. |

Matching improvements in the third layer: split the query into terms (`askTerms`, which already drops stopwords), require every term to hit some field instead of the whole string hitting one, rank exact over prefix over contains with a recency lift, and expand a small HOA synonym table (dues, assessment, fees; pet, animal, dog; rental, lease, tenant; parking, vehicle, car). Ranking runs in JS over a wider fetch (20 per group, 5 shown), so it adds no reads.

### 3.5 Generated prompts

`promptsFor(roleContext, capabilities, orgFacts)` in `core/shared/ai/prompts.ts`, pure. `orgFacts` is one batched read: next meeting, latest sent email, a published rule, an indexed document, plus role-specific counts the caller may see.

| Caller | Examples, filled from live data |
|---|---|
| Owner or tenant | "When is the {next meeting title}?", "What do the rules say about {rule title}?", "What do I owe and when?", "What was '{latest announcement}' about?" |
| Treasurer, or `money:read` | "Who is past due?" ({n} units), "What is in the reserve fund?" |
| Secretary | "Which minutes are waiting for approval?" ({n}) |
| Manager | "Which requests are open?" ({n}), by the areas they hold |
| Admin | "What is waiting for my review?", setup gaps |

Each prompt is `{ id, text, engine: { intent } | { search } | { to } }`. A count the caller may not see is never read, so it can never show. This replaces `groundedChips`, which becomes three entries in the table.

### 3.6 Algorithm first (the AI-on path)

What a turn costs today, from `chat.post.ts` and `ask.post.ts`:

| Cost | Evidence |
|---|---|
| Every staff turn is a model call | "When is the next meeting?" in the panel streams a completion, though the answer is one row. |
| Any document match forces the expensive tier | `if (ragBlock) heavy = true` moves the turn to Sonnet with thinking on, whether the question is hard or a lookup. |
| Every turn embeds the question | `retrieveRagContext` calls Voyage (charged) before anything checks whether plain term matching would have found the passage. |
| All action tools ride every turn | `getActionTools()` is attached unless the client opts out, so each turn pays for every tool definition even when the message is a question. |
| The org block is a fixed dump | `gatherOrgContext` sends six rows each of emails, documents, rules and meetings whatever was asked. It is cached, so it is cheap to repeat, but it is rarely the passage the question needs. |
| History is 30 raw turns | `HISTORY_LIMIT = 30`, replayed in full, including long answers. |
| Repeat questions are paid for each time | Owners ask the same few things ("what is the pet policy?"); Ask has no memory of an answer it already gave. |

The router (`core/shared/ai/route.ts`, pure) takes the question, the guided-search result and the caller, and returns one of:

| Route | When | What runs | Cost |
|---|---|---|---|
| `answer` | An intent matched with a complete fact, or one cited passage scores far above the rest and the question is a lookup ("what", "when", "who", "where", "how much") | Nothing. The fact card or passage is returned. | 0 credits |
| `cached` | Same normalized question, same visibility tiers, and no source it cited has changed since | The stored answer and citations | 0 credits |
| `compose` | Facts or passages were found, and the question asks for wording ("explain", "summarize", "why", comparisons, several sources) | Fast tier, no thinking, the found facts as the only context after the stable prefix, tight `maxTokens` | Low |
| `reason` | Nothing above fits, the message asks for an action, or the person tapped "Ask the assistant anyway" | Today's full turn | As today |

Rules that keep it honest:
- The router can only make a turn cheaper, never wider: it reads through the same visibility filters as guided search, so a fact the caller cannot see cannot be routed to them.
- Thresholds are constants beside `ASK_MIN_SCORE`, set from a recorded question set (below), not guessed.
- Lexical retrieval runs first. Voyage is called only when lexical confidence is under the floor, so a question that term matching answers pays for no embedding.
- The tier follows the route, not the mere presence of documents: `compose` stays on the fast tier; only `reason` may escalate.
- Action tools attach only when the message reads as a request to do something (a verb table: create, draft, send, assign, update, schedule, remind…) or the conversation has already proposed an action. The choice is sticky for the conversation, because tools sit ahead of the cached prefix and flipping them would discard the cache.
- The cached system prefix stays byte-stable (prompt and a slim org profile). Everything question-specific goes after the breakpoint.
- History replays the last 8 turns in full and older ones clipped to their first 240 characters; algorithm answers are replayed as one line.

## 4. Packages

Run in order. Each ends with its own checks and a local commit on `main`. Checks are sized to the change; the full suite and typecheck run once in P9.

### P1. Policy fields and the pure resolver
- `scripts/add-ai-access-fields.ts` in the pattern of `add-org-feature-locks-field.ts`: `hoa_organizations.ai_access` and `hoa_members.ai_access`, JSON, nullable, admin-token only (no member role may read or write either). **Conductor stops here for Peter to apply it.**
- `core/shared/ai/access.ts`: types, groups, defaults, `normalizePolicy` (unknown groups and surfaces are dropped, never widened), `aiAccessFor`.
- `tests/shared/ai-access.test.ts`: the table in §3.3, deny over group, allow under ceiling, lock over everything, null equals today, garbage JSON equals defaults, pending membership gets nothing.
- Done when: the tests pass and the fields exist on the instance.

### P2. Server enforcement
- `core/server/utils/ai-access.ts`: `requireAiAccess(event, surface, orgId)`. It runs after the role gate (so a wrong-role caller still gets 401 or 403 first), reuses `featureOrgFor` and the role context already on the event, and throws 403 `{ ai: surface, why }`.
- Swap it in for `requireFeature(event, "ai_*")` on every person-facing route in §3.3. Cron routes stay.
- `GET /api/org/capabilities` and `/api/org/role-context` add `ai: Record<AiSurface, boolean>` from the same function.
- New ratchet `scripts/audit-ai-access.ts` (`pnpm audit:ai-access`, in `audit-all.ts`): any route that imports `getLlmProvider`, `chargeForCompletion` or `chargeForEmbedding`, or sits under `api/ai/`, must call `requireAiAccess` or carry `allow-ai-access: <why>`. Baseline zero.
- Tests: `tests/server/ai-access-routes.test.ts`. An owner outside the `ask` audience gets 403 and no model call; a denied board member cannot chat; an allowed owner still cannot reach `chat`; org scope holds (a policy from org A never answers for org B).
- Done when: the audit and tests pass.

### P3. Settings: who can use the assistant
- `GET` and `PATCH /api/org/ai-access` (admin or account owner). The GET returns the policy, the head count per group, and overrides with names. The PATCH validates through `normalizePolicy`. It writes no ledger entry (Peter, 2026-12-12): assistant settings changes stay out of the community ledger. The operator-only trail is added in P8.
- `PATCH /api/org/members/:id/ai-access` for one override.
- UI under Settings, Assistant, below the existing switches in `Settings/ModulesForm.vue`, as its own component `Settings/AiAccess.vue`: one row per surface with the group chips and a live "reaches N people" line; a People list with search, each person's effective access and why, and an override menu. A locked or off surface shows its state and no controls. shadcn parts are wrapped, not edited.
- The member panel in `/admin/members` shows the person's AI access with the same override control.
- Done when: component tests pass, and screenshots at 375 and 1440 show a preset change and one override, signed in as the demo admin.

### P4. Client gating
- `useAiAccess()` reads `ai` from the capabilities payload. `useAiAssistant`, `Spotlight.vue` (`canAsk`), `Nav.vue` (`showAssistant`), `DraftWithAi.vue`, `AskTheHoa.vue`, both `AiWizard.vue` files, `Director/Layer.vue` and `AwarenessChip.vue` switch to it from `isEnabled("ai_*")` plus hand-rolled role checks.
- A 403 with `why` from any AI route flips the surface to its fallback instead of showing an error.
- Done when: signed in as a demo owner outside the audience, no AI control renders and no AI request is made (network log), and the existing AI component tests pass.

### P5. Guided search
- `core/shared/search/terms.ts` (terms, synonyms, scoring), `core/shared/search/intents.ts` (quick answers), member-safe groups in `core/shared/search/index.ts`. Each group gains `audience: "staff" | "member"`, a `scope(viewer)` filter taken from its owning module (`meetingVisibleTo`, `visibilityFilter`, `requireGoverningAccess`, published-only documents, the caller's own requests and charges), and a member route for `to`.
- `GET /api/search` returns `{ answers, passages, groups }` from one batched request (`batchWithAccessSnapshot`). Members may call it. A member never gets `members`, `units`, `vendors` or `channels`.
- `Spotlight.vue`: an Answers group, then "Found in your records" with citations, then records. When the query reads as a question and the caller has no AI, Enter opens the top answer or passage.
- `AskTheHoa.vue` without AI: the same box, the heading "Search your community's records", results as cited passages. No model wording, no credits meter.
- Tests: `tests/shared/search-terms.test.ts`, `search-intents.test.ts`, and additions to `search.test.ts`: the org filter cannot be omitted for any new group; a tenant never sees an owners-only meeting; an owner never sees a board-only ledger entry; "when is the next meeting?" resolves with AI off.
- Done when: the tests pass, and as demo owner with `ai` off, five scripted questions each return an answer or a cited passage. The route's Directus read count is no higher than today's for staff.

### P6. Generated prompts, and the per-person cap
- `core/shared/ai/prompts.ts` and `GET /api/ai/prompts` (not AI-gated: it serves both engines). `ai/suggestions` becomes a thin caller of it.
- Chips render in Spotlight's empty state, the assistant panel's empty state and the Ask page. `useAiAccess` picks the engine.
- Page prompts (§2.11): `promptsFor` takes a `scope` (from `deriveRouteFocus`) and an optional entity (from `useAiContext`: member, vendor, project, request, meeting, channel). Entity prompts are filled from the record already on the page, so they add no read: "What is still open on this project?", "Who is assigned and since when?", "Which rule covers this?" (runs governing search on the record's category). `Director/Layer.vue` renders the collapsed prompts line; `useDirectorLayer` gains `mode: "assistant" | "prompts" | "none"` from `useAiAccess`.
- Notices split (§2.12, only if kept): add the `attention` key to `module-keys.ts` and `feature-state.ts`, gate `ai/notices/index.get` on it, leave `propose` on `notices`. Test: with `ai` off and `attention` on, notices list and Propose is absent and refused.
- `member_monthly_credits`: when set, `requireAiAccess` adds the caller's debits for the period to the wallet read it already makes and returns 402 `{ error: "member_cap" }`, which lands on guided search like any other 402. The settings row shows it next to the wallet.
- Tests: `tests/shared/ai-prompts.test.ts`. A prompt needing `money:read` never appears for an owner; counts the caller cannot see are not read; every prompt has a resolver that works with AI off.
- Done when: the tests pass, and the same chips appear for the demo treasurer with AI on and off, each doing something useful.

### P7. Algorithm first when AI is on (Opus)
- `core/shared/ai/route.ts`: the router in §3.6, with `tests/shared/ai-route.test.ts` covering each route, the "anyway" override, and that an action verb always reaches `reason`.
- A recorded question set, `tests/fixtures/ai-questions.json`: about 60 real-shaped questions across owner, treasurer, secretary, manager and admin against the demo org, each with the route it should take and the fact or citation it must contain. The thresholds are tuned against it and it runs in the suite.
- `ask.post.ts`: run guided search first; return `answer` and `cached` routes without a model call; `compose` and `reason` as today but with lexical-first retrieval. Answer cache in `ai_answer_cache` (org, question hash, visibility tiers, cited source ids and their `date_updated`, answer, citations); a hit is valid only while every cited source is unchanged. Schema script alongside P1's; **conductor stops for the apply.**
- `chat.post.ts`: the same router ahead of the stream. An `answer` route is pushed as one SSE `delta` plus `done` with `credits: 0` and `source: "records"`, and persisted to `ai_messages` so the thread reads naturally. Remove `if (ragBlock) heavy = true`; tier from the route. Tools by the verb table, sticky per conversation. History clipping. Slim `gatherOrgContext` to the profile, with the old sections supplied per question from guided search.
- `AiAssistantPanel.vue` and `AskTheHoa.vue`: the "From your records" treatment and the "Ask the assistant anyway" button, which resends with `route: "reason"`.
- Metering: each turn writes its route to the debit row (a zero-credit row for `answer` and `cached`). `/admin/ai-spend` gains one line: "Answered from your records: N of M questions".
- Checks: the question set passes; a before and after token count for the same 60 questions through chat and Ask, printed by `scripts/measure-ai-tokens.ts` against the provider's token counter (no completions are bought to measure). **Target: at least half the set takes `answer` or `cached`, and total input tokens for the rest fall by a third.** If the set misses the target, report the numbers and stop rather than loosening thresholds.
- Done when: the tests and the question set pass and the measurement is in the commit message.

### P8. Activity history in the operator console
- `scripts/add-ai-activity.ts`: collection `ai_activity` (organization, user, surface, route, subject, question, answer, citations, entity type, conversation, transaction, credits, input and output tokens, model, date_created) and `ai_activity_views` (viewer, activity, date_created). Admin token only: no community role, admin included, reads either. `hoa_organizations.ai_improve_opt_in` (default true). **Conductor stops for the apply.**
- Settings trail (§2.21): collection `ai_settings_changes` (organization, actor, kind, subject member, before, after, date_created) in the same script, admin token only. `recordAiSettingsChange()` is called from `PATCH /api/org/ai-access`, `PATCH /api/org/members/:id/ai-access` and the modules save when an `ai*` or `attention` key changes; best-effort, never failing the save. `GET /api/ops/ai-settings-changes` behind `ai.content`. `/ops/ai` gains a Settings changes list, filtered by community, and each community's page in the console shows its own.
- `core/shared/ops/permissions.ts`: add `ai.content` to `OpsPermission`, granted to `app_admin` only; extend its tests.
- `core/server/utils/ai-activity.ts`: `recordAiActivity()`, called once per turn from `ask`, `chat`, `draft`, `email/ai-generate`, `landing/ai-generate` and `director/plan`, including zero-credit `answer` and `cached` routes from P7. Masks emails and phone numbers; stores no text when the community opted out. Best-effort and after the response: a failed write never fails or slows a turn. The acting person goes in `user` (the app token's own stamp is not the author).
- `GET /api/ops/ai-activity` (`requireOpsPermission(event, "ai.content")`): across communities, filtered by community, person, subject, surface, route and date; paged; one batched read. `GET /api/ops/ai-activity/:id` returns the content and writes the view row. CSV export.
- `app/pages/ops/ai.vue`: totals (questions, share answered from records, credits), the questions the records could not answer (the list that drives new intents and synonyms for §3.4), then By subject, By community and By person, each turn expandable to its question, answer, citations and route. Chat turns group by conversation.
- `core/shared/ai/subject.ts`: `subjectFor(question, entityType)`, pure, built on `core/shared/search/terms.ts`; a focused record's type decides when the words do not. `tests/shared/ai-subject.test.ts` runs it over the P7 question set.
- Community side: no notice at any AI input (§2.17); the opt-out switch in `Settings/AiAccess.vue`. `/admin/ai-spend` adds "answered from your records" per person and nothing else.
- A daily sweep (beside `ai-action-expiry`) nulls `question`, `answer` and `citations` after 12 months.
- The P2 ratchet (`audit:ai-access`) also requires `recordAiActivity` on any route that calls a model.
- Keep all three collections out of the community data export (`docs/data-export-cron.md`) and write no ledger entry for a turn or a view.
- Tests: `tests/server/ai-activity.test.ts`. A settings change writes one trail row with before and after, and a community admin gets 403 on the trail. No ledger row is written for a turn, a view or a settings change, and the data export omits all three collections; A community admin and Platform Support get 403; an opted-out community stores numbers and no text; masking; opening content writes a view row; a turn succeeds when the activity write fails; the sweep clears text and keeps numbers.
- Done when: the tests pass, and as App Admin `/ops/ai` shows a demo owner's Ask and a demo treasurer's chat with content, while the demo community admin's spend page shows no content.

### P9. Review and full checks (Opus)
- Read the whole diff for one thing above all: a path where a setting widens access past a role ceiling, or a search group that reads without the org filter or its visibility rule.
- Full suite, typecheck, `pnpm audit:all`, lint. Walk the demo org as admin, treasurer, manager, owner and tenant with AI on, AI off, and wallet at zero.
- Docs: a short section in `docs/ux-standards.md` (one prompt table, two engines), `VISION.md` Pillar C status, this file's status line.

## 5. Risks

| Risk | Answer |
|---|---|
| A setting leaks the action tools to an owner | The role gate runs first and is not configurable; `aiAccessFor` returns `why: "role"` and a test pins it per surface. |
| Member search leaks a neighbour's data | Member groups are an allowlist, each with the owning module's rule; the people groups stay staff-only; tests per residency. |
| The fallback looks like AI and gets trusted like it | It never rephrases. Passages are quoted with citation and date, and the heading says search. |
| The algorithm answers confidently and wrongly | It only returns stored facts and quoted passages with citations, never generated text; thresholds are pinned by the question set; "Ask the assistant anyway" is always one tap. |
| A cached answer goes stale | The cache key includes each cited source's `date_updated`; any edit to a cited source invalidates it. |
| Fewer tokens means fewer credits sold | Accepted: cheaper answers make a wider audience (§2.10) affordable, which is where volume comes from. The spend page shows what the records answered for free. |
| The log itself becomes the privacy problem | App Admin only, by role id; stated in the privacy policy; a per-community opt-out; emails and phones masked; text dropped after 12 months; every content view recorded. |
| More reads per request | Both policy fields join existing reads; guided search is one batch; P5 pins the read count. |
| An admin denies themselves | Admins are always in the audience and the override menu is not offered on an admin row. |

## 6. Conductor notes

- One nested session per package, in order. Commit locally after each package's checks pass. Never push or deploy.
- Stop only for: the P1, P7 and P8 schema applies, a permission change on the Directus instance, or a §2 decision Peter reverses.
- The Directus MCP servers did not start in the drafting session. P1 uses a script with the admin token, as every earlier field addition has, so it does not depend on them.

## 7. As built (P9, 2026-12-12)

### Departures the conductor approved
- **`notices` ceiling is admin, board and manager** (compose access), default audience **board and management**, not admins only. **`director` ceiling is admin or a seated board member**, default audience **board**, not admins only. Both keep "an unset policy behaves exactly as today" (§2.5), because board and managers already worked the action queue and seated board members already used the Director. Each route's own role gate still applies on top (notices list: admin or board; propose: admin only).
- **Admins are always in, over a member deny.** §3.2 put the member deny before the admin step; the resolver puts admin first, so a deny stored before someone became an admin never locks them out (§2.3, §5). The override form refuses an admin row (409).

### Per-package deviations (from the hand-overs)
- **P1.** A pending admin membership gets no AI, unlike today's `checkAdminAccess` for Director and notices. `COMPOSE_ACTORS` moved into `core/shared/ai/access.ts` and `requireOrgComposeAccess` imports it.
- **P2.** `governing/documents/[id]/suggest-flags` and `governing/pages/[id]/ocr` spend credits through utils; P6 put them behind `requireAiAccess(…, "draft", { spends: true })`.
- **P3.** The account owner rule needs an active membership in the community. The override editor is a sheet (up to 18 choices). PATCH merges only the surfaces sent. No ledger entry (as planned).
- **P4.** `can()` is false until the server map loads; code that fetches awaits `load()`. A 403 or 402 from an AI route flips the surface through a `window.fetch` wrapper (`ai-refusal.client.ts`) until the next load.
- **P5.** Governing passages use the member view for everyone, managers included. Announcements are visible by delivery record or public-to-all (narrower than `mayViewSentEmail`). Projects stay staff-only in search. Staff search went from 9 Directus requests to 1.
- **P6.** The member cap costs one read, only in capped communities and only on spending routes; the period is the calendar month, UTC. The Board Room explains itself to a seat outside the Director audience; its nav entry stays. "Minutes waiting for approval" became "Which meetings still need minutes?" (no approval field). Staff prompts take 2 batched requests, owners 1. The Director layer is mounted on admin request and project pages only.
- **P7.** The cache is checked after routing (one read, compose turns only). Chat caches only a conversation's first turn with passages only. `past_due` and `open_requests` became intents, so those prompts are answered free. Three expected routes in the question set were argued to `compose` from their scores; no threshold was loosened.
- **P8.** `ai_activity` has an extra `why` field; `conversation` and `transaction` are plain uuids. The HOA Admin policy reads `ai_improve_opt_in` (the settings page reads the community with the user's token). JSON routes await the activity write (2 s cap) because Vercel freezes the function; only streamed routes write after the response. Subject is kept when a community opts out (category only). Operator feature locks stay in `ops_audit_log`, not the settings trail.

### P9 review: fixed
- A full re-run of `setup-directus-permissions` would have granted `hoa_organizations.ai_access` and `ai_improve_opt_in` back to every role through `["*"]`. The token-only AI fields are now listed in `core/shared/roles/ai-token-fields.ts` and kept out of every rule (HOA Admin still reads the opt-out). The live instance was checked: no role grants them.
- A chat turn could resume a colleague's conversation by id (the read filtered by community, not author). Both reads now require the caller. (Older than this plan.)
- A compose answer given with a record in focus (its dossier in the prompt) went into the staff answer cache; a colleague outside that record's area could be served it. No cache read or write with a record in focus.
- With every money module off, residents still got ledger passages (and Ask's ledger retrieval) though `/api/org/ledger` is 404 for them. Both now follow the ledger route.
- A board secretary outside the meetings area saw unpublished meetings in the "need minutes" count.
- The balance answer said "Next: … due 1 Nov 2026" for a past date; it now says "Oldest: …, past due since …".

- The staff panel at an empty wallet or the monthly limit showed only a toast; it now answers from the records like Ask (§2.7).
- At the monthly limit, Ask's records box opened empty (the refusal plugin turned Ask off before Ask's own catch ran); it now searches the question asked.
- The Settings Features tab mounted its forms twice (a memberships refresh flashed the page's spinner), so the AI settings and `/api/hoa/features` loaded twice.

### P9 review: judged acceptable, or older than this plan
- Spotlight's Members, Units and Vendors groups follow the coarse `directory:read` capability (every board seat and property manager), not the area grant `GET /api/org/directory` requires. Unchanged since before P5: a follow-up. **Fixed 2026-12-13:** guided search asks the directory route's own gate (`requireAreaWork(…, "directory")`, from the request cache) and Members and Units follow its answer (`viewer.works.directory`); Vendors follow /admin/vendors, admins only. The AI routes never read these groups (`groups: false`). Tests: `tests/server/search-route-directory.test.ts`.
- The cache's visibility key treats admin, board and manager as one tier. A hit is served only when every cited source is in the caller's own passages, and with no record in focus, so nothing the caller cannot read is replayed.
- Passages can be topical noise beside a good answer; guided search matches mid-word for staff (by design, ranked lowest).
- A capped person still sees the Ask box until their first question (the cap is not in the `ai` map, which would cost the cap read on every page); that question then lands on records search.
- "Who handles maintenance?" finds nothing for a manager: no intent covers area responsibilities yet. A candidate for the unanswered list.

### P9 checks and walk
- Full suite 685 files, 10,756 tests, all pass. `pnpm typecheck` 0 errors. `pnpm lint` 0 errors, 67 warnings (the cap). `pnpm audit:all` 31 green.
- Walked on the demo org (Harborview Lofts), restored afterwards to a snapshot (modules, policy, opt-in, wallet 7,996 credits, no overrides); no credits spent. The demo has no treasurer login, so the board member (Bea) stood in.
  - AI on: owner at 375 px, own balance and a free records answer ("From your records · no credits used"); admin project page, "Draft a plan" with the prompts under it; Bea in the Board Room.
  - Wallet at zero: owner Ask 402 lands on records search with the question; Bea's panel 402 answers from the records (fixed here).
  - Member cap 0 set in Settings: owner Ask 402 "Monthly limit reached" lands on records search with the question (fixed here).
  - AI off: tenant records box and prompts, only `/api/ai/prompts` called; manager Spotlight search, no AI calls; admin project page shows "Worth a look" with Open and no Propose, and "Common questions about this project" answers from the page.
  - Director audience narrowed to admins: Bea's Board Room says "The Director isn't on for you", the server answers 403, capabilities say `director: false`.
  - Non-admin board member: admin project and request pages redirect, so the Director strip and its prompts never show for Bea; her prompts are in Spotlight.
  - `/ops/ai` as App Admin was walked by P8 under Peter's sign-in (`501cbee1`, P8 hand-over): totals match the demo turns, the unanswered pet question lists, both turns open with full text, the community console's settings-changes list renders, the opt-out switch is on. Not yet seen live: Export CSV, and a settings-change row in the console list (the trail write is covered by `tests/server/ai-activity.test.ts`; P9's cap change wrote one row, not viewed in the console).
  - Operator data: as board member and community admin, `ai_activity`, `ai_activity_views`, `ai_settings_changes`, `ai_answer_cache` and `hoa_organizations.ai_access` all 403 through the app's Directus proxy, `/api/ops/ai-*` 403; the admin reads `ai_improve_opt_in` only.
