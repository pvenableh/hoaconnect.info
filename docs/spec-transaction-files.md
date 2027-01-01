# Files on past payments

Invoices, receipts and check images on the bank rows in Past Years, and the
ones owners may open on Finances. Agreed with Peter on 2027-01-01: vendor
invoices visible to owners, sensitive files board only.

## 1. Why

Receipts exist only on expenses. A row before the books start belongs to Past
Years and cannot become an expense, so its papers had nowhere to go.

## 2. Rules

- A file is an invoice, a receipt, a check image or another document. It
  changes no figure, so a closed or shared year still takes one.
- A payment can have several files. A file can be for up to 24 payments.
- Each file has one switch, **Owners can see this**. It starts on for an
  invoice, and for a receipt whose payment names a vendor. It starts off for:
  - a check image (account and routing numbers) and any other document;
  - anything on money in, a home's payment or a refund to a home;
  - anything in Legal and professional (this includes accountants);
  - a payment whose bank text holds a member's first and last name.
- The board can change any switch. Turning one on asks first.
- Calling a file a check image or another document turns its switch off.
  So does adding it to a payment where it would start off.
- Owners can open a file only when its switch is on **and** every payment it is
  for is in a month shared with them, in a fund they see, **and** owners can
  see Finances.
- Owners never get the file's own name or the bank's words: both can name a
  person. They get the date, the amount and what it was for. The vendor's name
  is listed only when owners can see vendors. An invoice shown to owners still
  has the vendor's name printed on it.
- No file is sent to an AI model.

## 3. Schema

`pnpm add:transaction-files` (dry run; `--apply` writes). Two collections,
server token only, no policy rows.

| Collection | Holds |
| --- | --- |
| `transaction_files` | the file, its kind, `owners_see`, who chose that and when |
| `transaction_file_rows` | document → bank row, with `row_text`, what the row said |

Removing a statement empties `row`; the file stays and can be put on another
payment. After an apply: `pnpm snapshot:layout`, then `pnpm generate:types`, and
add both collections to `core/shared/export/collections.ts` (full copy only).
Before it, the screens show nothing new and writes answer 409 `not_ready`.

## 4. Who

| | Read | Attach, change, remove |
| --- | --- | --- |
| Admin, Treasurer and others who label, bookkeeper | yes | yes |
| Others who read Past Years | yes | no |
| Past books helper | no | no |
| Owner | §2's rule, on Finances only | no |
| Tenant | no | no |

Files carry the mark `record-transaction-file`. The asset proxy, file lists and
email attachments refuse it; only the routes here open one. Photos (JPEG, PNG,
WebP) and PDFs up to 4 MB.

## 5. Finances

"Invoices and receipts": payments with a file, newest first, following the
page's year, month and fund. The board sees the same list with "Not shared with
owners yet" where that is so. It is the board's preview.

## 6. Past Years

A row shows "2 files" beside its notes. Note or Ask gains Attach a File, which
opens the row's panel: the files, then the form. The form shows the chosen file
and says what owners will see before it is sent.
