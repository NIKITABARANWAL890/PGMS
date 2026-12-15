"""Phase 2: tenants, bed assignment, lifecycle, login and documents.

Each test names the rule it protects. The ones around beds are the important
ones: occupancy is read from `beds.status` everywhere in the app, so it must
never disagree with who is actually assigned.
"""

from __future__ import annotations

import asyncio

import pytest
from httpx import AsyncClient
from sqlalchemy import select

from app.models.enums import TenantStatus
from app.models.property import Bed
from app.models.tenant import Tenant
from tests.conftest import auth_headers, build_room_with_beds, create_pg, register_owner

pytestmark = pytest.mark.asyncio

JPEG = b"\xff\xd8\xff\xe0" + b"0" * 100
PDF = b"%PDF-1.4\n" + b"0" * 100


async def _setup(client: AsyncClient, beds=("Bed A", "Bed B")):
    owner = await register_owner(client)
    token = owner["access_token"]
    pg = await create_pg(client, token, "Sunrise PG", "24th Main")
    room = await build_room_with_beds(client, token, pg["id"], bed_labels=beds)
    return token, pg, room["beds"]


def _tenant(phone="9000000001", **extra):
    return {"full_name": "Ravi Kumar", "phone": phone, "email": f"t{phone}@example.com", **extra}


async def _add(client, token, pg_id, **body):
    r = await client.post(f"/pgs/{pg_id}/tenants", json=_tenant(**body), headers=auth_headers(token))
    assert r.status_code == 201, r.text
    return r.json()


async def _bed_status(client, token, pg_id, bed_id):
    rooms = (await client.get(f"/pgs/{pg_id}/rooms", headers=auth_headers(token))).json()["rooms"]
    return next(b["status"] for r in rooms for b in r["beds"] if b["id"] == bed_id)


async def _staff(client, token, pg_ids):
    created = await client.post(
        "/staff",
        json={"full_name": "Priya", "phone": "9111111111", "email": "priya@example.com",
              "staff_title": "Manager", "pg_ids": pg_ids},
        headers=auth_headers(token),
    )
    assert created.status_code == 201, created.text
    login = await client.post(
        "/auth/login",
        json={"email": "priya@example.com", "password": created.json()["temporary_password"]},
    )
    return login.json()["access_token"]


async def _tenant_login(client, token, tenant_id):
    r = await client.post(f"/tenants/{tenant_id}/login", headers=auth_headers(token))
    assert r.status_code == 200, r.text
    body = r.json()
    login = await client.post(
        "/auth/login", json={"email": body["email"], "password": body["temporary_password"]}
    )
    assert login.status_code == 200, login.text
    return login.json()["access_token"], body


# ------------------------------------------------------------ bed assignment
async def test_assigning_a_bed_marks_it_occupied_and_defaults_rent_from_the_bed(client):
    token, pg, beds = await _setup(client)

    tenant = await _add(client, token, pg["id"], bed_id=beds[0]["id"])

    assert tenant["bed"]["bed_label"] == "Bed A"
    assert tenant["bed"]["room_number"] == "101"
    assert tenant["monthly_rent"] == "8000.00"  # no rent given -> the bed's rent
    assert await _bed_status(client, token, pg["id"], beds[0]["id"]) == "occupied"
    assert await _bed_status(client, token, pg["id"], beds[1]["id"]) == "vacant"


async def test_a_second_tenant_cannot_take_an_occupied_bed(client):
    token, pg, beds = await _setup(client)
    await _add(client, token, pg["id"], bed_id=beds[0]["id"])

    second = await _add(client, token, pg["id"], phone="9000000002", monthly_rent="5000")
    clash = await client.post(
        f"/tenants/{second['id']}/bed", json={"bed_id": beds[0]["id"]}, headers=auth_headers(token)
    )

    assert clash.status_code == 409
    assert "already occupied" in clash.json()["detail"]


