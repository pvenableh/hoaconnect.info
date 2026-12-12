# Plan: AI access. Who gets the assistant, and a good answer for everyone who does not

> Drafted 2026-12-12 on `main` at `d0935b9c`. Status: **not started.**
> Builds on `docs/plan-phase6-owner-ai.md` (Ask the HOA), `core/shared/features/feature-state.ts` (org switches and operator locks) and `core/shared/search` (Spotlight).
> Run by a **conductor session** that hands each package to a nested session, one at a time, on local `main`, never pushing. It stops for the P1 schema apply and for any decision in §2 Peter changes.
> Models (carried over from plan-glass-shapes, change if wanted): conductor and the P7 review on Opus 5.5, every other package on Sonnet 5.5.

**Start with:** `You are the conductor for docs/plan-ai-access.md. Read that file, then run P1 to P7 in order, each in its own nested session, on local main, never pushing.`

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
12. **"Worth a look" notices are not AI and should survive AI being off.** `ai-notices.ts` is arithmetic over the community's rows: no model call, no credits. Today they sit under `ai_notices`, so the master switch throws away a free feature. Move the notices themselves to their own key, `attention` (on by default, outside the `ai` parent); `ai_notices` keeps only proposed actions and the daily sweep's proposals. With AI off a notice shows its fact and its Open link, never Propose. **Open call for Peter:** if "Assistant off" should mean these go too, drop this item and the strip shows prompts only.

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

## 4. Packages

Run in order. Each ends with its own checks and a local commit on `main`. Checks are sized to the change; the full suite and typecheck run once in P7.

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
- `GET` and `PATCH /api/org/ai-access` (admin or account owner). The GET returns the policy, the head count per group, and overrides with names. The PATCH validates through `normalizePolicy` and writes a ledger entry (board-visible) naming who changed what.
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

### P7. Review and full checks (Opus)
- Read the whole diff for one thing above all: a path where a setting widens access past a role ceiling, or a search group that reads without the org filter or its visibility rule.
- Full suite, typecheck, `pnpm audit:all`, lint. Walk the demo org as admin, treasurer, manager, owner and tenant with AI on, AI off, and wallet at zero.
- Docs: a short section in `docs/ux-standards.md` (one prompt table, two engines), `VISION.md` Pillar C status, this file's status line.

## 5. Risks

| Risk | Answer |
|---|---|
| A setting leaks the action tools to an owner | The role gate runs first and is not configurable; `aiAccessFor` returns `why: "role"` and a test pins it per surface. |
| Member search leaks a neighbour's data | Member groups are an allowlist, each with the owning module's rule; the people groups stay staff-only; tests per residency. |
| The fallback looks like AI and gets trusted like it | It never rephrases. Passages are quoted with citation and date, and the heading says search. |
| More reads per request | Both policy fields join existing reads; guided search is one batch; P5 pins the read count. |
| An admin denies themselves | Admins are always in the audience and the override menu is not offered on an admin row. |

## 6. Conductor notes

- One nested session per package, in order. Commit locally after each package's checks pass. Never push or deploy.
- Stop only for: the P1 schema apply, a permission change on the Directus instance, or a §2 decision Peter reverses.
- The Directus MCP servers did not start in the drafting session. P1 uses a script with the admin token, as every earlier field addition has, so it does not depend on them.
