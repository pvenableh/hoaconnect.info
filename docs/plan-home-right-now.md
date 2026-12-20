# Home: "Right now" — a study and the change (2026-12-19)

_Why: Camila opened the home signed in as Peter (the app admin, every hat) and found it a little
overwhelming. This is a study of what that home asks of a person, role by role, and the change made
from it. It builds on the hybrid home (`docs/plan-home-hybrid.md`): the stack, the tiles and What's
new stay; what changes is the top of the page, the tiles' wording, and how several hats are shown._

## What the home asks of a person today

Walked as Avery (Admin · Board member · Owner) on Payments Test HOA, desktop:

| Band | What it shows | What's hard |
|---|---|---|
| Header | "Good evening, Avery", hats line, Ask, New ▾ | Fine. |
| Next meeting | Title, date, Agenda | Fine. |
| Needs you · 1 of 4 | One card at a time, Later, See all 4 | You see **one** thing. To know the state of the building you swipe through four cards that mix three hats (an admin's overdue charges, an owner's dues, a board approval). |
| Your tiles | Past due $0, Balance Paid up, Open requests 2, Collected $2,180 | Numbers without a verb. "Past due $0" sits beside "Balance Paid up": one is the community, one is my own home, and nothing says which. A tile opens a page but never says what you would do there. |
| What's new | Announcements, documents | Fine. |

Three findings:

1. **No one-look answer to "how is the building right now?"** The stack is built for doing, one card at a
   time; nothing summarises the whole situation with a green / amber / red read.
2. **Several hats blur together.** The app admin holds every hat, so their home merges the community's
   books with their own unit. "Hats add, never switch" keeps every card, but it gives no way to look at
   one side at a time.
3. **Tiles don't say what to do.** Each is a number and a link, with no plain next step.

## The change

### 1. "Right now" — the building's situation, at the top, for every role

A short list right under the header. Each row is one plain sentence, a status dot, and **one button**:

```
RIGHT NOW AT PAYMENTS TEST HOA                     2 need attention
● 3 charges are past due, $1,240 in all            [ Follow up ]
● 2 requests open, none waiting long                [ See requests ]
● 1 vote open, 4 of 12 homes have voted             [ See the vote ]
● Board meeting Wed, Dec 23 at 7:00 PM              [ Open ]
✓ Everyone has acknowledged the latest notices
```

* Red first, then amber, then the rest; good news collapses into calm green rows with no button.
* Built from the same reads as the tiles (one read each, shared), so it costs no extra requests when a
  tile shows the same fact.
* Rows per role (only those whose module is on):

| Role | Rows |
|---|---|
| Admin | Past due · Open requests · Open votes · Acknowledgments · Contracts ending · Next meeting |
| Manager | Your queue · Oldest open request |
| Board | Past due · Open votes · Funds · Contracts ending · Next meeting |
| Team | Due this week · Waiting in your areas |
| Owner | My balance · My notices · My votes · My requests · Next meeting |
| Tenant | My notices · My requests · Next in the building |

### 2. "Show" — one side at a time for people with several hats

When a person runs the community **and** lives in it (any of admin, manager, board, team plus owner or
tenant), the header gets a small segmented control: **Everything · Community · My home** ("The building" clashed with the Building feed tab above it).
It filters Right now, the stack and the tiles to that side, and is remembered per community on this
device. One hat, no control. Default: Everything (nothing hidden unless the person asks).

### 3. Tiles say what to do

Every tile gets a plain next step under its number ("Follow up ›", "Pay now ›", "Vote ›") and opens
the page where that step is done. The band is renamed **At a glance**; "Edit tiles" stays.

### 4. New tiles (widgets)

| Tile | Who | Says | Button |
|---|---|---|---|
| Open votes | Admin, board | Votes open and the soonest one's turnout | See votes |
| Your votes | Owner | Votes waiting for you | Vote |
| Funds | Admin, board, owner | Money held in the community's funds; reserve progress | See funds |
| New requests | Admin, manager | Requests in the last 7 days | See requests |
| Your notices | Owner, tenant | Notices to acknowledge and forms to sign | Read them |
| New neighbours | Admin, board | People who joined in the last 30 days | See members |

## Left as it is

The stack, its sheets and gestures; What's new; the tile editor and cap of six; the ambient backdrop.