async def test_simultaneous_assignments_to_one_bed_only_let_one_win(client):
    token, pg, beds = await _setup(client)
    a = await _add(client, token, pg["id"], phone="9000000001", monthly_rent="5000")
    b = await _add(client, token, pg["id"], phone="9000000002", monthly_rent="5000")

    results = await asyncio.gather(
        client.post(f"/tenants/{a['id']}/bed", json={"bed_id": beds[0]["id"]}, headers=auth_headers(token)),
        client.post(f"/tenants/{b['id']}/bed", json={"bed_id": beds[0]["id"]}, headers=auth_headers(token)),
    )

    assert sorted(r.status_code for r in results) == [200, 409]


async def test_a_bed_under_maintenance_or_in_another_pg_is_refused(client):
    token, pg, beds = await _setup(client)
    other_pg = await create_pg(client, token, "Green Stay", "5th Cross")
    other = await build_room_with_beds(client, token, other_pg["id"])
    await client.patch(
        f"/beds/{beds[1]['id']}/status", json={"status": "maintenance"}, headers=auth_headers(token)
    )
    tenant = await _add(client, token, pg["id"], monthly_rent="5000")

    maintenance = await client.post(
        f"/tenants/{tenant['id']}/bed", json={"bed_id": beds[1]["id"]}, headers=auth_headers(token)
    )
    elsewhere = await client.post(
        f"/tenants/{tenant['id']}/bed", json={"bed_id": other["beds"][0]["id"]}, headers=auth_headers(token)
    )

    assert maintenance.status_code == 409 and "maintenance" in maintenance.json()["detail"]
    assert elsewhere.status_code == 409 and "different property" in elsewhere.json()["detail"]


async def test_moving_to_another_bed_frees_the_old_one(client):
    token, pg, beds = await _setup(client)
    tenant = await _add(client, token, pg["id"], bed_id=beds[0]["id"])

    moved = await client.post(
        f"/tenants/{tenant['id']}/bed", json={"bed_id": beds[1]["id"]}, headers=auth_headers(token)
    )

    assert moved.status_code == 200
    assert await _bed_status(client, token, pg["id"], beds[0]["id"]) == "vacant"
    assert await _bed_status(client, token, pg["id"], beds[1]["id"]) == "occupied"


async def test_occupied_beds_always_match_assigned_tenants(client, db_session):
    """beds.status and tenants.bed_id are two records of one fact."""
    token, pg, beds = await _setup(client, beds=("Bed A", "Bed B", "Bed C"))
    a = await _add(client, token, pg["id"], phone="9000000001", bed_id=beds[0]["id"])
    b = await _add(client, token, pg["id"], phone="9000000002", bed_id=beds[1]["id"])
    await client.post(f"/tenants/{a['id']}/bed", json={"bed_id": beds[2]["id"]}, headers=auth_headers(token))
    await client.delete(f"/tenants/{b['id']}/bed", headers=auth_headers(token))
    c = await _add(client, token, pg["id"], phone="9000000003", bed_id=beds[1]["id"])
    await client.delete(f"/tenants/{c['id']}", headers=auth_headers(token))

    occupied = set(await db_session.scalars(select(Bed.id).where(Bed.status == "occupied")))
    assigned = set(await db_session.scalars(select(Tenant.bed_id).where(Tenant.bed_id.is_not(None))))
    assert occupied == assigned == {__import__("uuid").UUID(beds[2]["id"])}


async def test_an_occupied_bed_cannot_be_set_vacant_by_hand(client):
    token, pg, beds = await _setup(client)
    await _add(client, token, pg["id"], bed_id=beds[0]["id"])

    via_edit = await client.patch(
        f"/beds/{beds[0]['id']}", json={"status": "vacant"}, headers=auth_headers(token)
    )
    via_status = await client.patch(
        f"/beds/{beds[0]['id']}/status", json={"status": "vacant"}, headers=auth_headers(token)
    )

    assert via_edit.status_code == 409
    assert via_status.status_code == 409
    assert await _bed_status(client, token, pg["id"], beds[0]["id"]) == "occupied"


# ----------------------------------------------------------------- lifecycle
async def test_status_follows_the_allowed_path_only(client):
    token, pg, beds = await _setup(client)
    tenant = await _add(client, token, pg["id"], bed_id=beds[0]["id"])
    tid = tenant["id"]

    async def go(status_):
        return await client.post(f"/tenants/{tid}/status", json={"status": status_}, headers=auth_headers(token))

    assert (await go("active")).status_code == 409  # cannot skip move_in
    assert (await go("settled")).status_code == 409
    moved_in = await go("move_in")
    assert moved_in.status_code == 200 and moved_in.json()["move_in_date"] is not None
    assert (await go("notice_given")).status_code == 409  # Phase 5's job
    assert (await go("active")).json()["status"] == "active"


