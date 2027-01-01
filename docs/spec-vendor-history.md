# Vendor history: people, proposals, contracts and payments

A board should be able to look up every company it ever called: who to ask for,
what they quoted, what was decided, and, where they were hired, what was paid
under which contract.

## Where a vendor stands

`hoa_vendors.status` has one more value, `reference`: on file and never hired.
Such a vendor is in no picker, no member list and no routing. It is offered on
an expense only once its name is typed, so it is not added twice; recording
money to it makes it active, and so does a proposal marked **Went ahead**.

The list says Hired or Never hired, and **Gave a price** when there is a
proposal. A payment or an accepted agreement always reads as hired
(`standingOf`, `core/shared/vendors/history.ts`).

## What is stored

- `vendor_contacts`: the people at a vendor. The vendor's own contact fields
  stay as the main way to reach it, and still drive notices.
- `vendor_records`: a proposal, contract, change, invoice, license, insurance or
  other paper, with its price, dates, outcome, what to remember, its file and
  its project. The file is optional. `import_key` keeps an import from adding
  one twice.
- `vendor_record_payments`: a past bank row or an expense made under a record.
- `hoa_vendors.services` and `hoa_vendors.referred_by`.

All three collections are server token only.

## Nothing twice

- Payments are not stored: they are the bank rows labelled with the vendor in
  Past Years, rows connected to its records, and its paid expenses.
- An invoice for a payment in Past Years belongs on that payment
  (`transaction_files`), and shows on the vendor through it. An `invoice` record
  is for one with no payment in the books.
- Connecting a payment changes no figure and no label in Finances.

- A project lists its proposals and contracts on its Overview (admin project page,
  `projectRecords`), for those who may read a vendor's page. A project file that is
  the same document is not listed there a second time; the Files tab still has it.

## Who

Read by admins and board seats (the vendor page opens for both), written by admins (`vendor-history.ts`). A file
is marked `record-vendor`, filed in Records › Vendors, and opens only through its
own route; file lists and the shareable export leave it out.

## Switching it on

`pnpm add:vendor-history` (dry run), then `--apply`, `pnpm snapshot:layout`,
`pnpm generate:types`. Until then the vendor page shows payments only.
Importing a folder: `pnpm import:vendor-history <list.json>` (dry run by default). The list
stays beside the files, not in this repository: it names people and their numbers.
