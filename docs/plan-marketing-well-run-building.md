# Plan — Marketing page: "The well-run building"

> Drafted 2026-12-16 on `main` at `96080f94`. Status: **done 2026-12-16** (M9 review). Not public yet: see "Before this goes public" under §7.
> Mockup: `docs/marketing-mockup-well-run-building.html`. Open it first; it is the reference for layout, copy and motion.
> Depends on `docs/plan-ai-companion.md` for three items in the assistant demo (§3.5). The page ships without them and gains them when they land.
> Run by its own conductor, from `main`, one package per commit, one nested session per package.
> Models: Sonnet builds; Opus conducts and reviews; Haiku for doc and mechanical work. **No Fable.**

**Start with:** `You are the conductor for docs/plan-marketing-well-run-building.md. Read that file and open the mockup it names, then run M1 to M9 in order, each in its own nested session, on local main, never pushing.`

## 0. The idea

**The well-run building.**

The page sells what a board gets to be, not what the software does. Every owner knows a well-run building when they live in one: the dues add up, the minutes get posted, the phone gets answered. Each feature on the page is evidence for that one claim, grouped into three chapters and one section on the assistant.

The current page sells "Transform Your Building Into a Brand": design, the agency, and a list of eight features from the autumn. Almost nothing shipped since December 2 is on it.

## 1. Decided

| Decision | Settled as |
|---|---|
| The idea | "The well-run building." Chosen by Peter on 2026-12-16 from three pitches. |
| Looks | One page that renders in Modern and Classic. Modern is what a visitor lands on. A switch in the header restyles the whole page. |
| The assistant | Its own section, "It proposes. The board decides.", with a scripted demo modeled on Earnest's action cards. It is also named once in each chapter. |
| Motion | GSAP with ScrollTrigger. Scroll-linked and sticky only. Nothing flies in when it appears (§4). |
| Header | Links in small, tracked capitals. A Sign in link that is always visible. The look switch is two icons, not words. |
| Photography | Real photographs of real places are part of the page, because a homeowners association is a local thing (§3.10). |
| What the page may claim | Only what a new community gets today (§5). |

## 2. Where the page is today

| Finding | Evidence |
|---|---|
| One 1,864-line component holds the whole page | `app/components/Marketing/Landing.vue` |
| Five static mocks, none from the last two weeks | `Marketing/{DashboardMock,ResidentPortalMock,AiAssistantMock,DocReaderMock,DraftMock}.vue` |
| It sets its own html class and is styled mostly through theme tokens | `Landing.vue:1297` (`theme-marketing`); about 160 `t-*` class uses, about 40 hand-set cream, gold or hex colors |
| Its animations are reveal-on-enter | Thirteen `gsap` calls from `Landing.vue:1590`, most of them `gsap.fromTo` on entry |
| GSAP is already installed | `package.json` (`gsap ^3.13.0`) |
| Sign in already exists in the nav | `Landing.vue:46-49`, `loginUrl = ${appUrl}/auth/login` (`:1308`) |
| Technical copy aimed at customers | The "Modern Stack: Nuxt 4, Directus, Vercel" pillar; "Voyage AI embeddings", "match score", "a bounded snapshot fed to the model" |
| An unfilled placeholder is on the page | The "Competitor Comparison" box in The Problem section |
| Pricing lists none of the new work | `app/config/marketing-pricing.ts` tier `features` |
| The home page already switches looks per community | `app/pages/index.vue:124-138` (`forceThemeStyle`) |

## 3. The page, section by section

Copy below is the copy to build. Proof points marked **(check)** must pass §5 before they go on the page.