async def test_moving_in_needs_a_bed(client):
    token, pg, _ = await _setup(client)
    tenant = await _add(client, token, pg["id"], monthly_rent="5000")

    r = await client.post(f"/tenants/{tenant['id']}/status", json={"status": "move_in"}, headers=auth_headers(token))

    assert r.status_code == 409 and "bed" in r.json()["detail"].lower()


async def test_only_a_lead_can_be_taken_out_of_a_bed_or_deleted(client):
    token, pg, beds = await _setup(client)
    tenant = await _add(client, token, pg["id"], bed_id=beds[0]["id"])
    await client.post(f"/tenants/{tenant['id']}/status", json={"status": "move_in"}, headers=auth_headers(token))

    assert (await client.delete(f"/tenants/{tenant['id']}/bed", headers=auth_headers(token))).status_code == 409
    assert (await client.delete(f"/tenants/{tenant['id']}", headers=auth_headers(token))).status_code == 409

    lead = await _add(client, token, pg["id"], phone="9000000002", bed_id=beds[1]["id"])
    freed = await client.delete(f"/tenants/{lead['id']}/bed", headers=auth_headers(token))
    assert freed.status_code == 200 and freed.json()["bed"] is None
    assert await _bed_status(client, token, pg["id"], beds[1]["id"]) == "vacant"


async def test_duplicate_phone_is_refused_unless_the_old_tenant_has_exited(client, db_session):
    token, pg, _ = await _setup(client)
    first = await _add(client, token, pg["id"], monthly_rent="5000")

    dup = await client.post(
        f"/pgs/{pg['id']}/tenants", json=_tenant(monthly_rent="5000"), headers=auth_headers(token)
    )
    assert dup.status_code == 409

    row = await db_session.get(Tenant, __import__("uuid").UUID(first["id"]))
    row.status = TenantStatus.EXITED
    await db_session.commit()
    again = await client.post(
        f"/pgs/{pg['id']}/tenants", json=_tenant(monthly_rent="5000"), headers=auth_headers(token)
    )
    assert again.status_code == 201


async def test_a_property_with_tenants_cannot_be_deleted(client):
    token, pg, _ = await _setup(client)
    await _add(client, token, pg["id"], monthly_rent="5000")  # a lead, no bed

    r = await client.delete(f"/pgs/{pg['id']}", headers=auth_headers(token))

    assert r.status_code == 409 and "tenant" in r.json()["detail"]


# --------------------------------------------------------------------- staff
async def test_staff_can_view_tenants_of_their_pg_but_not_change_them(client):
    token, pg, beds = await _setup(client)
    other_pg = await create_pg(client, token, "Green Stay", "5th Cross")
    tenant = await _add(client, token, pg["id"], bed_id=beds[0]["id"])
    staff = await _staff(client, token, [pg["id"]])

    listed = await client.get(f"/pgs/{pg['id']}/tenants", headers=auth_headers(staff))
    detail = await client.get(f"/tenants/{tenant['id']}", headers=auth_headers(staff))
    create = await client.post(f"/pgs/{pg['id']}/tenants", json=_tenant("9000000009", monthly_rent="1"), headers=auth_headers(staff))
    edit = await client.patch(f"/tenants/{tenant['id']}", json={"full_name": "X"}, headers=auth_headers(staff))
    assign = await client.post(f"/tenants/{tenant['id']}/bed", json={"bed_id": beds[1]["id"]}, headers=auth_headers(staff))
    elsewhere = await client.get(f"/pgs/{other_pg['id']}/tenants", headers=auth_headers(staff))

    assert listed.status_code == 200 and len(listed.json()) == 1
    assert detail.status_code == 200
    assert create.status_code == edit.status_code == assign.status_code == 403
    assert elsewhere.status_code == 403  # explicit denial, not an empty list


