"""Tenants: profile, bed assignment, lifecycle status, login and documents.

Rules worth knowing before changing anything here:

* A bed is occupied exactly when a tenant is assigned to it. `tenants.bed_id`
  and `beds.status` are only ever changed together, in `_assign_bed` /
  `_release_bed`, inside one transaction.
* Staff can read tenants of their PGs and nothing else. Owners write.
* A tenant reaches only their own record, through `/tenants/me` and the
  document endpoints for their own id.
"""

from __future__ import annotations

import re
import uuid
from datetime import date, datetime, timezone
from typing import Annotated

from fastapi import APIRouter, Depends, File, Form, HTTPException, Response, UploadFile, status
from sqlalchemy import or_, select
from sqlalchemy.exc import IntegrityError
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy.orm import undefer

from app.api.deps import (
    AccessiblePG,
    CurrentUser,
    DbSession,
    RequireOwner,
    RequireOwnerOrStaff,
    ensure_pg_access,
    require_role,
)
from app.core.security import generate_temp_password, hash_password
from app.models.billing import Invoice, SecurityDeposit
from app.models.enums import (
    BedStatus,
    DocumentType,
    TenantStatus,
    UserRole,
    VerificationStatus,
)
from app.models.property import PG, Bed, Building, Floor, Room
from app.models.refresh_token import RefreshToken
from app.models.tenant import Tenant, TenantDocument
from app.models.user import User
from app.services.billing import today_ist
from app.schemas.tenant import (
    AssignBed,
    BedLocation,
    DocumentOut,
    DocumentVerify,
    StatusChange,
    TenantCreate,
    TenantLoginOut,
    TenantOut,
    TenantUpdate,
)

router = APIRouter(tags=["tenants"])

RequireTenant = Annotated[User, Depends(require_role(UserRole.TENANT))]

# Phase 2 moves a tenant through these. Everything after `active` (notice,
# move-out, settlement, exit) is driven by Phase 5's own flows, so it is not
# something an owner can set by hand here.
ALLOWED_TRANSITIONS: dict[TenantStatus, set[TenantStatus]] = {
    TenantStatus.LEAD_BOOKED: {TenantStatus.MOVE_IN},
    TenantStatus.MOVE_IN: {TenantStatus.ACTIVE, TenantStatus.LEAD_BOOKED},
}
BED_MOVABLE = {TenantStatus.LEAD_BOOKED, TenantStatus.MOVE_IN, TenantStatus.ACTIVE}

MAX_DOCUMENT_BYTES = 2 * 1024 * 1024
MAX_DOCUMENTS_PER_TENANT = 10


# ------------------------------------------------------------------ reading


def _tenant_select():
    """Tenant + its PG name + where its bed is, in one query."""
    return (
        select(
            Tenant,
            PG.name,
            Bed.bed_label,
            Room.id,
            Room.room_number,
            Floor.floor_label,
            Building.name,
        )
        .join(PG, Tenant.pg_id == PG.id)
        .outerjoin(Bed, Tenant.bed_id == Bed.id)
        .outerjoin(Room, Bed.room_id == Room.id)
        .outerjoin(Floor, Room.floor_id == Floor.id)
        .outerjoin(Building, Floor.building_id == Building.id)
    )


def _to_out(row) -> TenantOut:
    tenant, pg_name, bed_label, room_id, room_number, floor_label, building_name = row
    bed = None
    if tenant.bed_id is not None:
        bed = BedLocation(
            bed_id=tenant.bed_id,
            bed_label=bed_label,
            room_id=room_id,
            room_number=room_number,
            floor_label=floor_label,
            building_name=building_name,
        )
    return TenantOut(
        id=tenant.id,
        pg_id=tenant.pg_id,
        pg_name=pg_name,
        full_name=tenant.full_name,
        phone=tenant.phone,
        email=tenant.email,
        date_of_birth=tenant.date_of_birth,
        emergency_contact_name=tenant.emergency_contact_name,
        emergency_contact_phone=tenant.emergency_contact_phone,
        monthly_rent=tenant.monthly_rent,
        security_deposit=tenant.security_deposit,
        status=tenant.status,
        move_in_date=tenant.move_in_date,
        has_login=tenant.user_id is not None,
        bed=bed,
        created_at=tenant.created_at,
    )


