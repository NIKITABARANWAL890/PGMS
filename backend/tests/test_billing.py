"""Phase 3: invoices, payments and security deposits.

Money is the one area where a quiet bug costs somebody real rupees, so these
tests state each rule plainly and several of them attack it (double payments,
simultaneous payments, owner/tenant disagreement, rounding).
"""

from __future__ import annotations

import asyncio
from datetime import date, timedelta
from decimal import Decimal

import pytest
from httpx import AsyncClient
from sqlalchemy import select

from app.models.billing import Invoice
from app.services.billing import first_of_month, today_ist
from tests.conftest import auth_headers, build_room_with_beds, create_pg, register_owner

pytestmark = pytest.mark.asyncio

THIS_MONTH = first_of_month(today_ist())
LAST_MONTH = first_of_month(THIS_MONTH - timedelta(days=1))
NEXT_MONTH = first_of_month(THIS_MONTH + timedelta(days=32))


def D(value) -> Decimal:
    return Decimal(str(value))


async def _setup(client: AsyncClient, beds=("Bed A", "Bed B", "Bed C")):
    owner = await register_owner(client)
    token = owner["access_token"]
    pg = await create_pg(client, token, "Sunrise PG", "24th Main")
    room = await build_room_with_beds(client, token, pg["id"], bed_labels=beds)
    return token, pg, room["beds"]


async def _tenant(client, token, pg, bed, *, phone="9000000001", rent="8000", deposit="0", move_in=True):
    r = await client.post(
        f"/pgs/{pg['id']}/tenants",
        json={
            "full_name": f"Tenant {phone[-2:]}",
            "phone": phone,
            "email": f"t{phone}@example.com",
            "monthly_rent": rent,
            "security_deposit": deposit,
            "bed_id": bed["id"],
        },
        headers=auth_headers(token),
    )
    assert r.status_code == 201, r.text
    tenant = r.json()
    if move_in:
        m = await client.post(
            f"/tenants/{tenant['id']}/status",
            json={"status": "move_in"},
            headers=auth_headers(token),
        )
        assert m.status_code == 200, m.text
    return tenant


def _items(rent="8000", electricity="650", extra=None):
    items = [{"item_type": "rent", "amount": rent}]
    if electricity is not None:
        items.append({"item_type": "electricity", "amount": electricity})
    return items + (extra or [])


async def _invoice(client, token, tenant, *, month=THIS_MONTH, items=None, due=None, expect=201):
    body = {"invoice_month": month.isoformat(), "items": items or _items()}
    if due:
        body["due_date"] = due.isoformat()
    r = await client.post(
        f"/tenants/{tenant['id']}/invoices", json=body, headers=auth_headers(token)
    )
    assert r.status_code == expect, r.text
    return r.json()


async def _pay(client, token, invoice_id, amount, *, method="upi", paid_on=None, expect=201):
    r = await client.post(
        f"/invoices/{invoice_id}/payments",
        json={
            "amount": str(amount),
            "method": method,
            "paid_on": (paid_on or today_ist()).isoformat(),
        },
        headers=auth_headers(token),
    )
    assert r.status_code == expect, r.text
    return r.json()


async def _tenant_token(client, token, tenant):
    r = await client.post(f"/tenants/{tenant['id']}/login", headers=auth_headers(token))
    assert r.status_code == 200, r.text
    body = r.json()
    login = await client.post(
        "/auth/login", json={"email": body["email"], "password": body["temporary_password"]}
    )
    return login.json()["access_token"]


async def _staff_token(client, token, pg_ids):
    created = await client.post(
        "/staff",
        json={
            "full_name": "Priya",
            "phone": "9111111111",
            "email": "priya@example.com",
            "staff_title": "Manager",
            "pg_ids": pg_ids,
        },
        headers=auth_headers(token),
    )
    assert created.status_code == 201, created.text
    login = await client.post(
        "/auth/login",
        json={"email": "priya@example.com", "password": created.json()["temporary_password"]},
    )
    return login.json()["access_token"]


def _collect(client, token, tenant_id, amount, method="upi"):
    return client.post(
        f"/tenants/{tenant_id}/deposits",
        json={"amount": str(amount), "method": method, "collected_on": today_ist().isoformat()},
        headers=auth_headers(token),
    )


