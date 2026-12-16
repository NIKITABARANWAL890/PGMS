# Phase 3 — What We Actually Built

Money: monthly invoices with several line items, partial payments, outstanding
balances, security deposits, and the tenant seeing the same numbers. No online
payment gateway, no automatic invoicing, no PDF receipts (per the plan).
`plan.md` in this folder records the review of the original spec: 18 changes,
and why.

## 1. Owner
- **Bills & Payments** in the left nav (any property) and a **Bills** tab inside each
  property. Pick a month to see billed, collected, still to collect, and overdue.
- **+ New invoice**: choose a tenant, month, due date, then charges. Rent is prefilled
  from the tenant's rent (edit it for a part-month stay), and you can add electricity,
  mess, or an "other" charge. An "other" line may be negative, as a discount.
- **Generate rent for all**: one rent-only invoice per tenant who has moved in, skipping
  anyone already billed that month. Owner-triggered, never automatic.
- **Invoice page**: the bill (Rent / Electricity / … / Total / Paid / Balance), its
  payments, **Record payment** (partial is fine; it refuses more than the balance),
  **Edit** and **Void** (only while nothing has been paid), and **Reverse** on a payment.
- **Who owes money**: tenants with a balance, most overdue first.
- **Tenant page**: a Security deposit card (required / collected / pending, collect in
  instalments, reverse an entry) and a link to bills.

## 2. Tenant
A **Bills** page: the current bill in the plan's format, earlier bills, full payment
history (reversals shown, without the owner's private reason), and their deposit. "My stay"
shows a one-line glance at the bill.

## 3. Rules the server enforces
- **One calculation.** Every figure comes from `app/services/billing.py`. Owner and
  tenant views are served by the same code, and a test compares them.
- **Status is never stored.** unpaid / partial / paid / overdue / void are derived from the
  items, the live payments and today's date in India, so they cannot drift and "overdue"
  needs no nightly job.
- **No over-payment, even by two people at once** (the invoice row is locked while a
  payment is recorded).
- **Nothing is deleted once money is involved.** Payments and deposit entries are reversed
  (kept, flagged, excluded from totals). Invoices are voided. An invoice can be edited or
  voided only while it has no live payment.
- One live invoice per tenant per month; a voided month can be billed again.
- Money is Decimal end to end (a test checks that 0.1 + 0.2 style errors cannot happen).
- A new invoice's default due date is never already in the past.
- Owner only. Staff and other tenants get 403 on every money endpoint (tested for all 11).
- A billed tenant cannot have their move-in undone or be deleted.

## 4. Deliberately not here
- No payment gateway, no tenant "I have paid" claims or proof uploads (needs a "pending
  confirmation" state that is not designed yet).
- No automatic monthly invoices, no automatic proration for a part month, no PDF receipts.
- No staff access to billing. Reminders and notifications arrive in Phase 6.

## 5. Numbers
**104** backend tests and **72** frontend tests passing. The migration was checked
upgrade → downgrade → upgrade, and `verify_schema.py` matches `schema.sql` for all
14 tables and 9 enum types.