async def _out(db: AsyncSession, tenant_id: uuid.UUID) -> TenantOut:
    row = (await db.execute(_tenant_select().where(Tenant.id == tenant_id))).first()
    if row is None:
        raise HTTPException(status.HTTP_404_NOT_FOUND, "Tenant not found")
    return _to_out(row)


async def _load_tenant(
    db: AsyncSession,
    user: User,
    tenant_id: uuid.UUID,
    *,
    owner_only: bool = False,
    tenant_self: bool = False,
) -> Tenant:
    """Load a tenant the caller may touch, or refuse explicitly (403).

    owner_only   -- writes: only the PG's owner.
    tenant_self  -- also let a tenant act on their own record (documents).
    Staff may read tenants of their assigned PGs, never write.
    """
    tenant = await db.get(Tenant, tenant_id)
    if tenant is None:
        raise HTTPException(status.HTTP_404_NOT_FOUND, "Tenant not found")

    if user.role == UserRole.TENANT:
        if tenant_self and tenant.user_id == user.id:
            return tenant
        raise HTTPException(status.HTTP_403_FORBIDDEN, "You can only access your own record")

    if user.role == UserRole.STAFF and owner_only:
        raise HTTPException(
            status.HTTP_403_FORBIDDEN, "This action is not available for your role"
        )
    await ensure_pg_access(db, user, tenant.pg_id)
    return tenant


# ------------------------------------------------------------ bed handling


async def _assign_bed(db: AsyncSession, tenant: Tenant, bed_id: uuid.UUID) -> None:
    """Put `tenant` in `bed_id`, freeing their previous bed if they had one.

    The bed row is locked first, so two owners assigning the last vacant bed at
    the same moment are serialised; the unique index on tenants.bed_id is the
    backstop if anything ever slips past that.
    """
    row = (
        await db.execute(
            select(Bed, Building.pg_id)
            .join(Room, Bed.room_id == Room.id)
            .join(Floor, Room.floor_id == Floor.id)
            .join(Building, Floor.building_id == Building.id)
            .where(Bed.id == bed_id)
            .with_for_update(of=Bed)
        )
    ).first()
    if row is None:
        raise HTTPException(status.HTTP_404_NOT_FOUND, "Bed not found")
    bed, bed_pg_id = row

    if bed_pg_id != tenant.pg_id:
        raise HTTPException(
            status.HTTP_409_CONFLICT, "That bed belongs to a different property"
        )
    if tenant.bed_id == bed.id:
        return
    if bed.status == BedStatus.OCCUPIED:
        raise HTTPException(
            status.HTTP_409_CONFLICT, f"{bed.bed_label} is already occupied by another tenant"
        )
    if bed.status == BedStatus.MAINTENANCE:
        raise HTTPException(
            status.HTTP_409_CONFLICT, f"{bed.bed_label} is under maintenance and cannot be assigned"
        )

    await _release_bed(db, tenant)
    tenant.bed_id = bed.id
    bed.status = BedStatus.OCCUPIED
    try:
        await db.flush()
    except IntegrityError:
        await db.rollback()
        raise HTTPException(
            status.HTTP_409_CONFLICT, f"{bed.bed_label} was just taken by another tenant"
        )


async def _release_bed(db: AsyncSession, tenant: Tenant) -> None:
    if tenant.bed_id is None:
        return
    old = await db.get(Bed, tenant.bed_id, with_for_update=True)
    if old is not None:
        old.status = BedStatus.VACANT
    tenant.bed_id = None
    await db.flush()


# --------------------------------------------------------------- endpoints