# ------------------------------------------------------------------ the sum


async def test_an_invoice_with_several_lines_adds_up_and_starts_unpaid(client):
    token, pg, beds = await _setup(client)
    tenant = await _tenant(client, token, pg, beds[0])

    inv = await _invoice(
        client,
        token,
        tenant,
        items=_items(extra=[{"item_type": "other", "label": "Laundry", "amount": "200"}]),
    )

    assert D(inv["total"]) == D("8850")
    assert D(inv["paid"]) == 0 and D(inv["balance"]) == D("8850")
    assert inv["status"] == "unpaid"
    assert [i["item_type"] for i in inv["items"]] == ["rent", "electricity", "other"]
    assert inv["invoice_month"] == THIS_MONTH.isoformat()


async def test_a_partial_payment_leaves_the_right_balance_and_full_payment_closes_it(client):
    token, pg, beds = await _setup(client)
    tenant = await _tenant(client, token, pg, beds[0])
    inv = await _invoice(client, token, tenant)  # 8,650: the plan's own example

    after = await _pay(client, token, inv["id"], "5000")
    assert D(after["paid"]) == D("5000") and D(after["balance"]) == D("3650")
    assert after["status"] == "partial"

    done = await _pay(client, token, inv["id"], "3650", method="cash")
    assert D(done["balance"]) == 0 and done["status"] == "paid"


async def test_paise_do_not_drift(client):
    """0.1 + 0.2 is the classic float trap. Money here is Decimal throughout."""
    token, pg, beds = await _setup(client)
    tenant = await _tenant(client, token, pg, beds[0])
    inv = await _invoice(client, token, tenant, items=_items(rent="100.10", electricity="200.20"))
    assert inv["total"] == "300.30"

    after = await _pay(client, token, inv["id"], "100.10")
    assert after["balance"] == "200.20"


async def test_the_stored_total_always_equals_the_sum_of_the_lines(client, db_session):
    token, pg, beds = await _setup(client)
    tenant = await _tenant(client, token, pg, beds[0])
    inv = await _invoice(client, token, tenant)
    await client.patch(
        f"/invoices/{inv['id']}",
        json={
            "items": _items(
                rent="7000",
                electricity="1",
                extra=[{"item_type": "other", "label": "Discount", "amount": "-250.50"}],
            )
        },
        headers=auth_headers(token),
    )

    row = (await db_session.scalars(select(Invoice))).one()
    await db_session.refresh(row, ["items"])
    assert row.total_amount == sum(i.amount for i in row.items) == D("6750.50")


# ------------------------------------------------- owner and tenant agree


async def test_owner_and_tenant_see_identical_numbers(client):
    token, pg, beds = await _setup(client)
    tenant = await _tenant(client, token, pg, beds[0])
    inv = await _invoice(client, token, tenant)
    await _pay(client, token, inv["id"], "5000")
    tenant_token = await _tenant_token(client, token, tenant)

    owner_view = (await client.get(f"/invoices/{inv['id']}", headers=auth_headers(token))).json()
    tenant_view = (
        await client.get(f"/invoices/{inv['id']}", headers=auth_headers(tenant_token))
    ).json()
    in_list = (
        await client.get("/tenants/me/invoices", headers=auth_headers(tenant_token))
    ).json()[0]

    for key in ("total", "paid", "balance", "status", "due_date", "invoice_month"):
        assert owner_view[key] == tenant_view[key] == in_list[key], key
    assert [i["amount"] for i in owner_view["items"]] == [i["amount"] for i in tenant_view["items"]]
    assert D(tenant_view["balance"]) == D("3650")

    listed = (await client.get(f"/pgs/{pg['id']}/invoices", headers=auth_headers(token))).json()[0]
    assert listed["balance"] == owner_view["balance"] and listed["status"] == owner_view["status"]


# ------------------------------------------------------- refusing bad money


