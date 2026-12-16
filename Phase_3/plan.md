# Phase 3 — Money: review and plan

Source: `Product_plan.md` (Phase 3, Module 3) and `backend/sql/schema.sql`. Reviewed
against the real Phase 1-2 code rather than followed as written. This is the phase
where a wrong number costs somebody real money, so the review is stricter.

## Review: what changes from the spec

| # | Spec / schema says | Problem | Decision |
|---|---|---|---|
| 1 | `invoices.status` is stored and "recalculated on every payment insert" | A stored status can drift from the payments. `overdue` can never be stored correctly at all: nothing runs at midnight to flip it. | **Status is never stored.** It is derived from items, payments and today's date by one function, `app/services/billing.py`. The `invoice_status` DB enum is dropped. |
| 2 | Owner and tenant views must show "identical numbers, no separate calculation logic" | Easy to break: a SQL sum in the dues list and a Python sum in the detail view. | Every endpoint (owner list, owner detail, dues, tenant list, tenant detail) builds its numbers through that **one function**. A test compares owner and tenant payloads for the same invoice. |
| 3 | Payments can be recorded against an invoice | Two simultaneous requests can each pass an "amount <= balance" check and together overpay. | Lock the invoice row (`FOR UPDATE`) while recording. Over-payment is refused with a 422 that states the balance. |
| 4 | No way to fix a wrong payment | Typing 50,000 instead of 5,000 would be permanent. Hard-deleting loses the audit trail. | Payments are **reversed, never deleted**: `reversed_at/by` + a reason. Reversed rows stay visible, and are excluded from every total. |
| 5 | No way to fix a wrong invoice | Wrong electricity reading, or wrong tenant. | An invoice can be **edited** (items, due date) or **voided** only while it has no live payment. Once money is on it, reverse the payment first. |
| 6 | `UNIQUE (tenant_id, invoice_month)` | A voided invoice would block that month forever. | Make it a **partial unique index on non-voided invoices**, so a month can be re-billed after a void. A double click gets a clear 409. |
| 7 | `total_amount` stored beside `invoice_items` | The two can disagree. | Keep `total_amount` (Phase 6 reports need a cheap SUM) but set it in one place (`set_items`) and test that it equals the item sum. Constraint: total > 0. |
| 8 | Line items: rent, electricity, mess, other | No way to give a discount. | Rent/electricity/mess must be >= 0. **"Other" may be negative** (a discount), but the invoice total must stay > 0. |
| 9 | Money type | Floats lose paise. | `NUMERIC(10,2)` and Python `Decimal` end to end; JSON as strings; frontend never does float maths on rupees. |
| 10 | "today" for overdue | The server clock is UTC, so for 5.5 hours a day India's date differs. | "Today" is computed in **Asia/Kolkata**. Overdue = due date before today and balance > 0. |
| 11 | Who bills | Staff table says "if permitted"; Phase 1-2 fixed the staff set with no permission picker. | **Owner only** creates invoices, records payments and deposits. Staff get no money access in Phase 3 (403). |
| 12 | Tenant "Pay Invoice" with proof upload (schema comment, `proof_url`) | The Phase 3 scope list has tenants *view* only, and a claim needs a "pending confirmation" state that is not designed. | Drop `proof_url`. Tenants view bills, history and deposit. Payment claims are deferred. |
| 13 | Which tenants can be billed | Leads have not moved in. | Only `move_in` and `active` tenants (a constant, so Phase 5 can add `notice`). |
| 14 | Mid-month move-in | The spec is silent on proration. | **No automatic proration.** The rent line is prefilled from the tenant's rent and the owner edits the amount. Noted so nobody assumes it exists. |
| 15 | Generate "monthly invoice", per tenant | 25 tenants means 25 forms; automation is out of scope. | Add a manual **"Generate rent for all"** button for a month: one rent-only invoice per eligible tenant, skipping any that already have one. Electricity etc. are added by editing. Still owner-triggered, not automatic. |
| 16 | `security_deposits.tenant_id UNIQUE` (one row) | Deposits are often paid in instalments; overwriting one row loses history. | Rows per collection (amount > 0, method, date, reversible like payments). Collected = sum of live rows, shown against the tenant's required deposit. |
| 17 | Phase 2 "undo move-in" | Would strand invoices on a tenant who is back to "lead". | Refuse undo-move-in once the tenant has any non-voided invoice. |
| 18 | `payments.method` upi/bank/cash/cheque | Fine as is. | Keep. Add an optional free-text `note` (UTR / cheque no.). |

Noted, not changed: no PDF receipts and no gateway (per the plan). A receipt *view*
is the payment row on the invoice page.

## Scope (Definition of Done)

1. Owner generates an invoice for a tenant with several line items.
2. Owner records a partial payment; outstanding is total minus live payments.
3. The tenant sees identical numbers, from the same function.
4. Over-payment, double payments, and billing a month twice are refused.
5. Still no complaints, move-out or settlement endpoints.

## Build order

1. Backend: models, migration, billing service, endpoints, tests.
2. Owner UI: Bills & Payments (dues, invoices, new invoice, record payment), deposit on the tenant page.
3. Tenant UI: current bill, history, payments, deposit.
4. Local demo for review, then live check and notes.
