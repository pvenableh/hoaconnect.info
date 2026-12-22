# M.1 schema change: `books_openings.year_to_date`

> **Superseded:** commit 6b81e63f (another session, on Peter's yes) already added this field and wired the writer. Do not run the script; it would only report "already there".

Needs Peter's direct yes in a schema session (plan §7 call 40). Not applied by S8.

## The change (one field, adds only)

| Collection | Field | Type | Null | Default |
|---|---|---|---|---|
| `books_openings` | `year_to_date` | json | yes | none |

Shape: `[{ fund: <finance_funds id> | null, kind: "income" | "expense" | "waived", category: string, cents: integer >= 0 }]`.
Null or empty means a start on the first day of the fiscal year. No relation, no index, no permission row
(`books_openings` is server-token only, `scripts/lib/desk-fields.ts` SERVER_ONLY_COLLECTIONS). No existing field, row
or policy is read or written.

## Script (written, not run)

`scripts/add-books-opening-year-to-date.ts`. It GETs `/fields/books_openings/year_to_date`; on 404 (or 403 for a
missing field) it adds the field; if it exists as json it does nothing; another type stops it. A dry run refuses any
non-GET.

```bash
pnpm tsx --env-file=.env scripts/add-books-opening-year-to-date.ts            # dry run
pnpm tsx --env-file=.env scripts/add-books-opening-year-to-date.ts --apply    # only after Peter's yes
```

(or `pnpm dotenv -- tsx scripts/add-books-opening-year-to-date.ts`, as the other `add:` scripts do.) Expected dry
run output: `+ books_openings.year_to_date (json, nullable)` then `1 change would be made.`

## After the apply

1. `pnpm generate:types`, then `pnpm snapshot:layout` (batched reads drop fields the snapshot lacks).
2. Add `"year_to_date"` to `OPENING_FIELDS` in `core/server/utils/opening-post.ts` and to the field list at
   `core/server/utils/ledger-writer.ts:82`, and pass it to `deriveOpening` as `yearToDate` (already accepted at
   `core/shared/ledger/books/derive-opening.ts:62`). Convert typed lines with `yearToDateLines`
   (`core/shared/ledger/books/year-to-date.ts`).
3. A small screen or script types the lines. Because the writer re-derives from stored rows, the entry then
   survives every rebuild.
4. Add `books_openings.year_to_date` to `core/shared/export/collections.ts` if that map lists fields.
5. Rows of 605 Lincoln and the real 1033 Lenox are not touched by the change; 1033's typed lines are entered
   later, from its old books, by someone in the app.