async def test_overpaying_is_refused_and_says_what_is_left(client):
    token, pg, beds = await _setup(client)
    tenant = await _tenant(client, token, pg, beds[0])
    inv = await _invoice(client, token, tenant)
    await _pay(client, token, inv["id"], "5000")

    r = await client.post(
        f"/invoices/{inv['id']}/payments",
        json={"amount": "3651", "method": "upi", "paid_on": today_ist().isoformat()},
        headers=auth_headers(token),
    )
    assert r.status_code == 422 and "3,650.00" in r.json()["detail"]

    await _pay(client, token, inv["id"], "3650")
    again = await client.post(
        f"/invoices/{inv['id']}/payments",
        json={"amount": "1", "method": "upi", "paid_on": today_ist().isoformat()},
        headers=auth_headers(token),
    )
    assert again.status_code == 422 and "fully paid" in again.json()["detail"]


async def test_two_simultaneous_payments_cannot_together_overpay(client):
    token, pg, beds = await _setup(client)
    tenant = await _tenant(client, token, pg, beds[0])
    inv = await _invoice(client, token, tenant)  # 8,650

    def pay():
        return client.post(
            f"/invoices/{inv['id']}/payments",
            json={"amount": "5000", "method": "upi", "paid_on": today_ist().isoformat()},
            headers=auth_headers(token),
        )

    results = await asyncio.gather(pay(), pay())
    assert sorted(r.status_code for r in results) == [201, 422]

    final = (await client.get(f"/invoices/{inv['id']}", headers=auth_headers(token))).json()
    assert D(final["paid"]) == D("5000")


async def test_a_payment_dated_in_the_future_is_refused(client):
    token, pg, beds = await _setup(client)
    inv = await _invoice(client, token, await _tenant(client, token, pg, beds[0]))
    await _pay(
        client, token, inv["id"], "100", paid_on=today_ist() + timedelta(days=2), expect=422
    )


async def test_invoice_lines_are_validated(client):
    token, pg, beds = await _setup(client)
    tenant = await _tenant(client, token, pg, beds[0])
    bad = {
        "two rent lines": [
            {"item_type": "rent", "amount": "1"},
            {"item_type": "rent", "amount": "2"},
        ],
        "negative rent": [
            {"item_type": "rent", "amount": "-5"},
            {"item_type": "other", "label": "x", "amount": "10"},
        ],
        "other with no label": [
            {"item_type": "rent", "amount": "5"},
            {"item_type": "other", "amount": "10"},
        ],
        "total of zero": [
            {"item_type": "rent", "amount": "100"},
            {"item_type": "other", "label": "Discount", "amount": "-100"},
        ],
        "absurd amount": [{"item_type": "rent", "amount": "99999999"}],
        "no lines": [],
    }
    for name, items in bad.items():
        r = await client.post(
            f"/tenants/{tenant['id']}/invoices",
            json={"invoice_month": THIS_MONTH.isoformat(), "items": items},
            headers=auth_headers(token),
        )
        assert r.status_code == 422, f"{name}: {r.status_code} {r.text}"

    # A discount that leaves something to pay is fine.
    ok = await _invoice(
        client,
        token,
        tenant,
        items=_items(extra=[{"item_type": "other", "label": "Early-bird", "amount": "-500"}]),
    )
    assert D(ok["total"]) == D("8150")


async def test_dates_must_make_sense(client):
    token, pg, beds = await _setup(client)
    tenant = await _tenant(client, token, pg, beds[0])
    for month in (date(2019, 12, 1), date(2099, 1, 1)):
        r = await client.post(
            f"/tenants/{tenant['id']}/invoices",
            json={"invoice_month": month.isoformat(), "items": _items()},
            headers=auth_headers(token),
        )
        assert r.status_code == 422
    early = await client.post(
        f"/tenants/{tenant['id']}/invoices",
        json={
            "invoice_month": THIS_MONTH.isoformat(),
            "items": _items(),
            "due_date": (THIS_MONTH - timedelta(days=3)).isoformat(),
        },
        headers=auth_headers(token),
    )
    assert early.status_code == 422