@router.post(
    "/pgs/{pg_id}/tenants", response_model=TenantOut, status_code=status.HTTP_201_CREATED
)
async def create_tenant(
    payload: TenantCreate, pg: AccessiblePG, owner: RequireOwner, db: DbSession
) -> TenantOut:
    duplicate = await db.scalar(
        select(Tenant.id).where(
            Tenant.pg_id == pg.id,
            Tenant.phone == payload.phone,
            Tenant.status != TenantStatus.EXITED,
        )
    )
    if duplicate is not None:
        raise HTTPException(
            status.HTTP_409_CONFLICT,
            "A tenant with this phone number already exists in this property",
        )

    rent = payload.monthly_rent
    if rent is None and payload.bed_id is not None:
        bed = await db.get(Bed, payload.bed_id)
        rent = bed.monthly_rent if bed is not None else None
    if rent is None:
        raise HTTPException(
            422,
            "Enter the monthly rent (the chosen bed has no rent set to fall back on)",
        )

    tenant = Tenant(
        pg_id=pg.id,
        full_name=payload.full_name,
        phone=payload.phone,
        email=payload.email,
        date_of_birth=payload.date_of_birth,
        emergency_contact_name=payload.emergency_contact_name,
        emergency_contact_phone=payload.emergency_contact_phone,
        monthly_rent=rent,
        security_deposit=payload.security_deposit,
    )
    db.add(tenant)
    await db.flush()
    if payload.bed_id is not None:
        await _assign_bed(db, tenant, payload.bed_id)
    await db.commit()
    return await _out(db, tenant.id)


@router.get("/pgs/{pg_id}/tenants", response_model=list[TenantOut])
async def list_tenants(
    pg: AccessiblePG,
    user: RequireOwnerOrStaff,
    db: DbSession,
    status_filter: TenantStatus | None = None,
    q: str | None = None,
) -> list[TenantOut]:
    stmt = _tenant_select().where(Tenant.pg_id == pg.id).order_by(Tenant.full_name)
    if status_filter is not None:
        stmt = stmt.where(Tenant.status == status_filter)
    if q:
        like = f"%{q.strip()}%"
        stmt = stmt.where(or_(Tenant.full_name.ilike(like), Tenant.phone.ilike(like)))
    return [_to_out(row) for row in (await db.execute(stmt)).all()]


# Declared before /tenants/{tenant_id}, or "me" would be parsed as an id.
@router.get("/tenants/me", response_model=TenantOut)
async def my_tenant_record(user: RequireTenant, db: DbSession) -> TenantOut:
    tenant_id = await db.scalar(select(Tenant.id).where(Tenant.user_id == user.id))
    if tenant_id is None:
        raise HTTPException(status.HTTP_404_NOT_FOUND, "No tenant record is linked to this login")
    return await _out(db, tenant_id)


@router.get("/tenants/{tenant_id}", response_model=TenantOut)
async def get_tenant(
    tenant_id: uuid.UUID, user: RequireOwnerOrStaff, db: DbSession
) -> TenantOut:
    await _load_tenant(db, user, tenant_id)
    return await _out(db, tenant_id)


@router.patch("/tenants/{tenant_id}", response_model=TenantOut)
async def update_tenant(
    tenant_id: uuid.UUID, payload: TenantUpdate, owner: RequireOwner, db: DbSession
) -> TenantOut:
    tenant = await _load_tenant(db, owner, tenant_id, owner_only=True)
    data = payload.model_dump(exclude_unset=True)

    for required in ("full_name", "phone", "monthly_rent", "security_deposit"):
        if required in data and data[required] is None:
            raise HTTPException(
                422, f"{required} cannot be cleared"
            )

    if "phone" in data and data["phone"] != tenant.phone:
        clash = await db.scalar(
            select(Tenant.id).where(
                Tenant.pg_id == tenant.pg_id,
                Tenant.phone == data["phone"],
                Tenant.status != TenantStatus.EXITED,
                Tenant.id != tenant.id,
            )
        )
        if clash is not None:
            raise HTTPException(
                status.HTTP_409_CONFLICT,
                "A tenant with this phone number already exists in this property",
            )

    for field, value in data.items():
        setattr(tenant, field, value)
    await db.commit()
    return await _out(db, tenant_id)


