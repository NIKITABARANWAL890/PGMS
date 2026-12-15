# Phase 2 — What We Actually Built

Tenants: who they are, which bed they sleep in, where they are in their stay, and
their ID documents. Billing, complaints and move-out are still later phases.
`plan.md` in this folder records the review of the original spec and the 12
improvements made to it.

## 1. Owner
- **Tenants** in the left nav (all properties, with a property picker and search) and a
  **Tenants** tab inside each property. Both have **+ Add tenant**.
- Choosing a bed fills in that bed's rent; a rent you type is never overwritten.
- Tenant page: edit details, move to another bed, take a booked tenant out of a bed,
  delete a tenant who has not moved in.
- Stay status: booked → moved in → active (and undo move-in). Notice, move-out, settled
  and exited exist as statuses but cannot be set until Phase 5.
- Beds tab: empty beds have **Assign tenant**; occupied beds show who is in them.
- **Tenant login:** create one (or reset the password); the temporary password is
  shown once.
- **Documents:** upload, view, verify or reject, delete.

## 2. Tenant
Signs in on the normal login page and gets a small "My stay" area: bed, rent, deposit,
move-in date, and a Documents page to upload their own ID (they can delete a document
until it is verified).

## 3. Staff
A read-only Tenants list for the PGs they are assigned to. No add, edit, upload or verify.

## 4. Rules the server enforces (not just the screens)
- A bed holds at most one tenant (database-level unique index, plus a row lock).
- A bed's status and its tenant change together, never separately; an occupied bed cannot
  be set vacant by hand.
- One active tenant per phone number per PG.
- A PG that has any tenant record cannot be deleted.
- Documents are stored in the database: JPG, PNG or PDF (checked by content, not file
  name), up to 2 MB, at most 10 per tenant. Served with no-sniff and no-store headers.
- Resetting a tenant's password signs out their existing sessions.

## 5. Deliberately not here
- Rent and deposit are stored on the tenant, but there are no invoices, payments or
  due dates (Phase 3).
- No complaints (Phase 4), no notice or move-out (Phase 5), no tenant bills.
- No automatic email/SMS: the owner passes the temporary password on themselves.

## 6. Numbers
**76** backend tests and **52** frontend tests passing. The migration was checked
upgrade → downgrade → upgrade, and `verify_schema.py` matches `schema.sql` for all
10 tables and 7 enum types.