async def test_a_mid_month_date_is_billed_as_that_month_and_due_dates_default_sensibly(client):
    token, pg, beds = await _setup(client)
    tenant = await _tenant(client, token, pg, beds[0])

    upcoming = await _invoice(client, token, tenant, month=NEXT_MONTH.replace(day=17))
    assert upcoming["invoice_month"] == NEXT_MONTH.isoformat()
    assert upcoming["due_date"] == NEXT_MONTH.replace(day=5).isoformat()  # still ahead: the 5th

    # This month: a default that has already passed would make a brand-new
    # invoice overdue instantly, so it is never in the past.
    current = await _invoice(client, token, tenant)
    assert date.fromisoformat(current["due_date"]) >= today_ist()
    assert current["status"] == "unpaid"

    # A past month being back-filled keeps its real, past due date.
    old = await _invoice(client, token, tenant, month=first_of_month(LAST_MONTH - timedelta(days=40)))
    assert old["status"] == "overdue"


async def test_only_tenants_who_have_moved_in_can_be_billed(client):
    token, pg, beds = await _setup(client)
    lead = await _tenant(client, token, pg, beds[0], move_in=False)
    r = await client.post(
        f"/tenants/{lead['id']}/invoices",
        json={"invoice_month": THIS_MONTH.isoformat(), "items": _items()},
        headers=auth_headers(token),
    )
    assert r.status_code == 409


# ------------------------------------------------- one invoice per month


async def test_a_month_cannot_be_billed_twice_but_can_after_a_void(client):
    token, pg, beds = await _setup(client)
    tenant = await _tenant(client, token, pg, beds[0])
    inv = await _invoice(client, token, tenant)

    dup = await _invoice(client, token, tenant, expect=409)
    assert "already has an invoice" in dup["detail"]

    voided = await client.post(
        f"/invoices/{inv['id']}/void", json={"reason": "wrong tenant"}, headers=auth_headers(token)
    )
    assert voided.status_code == 200 and voided.json()["status"] == "void"

    again = await _invoice(client, token, tenant)  # now allowed
    assert again["id"] != inv["id"]


async def test_two_simultaneous_generations_make_one_invoice(client):
    token, pg, beds = await _setup(client)
    tenant = await _tenant(client, token, pg, beds[0])

    def make():
        return client.post(
            f"/tenants/{tenant['id']}/invoices",
            json={"invoice_month": THIS_MONTH.isoformat(), "items": _items()},
            headers=auth_headers(token),
        )

    results = await asyncio.gather(make(), make())
    assert sorted(r.status_code for r in results) == [201, 409]


# ----------------------------------------------------- correcting mistakes


async def test_an_invoice_can_be_edited_only_until_money_is_on_it(client):
    token, pg, beds = await _setup(client)
    tenant = await _tenant(client, token, pg, beds[0])
    inv = await _invoice(client, token, tenant)

    edited = await client.patch(
        f"/invoices/{inv['id']}",
        json={"items": _items(electricity="900")},
        headers=auth_headers(token),
    )
    assert edited.status_code == 200 and D(edited.json()["total"]) == D("8900")

    paid = await _pay(client, token, inv["id"], "1000")
    blocked = await client.patch(
        f"/invoices/{inv['id']}", json={"items": _items()}, headers=auth_headers(token)
    )
    assert blocked.status_code == 409
    no_void = await client.post(
        f"/invoices/{inv['id']}/void", json={}, headers=auth_headers(token)
    )
    assert no_void.status_code == 409

    # Reverse the payment and the invoice can be corrected again.
    pid = paid["payments"][0]["id"]
    await client.post(
        f"/payments/{pid}/reverse",
        json={"reason": "typed against the wrong invoice"},
        headers=auth_headers(token),
    )
    again = await client.patch(
        f"/invoices/{inv['id']}", json={"items": _items()}, headers=auth_headers(token)
    )
    assert again.status_code == 200


async def test_reversing_a_payment_restores_the_balance_and_keeps_the_record(client):
    token, pg, beds = await _setup(client)
    tenant = await _tenant(client, token, pg, beds[0])
    inv = await _invoice(client, token, tenant)
    paid = await _pay(client, token, inv["id"], "5000")
    pid = paid["payments"][0]["id"]

    r = await client.post(
        f"/payments/{pid}/reverse",
        json={"reason": "entered by mistake"},
        headers=auth_headers(token),
    )
    assert r.status_code == 200
    body = r.json()
    assert D(body["paid"]) == 0 and D(body["balance"]) == D("8650") and body["status"] == "unpaid"
    assert len(body["payments"]) == 1 and body["payments"][0]["reversed"] is True  # still on record
    assert body["payments"][0]["reverse_reason"] == "entered by mistake"

    twice = await client.post(
        f"/payments/{pid}/reverse", json={"reason": "again"}, headers=auth_headers(token)
    )
    assert twice.status_code == 409