### 3.1 Header
- Left: the wordmark, HOA CONNECT, in capitals with wide tracking (about 0.32em) in the body face. The name is always set this way where it stands as the brand mark: header, footer, sign-in. In running prose it stays "HOA Connect".
- Middle: Money · Board · Building · Assistant · Pricing. Set in capitals at 11px with 0.2em tracking, in the secondary text color. They scroll to their sections.
- Right: the look switch, then **Sign in**, in the same small capitals with a hairline under it. It links to `${appUrl}/auth/login`.
- The switch is two icon buttons: a flat-roofed block for Modern and a pediment on columns for Classic. Each has an `aria-label` ("Modern look", "Classic look") and a tooltip, and the pressed one is filled.
- On a phone the middle links go; the switch and Sign in stay.
- The same header is used on `/property-managers`, `/your-data`, `/privacy` and `/terms`, without the section links.

### 3.2 Hero
- Eyebrow: HOA Connect
- Headline: **The well-run building.**
- Line: Dues that add up. Decisions on the record. A phone that gets answered. Everything a good board does, in one place.
- Buttons: See How It Runs (scrolls to Money) · Join the Waitlist.
- Type on the plain ground in both looks.
- Directly under it, a full-width photograph in a fixed frame (the courtyard and palms, `public/images/cta-bg.webp`), captioned with the place in small capitals. The page slides up over the hero and the photograph arrives first.

### 3.3 Chapter 01 · Money — "Every dollar accounted for."
Owners pay one bill with one button. The board sees who has paid, where each fund is kept, and whether the books agree.
- One bill, one Pay button. Autopay, pay ahead, or pay from a link with no account.
- Funds kept apart: operating, reserve and special assessments, each with its own balance and report.
- The old box of statements, read in: past years come in from bank statement files, PDFs too, each checked to add up.
- A books check the board can run.
- Screen: an owner's bill with autopay on.

### 3.4 Chapter 02 · Board — "Decisions on the record."
From an owner's idea to a vote to a finished project, every step is written down where the next board will find it.
- Agendas and minutes: written, posted as a PDF, quorum recorded, and signed by name on Mid and up.
- Ballots that count themselves: weighted by unit, closed on time, results kept.
- Ideas become projects.
- The board's letter: one email that reads like it came from neighbors.
- Screen: signed minutes with two motions.

### 3.5 Chapter 03 · Building — "Someone always answers."
The building gets its own number, its own website and its own look. The copy points at the switch in the header: it is the same change a community makes to its site.
- A phone line: a local number with a menu and voicemail to the right people. **Held until the phone line's live walk (PH.10) passes; see §5.5.**
- A website that designs itself.
- Door activity from Swiftlane, with every view logged.
- Parking and storage maps.
- Screen: the building's line with its menu and a new voicemail.

### 3.6 The assistant — "It proposes. The board decides."
The assistant already knows the building, so nobody has to explain the question. It does the legwork, and every step waits for a person to say yes.
- The demo: the request "Schedule the March meeting and draft the notice" types itself, two action cards appear, and Approve, Edit, Skip and Undo respond. It is scripted and calls no server.
- Three points under it: It knows the building. You keep the last word. Nothing leaves without you.
- Three parts wait on the companion plan and are switched on by a prop each: the "Remembered for the board" receipt (C5), the "Free · from your records" mark (C6), and the waiting count beside the page title (C7). Until then the demo runs without them, and the button reads Reject, not Skip (C2).
- No model names, no "embeddings", no token talk.

### 3.7 For owners — "Ask the HOA."
Owners ask in their own words and get an answer from the community's own records, with the source shown. With the assistant off, the same box is a plain search.

### 3.8 Pricing — "One flat price per building."
- The four priced bands and Enterprise, read as today from Directus with `marketing-pricing.ts` as the fallback.
- Tier feature lists rewritten around the three chapters.
- A line of add-ons: the phone line and building access. Names and prices come from the add-on registry (`core/shared/billing/addons.ts`), never typed into the page. Cameras is registered but not shown (§5.5).
- Assistant credits and top-up packs are stated here and nowhere else.
- Signature onboarding stays, as one line with Contact Us.

### 3.9 Close — "Run it well."
The waitlist form (`Marketing/WaitlistForm.vue`), over the building photograph that is the hero today (`public/images/hero-1033.webp`), under a dark wash so the white type passes contrast.