@router.delete("/tenants/{tenant_id}", status_code=status.HTTP_204_NO_CONTENT)
async def delete_tenant(tenant_id: uuid.UUID, owner: RequireOwner, db: DbSession) -> None:
    """Remove a lead who never moved in. Anyone further along has history that
    later phases (billing, move-out) depend on, so they cannot be deleted."""
    tenant = await _load_tenant(db, owner, tenant_id, owner_only=True)
    if tenant.status != TenantStatus.LEAD_BOOKED:
        raise HTTPException(
            status.HTTP_409_CONFLICT,
            "Only a tenant who has not moved in yet can be deleted.",
        )
    # Money records are never deleted, so a tenant who has any cannot be either.
    has_money = await db.scalar(
        select(Invoice.id).where(Invoice.tenant_id == tenant.id).limit(1)
    ) or await db.scalar(
        select(SecurityDeposit.id).where(SecurityDeposit.tenant_id == tenant.id).limit(1)
    )
    if has_money:
        raise HTTPException(
            status.HTTP_409_CONFLICT,
            "This tenant has billing or deposit records, so they cannot be deleted.",
        )
    await _release_bed(db, tenant)
    login_id = tenant.user_id
    await db.delete(tenant)
    await db.flush()
    if login_id is not None:
        login = await db.get(User, login_id)
        if login is not None:
            await db.delete(login)
    await db.commit()


@router.post("/tenants/{tenant_id}/bed", response_model=TenantOut)
async def assign_bed(
    tenant_id: uuid.UUID, payload: AssignBed, owner: RequireOwner, db: DbSession
) -> TenantOut:
    """Assign a vacant bed, or move the tenant to another vacant bed."""
    tenant = await _load_tenant(db, owner, tenant_id, owner_only=True)
    if tenant.status not in BED_MOVABLE:
        raise HTTPException(
            status.HTTP_409_CONFLICT,
            "This tenant is leaving; their bed can no longer be changed here.",
        )
    await _assign_bed(db, tenant, payload.bed_id)
    await db.commit()
    return await _out(db, tenant_id)


@router.delete("/tenants/{tenant_id}/bed", response_model=TenantOut)
async def remove_from_bed(
    tenant_id: uuid.UUID, owner: RequireOwner, db: DbSession
) -> TenantOut:
    """Undo an assignment. Only before move-in: once someone lives in a bed,
    leaving it is a move-out (Phase 5), not an edit."""
    tenant = await _load_tenant(db, owner, tenant_id, owner_only=True)
    if tenant.status != TenantStatus.LEAD_BOOKED:
        raise HTTPException(
            status.HTTP_409_CONFLICT,
            "Only a tenant who has not moved in can be taken out of a bed. "
            "Use 'Move to another bed' instead.",
        )
    await _release_bed(db, tenant)
    await db.commit()
    return await _out(db, tenant_id)


@router.post("/tenants/{tenant_id}/status", response_model=TenantOut)
async def change_status(
    tenant_id: uuid.UUID, payload: StatusChange, owner: RequireOwner, db: DbSession
) -> TenantOut:
    tenant = await _load_tenant(db, owner, tenant_id, owner_only=True)
    target = payload.status

    if target not in ALLOWED_TRANSITIONS.get(tenant.status, set()):
        raise HTTPException(
            status.HTTP_409_CONFLICT,
            f"A tenant cannot go from '{tenant.status.value}' to '{target.value}' here. "
            "Notice, move-out and settlement are handled by their own flows.",
        )
    if target == TenantStatus.MOVE_IN:
        if tenant.bed_id is None:
            raise HTTPException(
                status.HTTP_409_CONFLICT, "Assign a bed before marking the tenant as moved in."
            )
        tenant.move_in_date = payload.move_in_date or tenant.move_in_date or today_ist()
    if target == TenantStatus.LEAD_BOOKED:
        billed = await db.scalar(
            select(Invoice.id)
            .where(Invoice.tenant_id == tenant.id, Invoice.voided_at.is_(None))
            .limit(1)
        )
        if billed:
            raise HTTPException(
                status.HTTP_409_CONFLICT,
                "This tenant has already been billed, so the move-in cannot be undone. "
                "Void their invoices first.",
            )
        tenant.move_in_date = None

    tenant.status = target
    await db.commit()
    return await _out(db, tenant_id)