async def test_a_tenant_sees_that_a_payment_was_reversed_but_not_the_owners_reason(client):
    token, pg, beds = await _setup(client)
    tenant = await _tenant(client, token, pg, beds[0])
    inv = await _invoice(client, token, tenant)
    paid = await _pay(client, token, inv["id"], "5000")
    await client.post(
        f"/payments/{paid['payments'][0]['id']}/reverse",
        json={"reason": "internal note"},
        headers=auth_headers(token),
    )
    tenant_token = await _tenant_token(client, token, tenant)

    view = (
        await client.get(f"/invoices/{inv['id']}", headers=auth_headers(tenant_token))
    ).json()
    assert view["payments"][0]["reversed"] is True
    assert view["payments"][0]["reverse_reason"] is None
    assert D(view["balance"]) == D("8650")


async def test_a_voided_invoice_disappears_for_the_tenant_but_stays_for_the_owner(client):
    token, pg, beds = await _setup(client)
    tenant = await _tenant(client, token, pg, beds[0])
    inv = await _invoice(client, token, tenant)
    tenant_token = await _tenant_token(client, token, tenant)
    await client.post(
        f"/invoices/{inv['id']}/void", json={"reason": "duplicate"}, headers=auth_headers(token)
    )

    assert (
        await client.get("/tenants/me/invoices", headers=auth_headers(tenant_token))
    ).json() == []
    assert (
        await client.get(f"/invoices/{inv['id']}", headers=auth_headers(tenant_token))
    ).status_code == 404
    owner = (await client.get(f"/invoices/{inv['id']}", headers=auth_headers(token))).json()
    assert owner["status"] == "void" and owner["void_reason"] == "duplicate"
    pay = await client.post(
        f"/invoices/{inv['id']}/payments",
        json={"amount": "1", "method": "cash", "paid_on": today_ist().isoformat()},
        headers=auth_headers(token),
    )
    assert pay.status_code == 409


# -------------------------------------------------------------- overdue


async def test_overdue_is_worked_out_from_the_due_date_not_stored(client):
    token, pg, beds = await _setup(client)
    tenant = await _tenant(client, token, pg, beds[0])
    past_due = max(LAST_MONTH, today_ist() - timedelta(days=30))
    inv = await _invoice(client, token, tenant, month=LAST_MONTH, due=past_due)
    assert inv["status"] == "overdue"

    partly = await _pay(client, token, inv["id"], "1000")
    assert partly["status"] == "overdue" and D(partly["paid"]) == D("1000")  # late even if part-paid

    settled = await _pay(client, token, inv["id"], "7650")
    assert settled["status"] == "paid"

    future = await _invoice(
        client, token, tenant, month=THIS_MONTH, due=today_ist() + timedelta(days=10)
    )
    assert future["status"] == "unpaid"


# -------------------------------------------------------- bulk + dues


async def test_generate_rent_for_everyone_skips_leads_and_existing_invoices(client):
    token, pg, beds = await _setup(client)
    a = await _tenant(client, token, pg, beds[0], phone="9000000001", rent="8000")
    await _tenant(client, token, pg, beds[1], phone="9000000002", rent="6500")
    await _tenant(client, token, pg, beds[2], phone="9000000003", move_in=False)
    await _invoice(client, token, a)  # already billed this month

    r = await client.post(
        f"/pgs/{pg['id']}/invoices/bulk",
        json={"invoice_month": THIS_MONTH.isoformat()},
        headers=auth_headers(token),
    )
    assert r.status_code == 200
    assert r.json() == {"created": 1, "skipped_existing": 1, "skipped_not_billable": 1}

    again = await client.post(
        f"/pgs/{pg['id']}/invoices/bulk",
        json={"invoice_month": THIS_MONTH.isoformat()},
        headers=auth_headers(token),
    )
    assert again.json()["created"] == 0

    rows = (
        await client.get(
            f"/pgs/{pg['id']}/invoices",
            params={"month": THIS_MONTH.isoformat()},
            headers=auth_headers(token),
        )
    ).json()
    assert sorted(D(x["total"]) for x in rows) == [D("6500"), D("8650")]