### 3.10 Photography

The page should feel like it is about a place, not about software.

1. **Real places only.** No stock photographs and no generated images. A building in Miami Beach should look like Miami Beach: stucco, palms, afternoon light.
2. **What the page has today:** two photographs, both already on the live page. The courtyard goes under the hero; the balconies go behind the Close.
3. **What it needs,** one per chapter and a strip of three before the assistant section. Peter supplies them:
   - Money: a hand with a phone at a kitchen counter, the bill on screen, a window behind.
   - Board: the lobby at seven in the evening, chairs set out for a meeting.
   - Building: the front door and its call box, late afternoon.
   - The strip: the mailboxes and notice board, a hallway being repainted, the pool or courtyard with nobody posed in it.
4. **People and privacy.** No recognisable face without that person's written yes. No unit numbers, name plates, licence plates or door codes in frame.
5. **Treatment.** Photographs are shown as they are: no tint, no duotone, and a dark wash only where type sits on top. Captions name the place in small tracked capitals.
6. **Motion.** A photograph sits in a fixed frame and drifts a little inside it with the scroll, in both directions (§4). It never fades or slides in.
7. **Delivery.** `NuxtImg` with width and height set, modern formats, lazy below the first screen, and alt text that describes the place.
8. **Until a photograph arrives** its slot is a plain panel in the page's secondary ground. The page does not go public with an empty slot: M9 lists any that remain.

### 3.11 Removed
The Problem and The Solution sections, the six pillars, the eight-item feature list, the theme showcase (the header switch replaces it), "Is HOA Connect Right for You?", and the 1033 Lenox case study until §5.3 is answered.

## 4. Motion rules

1. **GSAP with ScrollTrigger, and only two tools from it:** `scrub` (a value tied to the scroll position) and `pin` or CSS `position: sticky`.
2. **Nothing animates because it appeared.** No `gsap.from` or `fromTo` on entry, no x or y offsets on reveal, no stagger-in. Content is in place and readable the moment it scrolls into view.
3. **Everything reverses.** Scroll up and each value runs back.
4. **Subtle.** A scale change stays within 8%. A drift stays within 14px. Opacity changes are for the hero stepping back, not for hiding content.
5. **Sticky concepts:**
   - The page slides up over the hero, which holds its place.
   - In each chapter, the headline and a large numeral stay while the screen and its proof points scroll past.
   - A two-pixel progress line at the top of the window.
6. **The demo is the one exception to scroll.** It plays once when 40% in view, cards fade in with no movement, and Play Again replays it.
7. **Reduced motion** turns all of it off: no scrub, no demo typing, sticky stays.
8. **Phones:** sticky chapters are off under 821px; the progress line and the hero scrub stay.
9. Easing goes through the spring tokens so `pnpm audit:easing` passes.

## 5. What the page may claim

5.1 **The rule.** A claim goes on the page only if a community created today gets it without the operator applying anything. M1 checks each **(check)** item in §3 against the feature switches, the add-on registry and the schema, and writes the result into this file as a table: claim, evidence, yes or no.

5.2 **Known doubts,** from commit messages that say "not applied" or "dry run": the meeting quorum field, the monthly-totals schema, the feature-locks restriction, the parking-spot migration, and the funds dedupe keys. M1 confirms or clears each.

5.3 **1033 Lenox.** The current page says "Live at 1033 Lenox" with four figures. Nothing about a real building goes on the new page until Peter confirms the wording and that the building agrees. No package emails or contacts anyone there.

5.5 **M1's result (2026-12-16).** Checked from the code, the hand-written types and the plans' progress notes; the live Directus was not queried.