@router.post("/tenants/{tenant_id}/login", response_model=TenantLoginOut)
async def create_or_reset_login(
    tenant_id: uuid.UUID, owner: RequireOwner, db: DbSession
) -> TenantLoginOut:
    """Give a tenant a login, or reset it. The temporary password is returned
    once and stored only hashed. A reset also ends their open sessions."""
    tenant = await _load_tenant(db, owner, tenant_id, owner_only=True)
    if tenant.status == TenantStatus.EXITED:
        raise HTTPException(status.HTTP_409_CONFLICT, "This tenant has exited.")
    if not tenant.email:
        raise HTTPException(
            422,
            "Add the tenant's email address first. It is their login name.",
        )

    temp_password = generate_temp_password()

    if tenant.user_id is not None:
        login = await db.get(User, tenant.user_id)
        login.password_hash = hash_password(temp_password)
        now = datetime.now(timezone.utc)
        for token in await db.scalars(
            select(RefreshToken).where(
                RefreshToken.user_id == login.id, RefreshToken.revoked_at.is_(None)
            )
        ):
            token.revoked_at = now
        await db.commit()
        return TenantLoginOut(email=login.email, temporary_password=temp_password, created=False)

    clash = await db.scalar(
        select(User).where(or_(User.email == tenant.email, User.phone == tenant.phone))
    )
    if clash is not None:
        field = "email" if clash.email == tenant.email else "phone number"
        raise HTTPException(
            status.HTTP_409_CONFLICT, f"An account with this {field} already exists"
        )

    login = User(
        role=UserRole.TENANT,
        full_name=tenant.full_name,
        email=tenant.email,
        phone=tenant.phone,
        password_hash=hash_password(temp_password),
    )
    db.add(login)
    await db.flush()
    tenant.user_id = login.id
    await db.commit()
    return TenantLoginOut(email=login.email, temporary_password=temp_password, created=True)


# --------------------------------------------------------------- documents

_SIGNATURES = (
    (b"\xff\xd8\xff", "image/jpeg"),
    (b"\x89PNG\r\n\x1a\n", "image/png"),
    (b"%PDF-", "application/pdf"),
)


def _sniff(content: bytes) -> str | None:
    """The real type, from the file's own first bytes. The browser-supplied
    Content-Type is just a claim and is ignored."""
    for signature, media_type in _SIGNATURES:
        if content.startswith(signature):
            return media_type
    return None


def _safe_filename(name: str | None) -> str:
    base = (name or "document").replace("\\", "/").split("/")[-1]
    base = re.sub(r"[^\w.\- ]", "_", base).strip(" .")
    return (base or "document")[:255]


async def _load_document(
    db: AsyncSession, tenant: Tenant, doc_id: uuid.UUID, *, with_content: bool = False
) -> TenantDocument:
    # The file bytes are deferred on the model; only a download asks for them.
    options = [undefer(TenantDocument.content)] if with_content else []
    doc = await db.get(TenantDocument, doc_id, options=options)
    if doc is None or doc.tenant_id != tenant.id:
        raise HTTPException(status.HTTP_404_NOT_FOUND, "Document not found")
    return doc


AnyTenantUser = Annotated[
    User, Depends(require_role(UserRole.OWNER, UserRole.STAFF, UserRole.TENANT))
]