async def test_dues_add_up_across_months_and_list_overdue_first(client):
    token, pg, beds = await _setup(client)
    a = await _tenant(client, token, pg, beds[0], phone="9000000001")
    b = await _tenant(client, token, pg, beds[1], phone="9000000002")
    old_due = max(LAST_MONTH, today_ist() - timedelta(days=20))
    a_old = await _invoice(client, token, a, month=LAST_MONTH, due=old_due)  # 8,650 overdue
    await _pay(client, token, a_old["id"], "650")  # -> 8,000 outstanding
    soon = today_ist() + timedelta(days=9)
    await _invoice(client, token, a, month=THIS_MONTH, due=soon)  # 8,650, not yet due
    b_now = await _invoice(client, token, b, month=THIS_MONTH, due=soon)
    await _pay(client, token, b_now["id"], "8650")  # fully paid

    dues = (
        await client.get(
            f"/pgs/{pg['id']}/dues",
            params={"month": THIS_MONTH.isoformat()},
            headers=auth_headers(token),
        )
    ).json()

    assert D(dues["outstanding_total"]) == D("16650")
    assert D(dues["overdue_total"]) == D("8000")
    m = dues["month_summary"]
    assert (m["invoice_count"], D(m["billed"]), D(m["collected"]), D(m["outstanding"])) == (
        2,
        D("17300"),
        D("8650"),
        D("8650"),
    )
    assert [t["tenant_name"] for t in dues["tenants"]] == [a["full_name"]]  # b owes nothing
    assert D(dues["tenants"][0]["overdue"]) == D("8000")
    assert dues["tenants"][0]["open_invoices"] == 2


# ----------------------------------------------------------- deposits


async def test_deposit_collection_tracks_instalments_and_what_is_pending(client):
    token, pg, beds = await _setup(client)
    # A booking deposit is normal, so a lead who has not moved in can pay one.
    tenant = await _tenant(client, token, pg, beds[0], deposit="16000", move_in=False)

    first = await _collect(client, token, tenant["id"], "10000")
    assert first.status_code == 201
    assert (D(first.json()["collected"]), D(first.json()["pending"])) == (D("10000"), D("6000"))

    too_much = await _collect(client, token, tenant["id"], "6001")
    assert too_much.status_code == 422 and "6,000.00" in too_much.json()["detail"]
    done = await _collect(client, token, tenant["id"], "6000")
    assert D(done.json()["pending"]) == 0 and len(done.json()["entries"]) == 2


async def test_reversing_a_deposit_entry_puts_it_back_to_pending(client):
    token, pg, beds = await _setup(client)
    tenant = await _tenant(client, token, pg, beds[0], deposit="16000")
    r = await _collect(client, token, tenant["id"], "16000", method="cash")
    entry = r.json()["entries"][0]["id"]
    rev = await client.post(
        f"/deposits/{entry}/reverse", json={"reason": "cheque bounced"}, headers=auth_headers(token)
    )
    assert rev.status_code == 200
    assert D(rev.json()["collected"]) == 0 and D(rev.json()["pending"]) == D("16000")
    assert rev.json()["entries"][0]["reversed"] is True


async def test_no_deposit_can_be_collected_before_an_amount_is_set(client):
    token, pg, beds = await _setup(client)
    tenant = await _tenant(client, token, pg, beds[0], deposit="0")
    r = await _collect(client, token, tenant["id"], "100", method="cash")
    assert r.status_code == 422


async def test_tenant_sees_their_own_deposit_and_it_matches_the_owners(client):
    token, pg, beds = await _setup(client)
    tenant = await _tenant(client, token, pg, beds[0], deposit="16000")
    await _collect(client, token, tenant["id"], "4000")
    tenant_token = await _tenant_token(client, token, tenant)

    mine = (await client.get("/tenants/me/deposit", headers=auth_headers(tenant_token))).json()
    owners = (
        await client.get(f"/tenants/{tenant['id']}/deposit", headers=auth_headers(token))
    ).json()
    for key in ("required", "collected", "pending"):
        assert mine[key] == owners[key]
    assert D(mine["pending"]) == D("12000")


