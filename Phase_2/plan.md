# Phase 2 — Tenant Lifecycle: review and plan

Source: `Product_plan.md` (Phase 2) and `backend/sql/schema.sql`. Both were
reviewed against the real Phase 1 code instead of followed as written. Where
they were weak, this file records the change and why.

## Review: what changes from the spec

| # | Spec / schema says | Problem | Decision |
|---|---|---|---|
| 1 | "One active bed per tenant, enforced at app layer" | Two simultaneous requests can both pass an app-level check and put two tenants in one bed. | Add a **partial unique index** on `tenants.bed_id` (where not null) and lock the bed row (`FOR UPDATE`) during assignment. A race now fails with a clear 409 instead of corrupting data. |
| 2 | Bed occupancy lives in both `beds.status` and `tenants.bed_id` | Two sources of truth can drift. | Keep both (every Phase 1 screen reads `beds.status`) but change them **only together, in one transaction**, in one helper. A test asserts they agree. |
| 3 | "Set tenant status" with the full enum | An owner (or a bug) could jump a lead straight to `settled`. | Enforce a **transition table**. Phase 2 allows `lead_booked → move_in → active` only. Notice, move-out, settled and exited belong to Phase 5, which drives them. |
| 4 | `PATCH /beds/{id}` (Phase 1) | Accepts `status: vacant` on an occupied bed, silently orphaning a tenant. | Refuse any manual status change on an occupied bed. |
| 5 | `tenants.pg_id` FK, no delete rule | Deleting a PG that has tenants without beds (leads) would crash with a 500. | PG delete is refused while the PG has any tenant records (history matters for Phase 3 billing). |
| 6 | Staff table row says "Add/remove tenants: Staff if permitted"; the fixed staff set says "view tenants" | They contradict, and there is no permission system. | Fixed set wins: **staff can view tenants, not create or change them.** Owner only. |
| 7 | `tenant_documents.file_url` | Assumes external file storage; Render's disk is wiped on every deploy. | Store the file in Postgres (`bytea`), per your decision, with size/type limits and magic-byte checking, never in list responses, served only via an authenticated endpoint. |
| 8 | Rent + deposit `NOT NULL`, set "later" | A lead often has neither yet. | Keep `NOT NULL` (no half-priced tenants flowing into Phase 3 billing) but **prefill from the bed's rent**, and add `>= 0` checks. |
| 9 | Duplicate tenants | Same person entered twice in a PG. | Partial unique on `(pg_id, phone)` for non-exited tenants. |
| 10 | Tenant login | Frontend routes any non-staff role to the **owner** screens. | Add a tenant route table; tenant API stays on `/tenants/me`. A sweep test proves a tenant token is refused by every owner/staff endpoint. |
| 11 | No way to fix a mistake | Wrong bed, or a lead who never came. | Add **move to another bed**, **remove from bed** (before move-in only) and **delete a lead**. |
| 12 | Tenant login credentials | A lost temp password strands the tenant. | One "Create or reset login" action; reset revokes existing sessions. |

Noted, not changed: Aadhaar/PAN copies are sensitive personal data. They are
never logged or listed, and the downloader must be authenticated and allowed.

## Scope (Definition of Done)

1. Owner adds a tenant, assigns a bed; the bed turns occupied.
2. Assigning a second tenant to an occupied (or maintenance, or other-PG) bed is
   rejected with a clear 409.
3. The tenant logs in and sees only their own record and bed.
4. Documents can be uploaded, verified and downloaded by the right people only.
5. Still no billing, complaint or move-out endpoints.

## Build order

1. Backend: models, migration, endpoints, tests (this is the risky part).
2. Owner UI: tenants list and detail, "assign to bed" from Rooms/Beds.
3. Tenant login and the thin tenant dashboard.
4. Documents UI.
5. Live check, then update `completed.md`.