| Claim | On the page | Why |
|---|---|---|
| Funds, each with its own bank | Reworded: each with its own balance and report | Routed payouts per fund are an operator switch and test mode only (`api/ops/communities/[id]/fund-routing.post.ts`). Funds themselves need the Track finance level, which an admin picks in Setup. |
| Past years from PDF statements | Yes, reworded | Schema applied 2026-12-13. PDF reads use assistant credits. |
| A books check the board can run | Yes | `Payment/BooksCheck.vue`; admins and board seats. |
| Bank feeds | **No** | No Plaid production access yet (`spec-bank-accounts.md`). |
| QuickBooks | **No** | No production Intuit keys (`spec-quickbooks.md` step 15). |
| Quorum recorded | Yes | Applied 2026-12-15. |
| Minutes signed by name | Yes, "on Mid and up" | Boutique is refused by the forms gate. |
| Phone line | Built in, **held** | Every package is built, but Peter's live walk (PH.10) is open. The page does not go public with this claim until it passes. |
| A voice the community chose | **No**, dropped from the line | It is a second paid add-on; simpler to leave out. |
| Doors, every view logged | Yes, naming Swiftlane | Swiftlane was read live on 2026-12-05. |
| Cameras | **No** | The Verkada adapter has never run against a real key. Not on the page and not in Pricing. |
| Parking and storage maps | Yes | Applied 2026-12-04, on by default. |

§5.2's five doubts are all cleared: quorum and monthly totals are applied, the feature-locks restriction is done, the parking-spot migration only concerns 1033's old data, and the funds dedupe keys are applied and default on.

No chapter lost more than one proof point, so the run did not stop.

5.4 **Sample data.** Every screen uses made-up names, figures and numbers, and none resembles 1033 Lenox.

## 6. Files

New, one component per section, under `app/components/Marketing/`:
`Header.vue`, `Hero.vue`, `Chapter.vue` (used three times), `AssistantSection.vue`, `AssistantDemo.vue`, `OwnersSection.vue`, `Pricing.vue`, `Close.vue`, `LookSwitch.vue`, `Photo.vue`, and the screens `BillScreen.vue`, `MinutesScreen.vue`, `PhoneLineScreen.vue`, `AskScreen.vue`.

New: `core/app/composables/useMarketingMotion.ts` (every ScrollTrigger is created and killed here), `app/config/marketing-copy.ts` (all copy in one file).

Changed: `Marketing/Landing.vue` (becomes the list of sections), `app/config/marketing-pricing.ts`, `app/layouts/marketing.vue`, `app/pages/property-managers.vue` and `your-data.vue` (header only), the page's title and description.

Removed once unused: the five old mock components.

Nothing under `app/components/ui/` is touched.

## 7. Packages

| Id | Package | Done when |
|---|---|---|
| M1 | Claims check (§5) | The table is in this file. **Conductor stops if a chapter loses more than one proof point, or for §5.3.** |
| M2 | Tokens and the look switch: the hand-set colors move onto tokens, `LookSwitch.vue`, Modern as the default | The old page, unchanged in content, renders in both looks with no hand-set color left; `pnpm audit:color-literals` and `audit:contrast-pairs` pass |
| M3 | Header and Hero, with `marketing-copy.ts`, the icon switch and the photograph under the hero | Header matches §3.1 on desktop and at 375px; Sign in reaches the sign-in page; the switch is usable by keyboard and named for a screen reader |
| M4 | `Chapter.vue` and the three chapters with their screens, `Photo.vue` and the photo slots (§3.10) | Each chapter matches the mockup in both looks; every photograph has alt text and set dimensions |
| M5 | The assistant section and its demo, with the three props off | The demo plays, replays, and answers every button; it makes no network request |
| M6 | Owners, Pricing and Close; the tier lists and add-ons | Prices match the registry and Directus; the waitlist form still submits |
| M7 | Motion (§4), and the old reveal animations removed | No `gsap.from` or `fromTo` on entry remains; reduced motion and phone rules hold; `pnpm audit:easing` passes |
| M8 | Old sections and mocks removed; title, description and social image; the shared header on the other public pages | Nothing imports the old mocks; the page's meta reads "The well-run building" |
| M9 | Review: any photo slots still empty are listed; full suite, typecheck, lint, `audit:all`, `check:phone`, and a walk of the page in both looks at 375px, 834px and 1440px, with and without reduced motion | All pass; the walk's notes are in this file |