# --------------------------------------------------- guards on other phases


async def test_billed_tenants_cannot_have_their_move_in_undone_or_be_deleted(client):
    token, pg, beds = await _setup(client)
    tenant = await _tenant(client, token, pg, beds[0])
    await _invoice(client, token, tenant)
    undo = await client.post(
        f"/tenants/{tenant['id']}/status",
        json={"status": "lead_booked"},
        headers=auth_headers(token),
    )
    assert undo.status_code == 409 and "billed" in undo.json()["detail"]

    lead = await _tenant(
        client, token, pg, beds[1], phone="9000000002", deposit="1000", move_in=False
    )
    await _collect(client, token, lead["id"], "500", method="cash")
    gone = await client.delete(f"/tenants/{lead['id']}", headers=auth_headers(token))
    assert gone.status_code == 409


# ---------------------------------------------------------------- access


def _owner_calls():
    paid_on = today_ist().isoformat()
    return [
        ("post", "/tenants/{t}/invoices", {"invoice_month": THIS_MONTH.isoformat(), "items": _items()}),
        ("post", "/pgs/{pg}/invoices/bulk", {"invoice_month": THIS_MONTH.isoformat()}),
        ("get", "/pgs/{pg}/invoices", None),
        ("get", "/pgs/{pg}/dues", None),
        ("patch", "/invoices/{inv}", {"note": "x"}),
        ("post", "/invoices/{inv}/void", {}),
        ("post", "/invoices/{inv}/payments", {"amount": "1", "method": "cash", "paid_on": paid_on}),
        ("post", "/payments/{pay}/reverse", {"reason": "nope"}),
        ("get", "/tenants/{t}/deposit", None),
        ("post", "/tenants/{t}/deposits", {"amount": "1", "method": "cash", "collected_on": paid_on}),
        ("post", "/deposits/{dep}/reverse", {"reason": "nope"}),
    ]


async def test_staff_and_tenants_are_refused_every_owner_money_endpoint(client):
    token, pg, beds = await _setup(client)
    tenant = await _tenant(client, token, pg, beds[0], deposit="1000")
    inv = await _invoice(client, token, tenant)
    paid = await _pay(client, token, inv["id"], "100")
    dep = (await _collect(client, token, tenant["id"], "100", method="cash")).json()
    ids = {
        "t": tenant["id"],
        "pg": pg["id"],
        "inv": inv["id"],
        "pay": paid["payments"][0]["id"],
        "dep": dep["entries"][0]["id"],
    }

    callers = (
        ("staff", await _staff_token(client, token, [pg["id"]])),
        ("tenant", await _tenant_token(client, token, tenant)),
    )
    for who, bearer in callers:
        for method, path, body in _owner_calls():
            kwargs = {"json": body} if body is not None else {}
            r = await getattr(client, method)(
                path.format(**ids), headers=auth_headers(bearer), **kwargs
            )
            assert r.status_code == 403, f"{who} {method.upper()} {path}: {r.status_code} {r.text}"


async def test_nobody_can_read_a_bill_that_is_not_theirs(client):
    token, pg, beds = await _setup(client)
    a = await _tenant(client, token, pg, beds[0], phone="9000000001")
    b = await _tenant(client, token, pg, beds[1], phone="9000000002")
    inv_a = await _invoice(client, token, a)
    token_b = await _tenant_token(client, token, b)
    assert (
        await client.get(f"/invoices/{inv_a['id']}", headers=auth_headers(token_b))
    ).status_code == 403
    assert (await client.get("/tenants/me/invoices", headers=auth_headers(token_b))).json() == []

    other = await register_owner(client, email="other@example.com", phone="9888888888")
    other_token = other["access_token"]
    assert (
        await client.get(f"/invoices/{inv_a['id']}", headers=auth_headers(other_token))
    ).status_code == 403
    assert (
        await client.post(
            f"/invoices/{inv_a['id']}/payments",
            json={"amount": "1", "method": "cash", "paid_on": today_ist().isoformat()},
            headers=auth_headers(other_token),
        )
    ).status_code == 403
    assert (
        await client.get(f"/pgs/{pg['id']}/dues", headers=auth_headers(other_token))
    ).status_code == 403