async def test_staff_cannot_read_a_tenant_in_an_unassigned_pg(client):
    token, pg, _ = await _setup(client)
    other_pg = await create_pg(client, token, "Green Stay", "5th Cross")
    hidden = await _add(client, token, other_pg["id"], monthly_rent="5000")
    staff = await _staff(client, token, [pg["id"]])

    r = await client.get(f"/tenants/{hidden['id']}", headers=auth_headers(staff))

    assert r.status_code == 403


async def test_another_owner_cannot_see_or_touch_my_tenants(client):
    token, pg, _ = await _setup(client)
    tenant = await _add(client, token, pg["id"], monthly_rent="5000")
    rival = (await register_owner(client, email="b@example.com", phone="9222222222"))["access_token"]

    assert (await client.get(f"/tenants/{tenant['id']}", headers=auth_headers(rival))).status_code == 403
    assert (await client.get(f"/pgs/{pg['id']}/tenants", headers=auth_headers(rival))).status_code == 403
    assert (await client.delete(f"/tenants/{tenant['id']}", headers=auth_headers(rival))).status_code == 403


# ----------------------------------------------------------- tenant's own login
async def test_a_tenant_logs_in_and_sees_only_their_own_record(client):
    token, pg, beds = await _setup(client)
    mine = await _add(client, token, pg["id"], phone="9000000001", bed_id=beds[0]["id"])
    theirs = await _add(client, token, pg["id"], phone="9000000002", bed_id=beds[1]["id"])
    tenant_token, _ = await _tenant_login(client, token, mine["id"])

    me = await client.get("/tenants/me", headers=auth_headers(tenant_token))
    other = await client.get(f"/tenants/{theirs['id']}", headers=auth_headers(tenant_token))

    assert me.status_code == 200
    assert me.json()["id"] == mine["id"] and me.json()["bed"]["bed_label"] == "Bed A"
    assert other.status_code == 403


async def test_a_tenant_token_is_refused_by_owner_and_staff_endpoints(client):
    token, pg, beds = await _setup(client)
    mine = await _add(client, token, pg["id"], bed_id=beds[0]["id"])
    tenant_token, _ = await _tenant_login(client, token, mine["id"])
    h = auth_headers(tenant_token)
    bed = beds[1]["id"]

    refused = [
        await client.get("/pgs", headers=h),
        await client.get(f"/pgs/{pg['id']}", headers=h),
        await client.get(f"/pgs/{pg['id']}/rooms", headers=h),
        await client.get(f"/pgs/{pg['id']}/tenants", headers=h),
        await client.get("/staff", headers=h),
        await client.get("/staff/me/pgs", headers=h),
        await client.get(f"/tenants/{mine['id']}", headers=h),
        await client.post(f"/pgs/{pg['id']}/tenants", json=_tenant("9000000007", monthly_rent="1"), headers=h),
        await client.patch(f"/tenants/{mine['id']}", json={"monthly_rent": "1"}, headers=h),
        await client.post(f"/tenants/{mine['id']}/bed", json={"bed_id": bed}, headers=h),
        await client.post(f"/tenants/{mine['id']}/status", json={"status": "move_in"}, headers=h),
        await client.post(f"/tenants/{mine['id']}/login", headers=h),
        await client.patch(f"/beds/{bed}/status", json={"status": "maintenance"}, headers=h),
        await client.delete(f"/pgs/{pg['id']}", headers=h),
    ]

    assert [r.status_code for r in refused if r.status_code not in (401, 403)] == []


async def test_resetting_a_login_signs_the_tenant_out_and_needs_an_email(client):
    token, pg, _ = await _setup(client)
    no_email = await client.post(
        f"/pgs/{pg['id']}/tenants",
        json={"full_name": "No Email", "phone": "9000000005", "monthly_rent": "5000"},
        headers=auth_headers(token),
    )
    needs = await client.post(f"/tenants/{no_email.json()['id']}/login", headers=auth_headers(token))
    assert needs.status_code == 422

    tenant = await _add(client, token, pg["id"], phone="9000000001", monthly_rent="5000")
    tenant_token, first = await _tenant_login(client, token, tenant["id"])
    assert first["created"] is True
    refresh = (await client.post("/auth/login", json={"email": first["email"], "password": first["temporary_password"]})).json()["refresh_token"]

    reset = await client.post(f"/tenants/{tenant['id']}/login", headers=auth_headers(token))
    assert reset.json()["created"] is False
    assert reset.json()["temporary_password"] != first["temporary_password"]

    old = await client.post("/auth/login", json={"email": first["email"], "password": first["temporary_password"]})
    assert old.status_code == 401
    assert (await client.post("/auth/refresh", json={"refresh_token": refresh})).status_code == 401