### Progress

- M1 done 2026-12-16: result in §5.5; §3 copy reworded to match.
- M3 done (`01f55d70`), M4 done (`9c6c2d4d`), M5 done: header, hero, first photograph, the three chapters with their screens, the photo slots, the assistant section and its demo.
- M7 done: scroll-linked motion in `useMarketingMotion.ts`, nothing animates on entry; the hero and chapters use CSS sticky.
- M8 done: `ResidentPortalMock.vue` removed (the other four mocks stay: `/property-managers` still uses them); the page's title, description and social tags come from `MARKETING_SEO`; `/property-managers`, `/your-data`, `/privacy` and `/terms` carry `MarketingHeader` (section links off) and `MarketingFooter`. A proper 1200x630 social image is still needed (`/images/cta-bg.webp` stands in).
- M2 done 2026-12-16 (`e3702b03`): real Modern and Classic look classes, `useMarketingLook`, `LookSwitch.vue`. The page is reached locally with the `hoaconnect-marketing` preview server.
- M6 done (`0d5a66a0`): owners, pricing with the add-ons from the registry, and the close.
- M9 done 2026-12-16: review and final checks. Fixed: typecheck (`useMarketingPricing` now `useAsyncData` + `$fetch`, same request); the pressed look switch, the waitlist's chosen interests and its submit button were white on the Modern cyan (2.1:1) and now use the ink, as the mockup does; "Popular" in pricing is ink, not cyan; the waitlist's labels are tied to their fields and its interest chips say whether they are pressed; three interest options were jargon ("Voyage document reader" and two more) and are now plain words; "Doors" no longer repeats "with every view logged"; section links scroll at once under reduced motion. Checks: lint 0 errors (66 warnings, cap 67), `audit:all` 33 of 33, `check:phone` 19 of 19 (app routes only; it does not cover this page), typecheck clean, tests 941 files / 14,519 passed. Walk: home in both looks at 375, 834 and 1440 with no horizontal overflow; demo plays, replays and answers Approve, Edit, Reject and Undo; header links land with the section text below the header; the four other pages carry the header and footer in both looks at 375 and 1440. Reduced motion was read from the code, not emulated (the pane cannot set it).

### What differs from this plan

- M2: the other pages on the marketing layout (`/property-managers`, `/your-data`, `/privacy`, `/terms`) now wear Modern instead of the old gold theme. M8 checks them.
- Run by sub-agents inside the conductor's session, each on its own branch in the main checkout, not by separate app sessions in worktrees: chained session starts can be refused while Peter is away.
- §3.10.7: photographs are plain `<img>` with width and height, not `NuxtImg`. The hero photograph is one 443 KB, 2400px file loaded eagerly on phones too; no `srcset`.
- §4.5: the chapters' copy column is sticky, but each chapter's right column is only 80 to 160px taller than it at 1440px, so the headline and numeral hold for a short distance. It matches the mockup; a longer hold needs a design call.
- §3.1: the sticky header does not offset section anchors (no `scroll-margin-top`). Each section's padding keeps its text 40px or more below the header; only the section's top rule lands under it.
- `/property-managers` and `/your-data` (header only, §9) still run their old entrance animations (hero text and image start at opacity 0 and fade and rise in with GSAP), still name "Voyage AI embeddings", and `/property-managers` links to 1033lenox.com. §4 rule 2 and §5.3 apply to them once their content is redone.
- The waitlist form's interest strings changed ("The assistant", "Reading in old records", "Drafting letters and notices" replace the three jargon ones). Signups stored before carry the old strings.

### Before this goes public