@router.post(
    "/tenants/{tenant_id}/documents",
    response_model=DocumentOut,
    status_code=status.HTTP_201_CREATED,
)
async def upload_document(
    tenant_id: uuid.UUID,
    user: AnyTenantUser,
    db: DbSession,
    document_type: Annotated[DocumentType, Form()],
    file: Annotated[UploadFile, File()],
) -> TenantDocument:
    """Owner, or the tenant themselves. Staff view only."""
    tenant = await _load_tenant(db, user, tenant_id, owner_only=True, tenant_self=True)

    content = await file.read(MAX_DOCUMENT_BYTES + 1)
    if not content:
        raise HTTPException(status.HTTP_400_BAD_REQUEST, "The file is empty")
    if len(content) > MAX_DOCUMENT_BYTES:
        raise HTTPException(
            413, "The file is larger than 2 MB"
        )
    media_type = _sniff(content)
    if media_type is None:
        raise HTTPException(
            status.HTTP_415_UNSUPPORTED_MEDIA_TYPE, "Upload a JPG, PNG or PDF file"
        )

    count = len((await db.scalars(select(TenantDocument.id).where(TenantDocument.tenant_id == tenant.id))).all())
    if count >= MAX_DOCUMENTS_PER_TENANT:
        raise HTTPException(
            status.HTTP_409_CONFLICT, f"At most {MAX_DOCUMENTS_PER_TENANT} documents per tenant"
        )

    doc = TenantDocument(
        tenant_id=tenant.id,
        document_type=document_type,
        filename=_safe_filename(file.filename),
        content_type=media_type,
        size_bytes=len(content),
        content=content,
    )
    db.add(doc)
    await db.commit()
    await db.refresh(doc)
    return doc


@router.get("/tenants/{tenant_id}/documents", response_model=list[DocumentOut])
async def list_documents(
    tenant_id: uuid.UUID, user: AnyTenantUser, db: DbSession
) -> list[TenantDocument]:
    tenant = await _load_tenant(db, user, tenant_id, tenant_self=True)
    return list(
        await db.scalars(
            select(TenantDocument)
            .where(TenantDocument.tenant_id == tenant.id)
            .order_by(TenantDocument.uploaded_at)
        )
    )


@router.get("/tenants/{tenant_id}/documents/{doc_id}/file")
async def download_document(
    tenant_id: uuid.UUID, doc_id: uuid.UUID, user: AnyTenantUser, db: DbSession
) -> Response:
    tenant = await _load_tenant(db, user, tenant_id, tenant_self=True)
    doc = await _load_document(db, tenant, doc_id, with_content=True)
    return Response(
        content=doc.content,
        media_type=doc.content_type,
        headers={
            "Content-Disposition": f'inline; filename="{doc.filename}"',
            # Never let a browser guess a different type, or run anything.
            "X-Content-Type-Options": "nosniff",
            "Content-Security-Policy": "default-src 'none'; sandbox",
            "Cache-Control": "private, no-store",
        },
    )


@router.patch("/tenants/{tenant_id}/documents/{doc_id}", response_model=DocumentOut)
async def verify_document(
    tenant_id: uuid.UUID,
    doc_id: uuid.UUID,
    payload: DocumentVerify,
    owner: RequireOwner,
    db: DbSession,
) -> TenantDocument:
    tenant = await _load_tenant(db, owner, tenant_id, owner_only=True)
    doc = await _load_document(db, tenant, doc_id)
    doc.verification_status = payload.verification_status
    if payload.verification_status == VerificationStatus.PENDING:
        doc.verified_at, doc.verified_by = None, None
    else:
        doc.verified_at, doc.verified_by = datetime.now(timezone.utc), owner.id
    await db.commit()
    await db.refresh(doc)
    return doc


@router.delete(
    "/tenants/{tenant_id}/documents/{doc_id}", status_code=status.HTTP_204_NO_CONTENT
)
async def delete_document(
    tenant_id: uuid.UUID, doc_id: uuid.UUID, user: AnyTenantUser, db: DbSession
) -> None:
    tenant = await _load_tenant(db, user, tenant_id, owner_only=True, tenant_self=True)
    doc = await _load_document(db, tenant, doc_id)
    if user.role == UserRole.TENANT and doc.verification_status == VerificationStatus.VERIFIED:
        raise HTTPException(
            status.HTTP_409_CONFLICT, "A verified document can only be removed by the owner"
        )
    await db.delete(doc)
    await db.commit()