# ----------------------------------------------------------------- documents
async def _upload(client, token, tenant_id, content=JPEG, name="aadhaar.jpg", kind="aadhaar", claimed="image/jpeg"):
    return await client.post(
        f"/tenants/{tenant_id}/documents",
        data={"document_type": kind},
        files={"file": (name, content, claimed)},
        headers=auth_headers(token),
    )


async def test_documents_are_checked_by_their_real_content(client):
    token, pg, _ = await _setup(client)
    tenant = await _add(client, token, pg["id"], monthly_rent="5000")

    ok = await _upload(client, token, tenant["id"])
    disguised = await _upload(client, token, tenant["id"], content=b"MZ\x90 not an image", name="x.jpg")
    huge = await _upload(client, token, tenant["id"], content=JPEG + b"0" * (2 * 1024 * 1024))
    empty = await _upload(client, token, tenant["id"], content=b"")

    assert ok.status_code == 201
    assert ok.json()["content_type"] == "image/jpeg" and ok.json()["verification_status"] == "pending"
    assert "content" not in ok.json()
    assert disguised.status_code == 415
    assert huge.status_code == 413
    assert empty.status_code == 400


async def test_document_download_is_authenticated_and_locked_down(client):
    token, pg, _ = await _setup(client)
    tenant = await _add(client, token, pg["id"], monthly_rent="5000")
    doc = (await _upload(client, token, tenant["id"], content=PDF, name="../../evil name.pdf", claimed="text/html")).json()
    url = f"/tenants/{tenant['id']}/documents/{doc['id']}/file"

    assert (await client.get(url)).status_code == 401
    got = await client.get(url, headers=auth_headers(token))

    assert got.status_code == 200 and got.content == PDF
    assert got.headers["content-type"] == "application/pdf"
    assert got.headers["x-content-type-options"] == "nosniff"
    assert "sandbox" in got.headers["content-security-policy"]
    assert ".." not in doc["filename"] and "/" not in doc["filename"]


async def test_who_may_upload_view_verify_and_delete_documents(client):
    token, pg, beds = await _setup(client)
    mine = await _add(client, token, pg["id"], phone="9000000001", bed_id=beds[0]["id"])
    other = await _add(client, token, pg["id"], phone="9000000002", bed_id=beds[1]["id"])
    staff = await _staff(client, token, [pg["id"]])
    tenant_token, _ = await _tenant_login(client, token, mine["id"])
    doc = (await _upload(client, token, mine["id"])).json()
    base = f"/tenants/{mine['id']}/documents"

    # Staff can read, never write. A tenant manages only their own.
    assert (await client.get(base, headers=auth_headers(staff))).status_code == 200
    assert (await _upload(client, staff, mine["id"])).status_code == 403
    assert (await _upload(client, tenant_token, mine["id"], kind="pan")).status_code == 201
    assert (await _upload(client, tenant_token, other["id"])).status_code == 403
    assert (await client.get(f"/tenants/{other['id']}/documents", headers=auth_headers(tenant_token))).status_code == 403

    # Only the owner verifies; a verified document is then the owner's to remove.
    assert (await client.patch(f"{base}/{doc['id']}", json={"verification_status": "verified"}, headers=auth_headers(tenant_token))).status_code == 403
    assert (await client.patch(f"{base}/{doc['id']}", json={"verification_status": "verified"}, headers=auth_headers(staff))).status_code == 403
    verified = await client.patch(f"{base}/{doc['id']}", json={"verification_status": "verified"}, headers=auth_headers(token))
    assert verified.json()["verification_status"] == "verified" and verified.json()["verified_at"]
    assert (await client.delete(f"{base}/{doc['id']}", headers=auth_headers(tenant_token))).status_code == 409
    assert (await client.delete(f"{base}/{doc['id']}", headers=auth_headers(token))).status_code == 204