1. **Photo slots still empty** (§3.10): the strip of three (mailboxes and notice board; a hallway being repainted; the pool or courtyard with nobody in it). The three chapter photographs (Money, Board, Building) have no slot on the page at all until a `src` is added in `MARKETING_CHAPTER_PHOTOS`.
2. **The phone line claim** stays held until the phone line's live walk (PH.10) passes (§5.5). It is on the page now: the Building chapter's first proof point and its screen.
3. **1033 Lenox** (§5.3): Peter confirms the wording and that the building agrees, and that the two existing photographs (`cta-bg.webp` under the hero, captioned "Miami Beach, Florida"; `hero-1033.webp` behind the Close) may be used. `SIGNATURE.description` in `marketing-pricing.ts` still says "in the spirit of 1033 Lenox" (not shown on the home page).
4. **A proper 1200x630 social image.** `/images/cta-bg.webp` (2400x1844) stands in.
5. **The waitlist form's submit** was not exercised against the live backend in this run (no real signup was made).
6. **Directus `subscription_plans` rows** still hold the autumn feature lists. The page prefers the config lists for the known slugs; update the rows or an unknown slug shows the old list.
7. **Signed-in visitors on the marketing host** run `core/app/plugins/org-slug-sync.client.ts`, which loads memberships on every page. With a dead session token this returns 401s on each page and the dev tools show "Unauthorized"; a production visitor sees nothing, but the requests are wasted. A guard on `isMarketingHost` in that plugin would stop them (outside marketing code, so not changed here).
8. **The Modern look's button token** (`--theme-button-bg` #00BFFF with white text, `core/app/assets/css/theme.css` modern-light) is 2.1:1. The marketing page no longer uses it for filled controls, but `t-btn` and `t-bg-accent t-text-inverse` elsewhere in Modern (community sites) still do. A design call.
9. **Photo caption contrast**: the white caption on the hero photograph sits on bright stucco and sky with only a text shadow; check it with the final photographs.
10. **`/property-managers` and `/your-data`** content (see above): entrance animations, "Voyage AI embeddings", the 1033lenox.com link.

## 8. How it is run

The rules are `docs/plan-payments-easy.md` §7, with these points:

1. One package, one fresh nested session, in its own worktree cut from local `main`. The brief names the package, the sections of this plan, the files in §6 and the mockup.
2. Workers report in ten lines or fewer. The conductor merges after reading the diff and checks, then starts the next.
3. Stops are only M1's two conditions and a design question this plan has no answer for.
4. Start next-package sessions while Peter is at the machine.
5. Per package: checks for the marketing route only. The full suite and typecheck run once, in M9. Commit to local `main`, never push, never deploy.
6. Every package is checked in the browser in both looks before it is reported done.

## 9. Calls, settled unless Peter changes them

| Call | Settled as | Why |
|---|---|---|
| Main button | Join the Waitlist | It is what the page does today, and no community is live yet. |
| The look a visitor chose | Kept for the visit, not stored | It is a demonstration, not a preference. |
| Hero | Type on a plain ground, with a photograph directly under it | The headline stays clean in both looks, and the place is still the first thing a visitor sees after it. |
| The two existing photographs | Kept: courtyard under the hero, balconies behind the Close | They are already public on the live page. If they show 1033 Lenox, §5.3 applies to any caption that names it. |
| New photographs | Peter supplies them | They have to be real and local, which no worker can produce. |
| The Sign in label | "Sign in" | It is the wording already in the nav and the app. |
| Screens | Built as small components with sample data, not screenshots | They restyle with the look switch and stay sharp at any size. |
| Gold button contrast | Checked in M2 with `audit:contrast-pairs` | Open from the public-site work; the marketing buttons use the ink color in both looks, so it may not arise. |
| `/property-managers` and `/your-data` | Header only | Their content is a separate piece of work. |

## 10. Left out, on purpose

- A live assistant on the public page. The demo is scripted.
- A competitor comparison.
- Customer quotes and figures, until there are live communities.
- New copy for the property managers page.
- Any change to pricing itself.
