"""Invoices, payments and security deposits.

Rules worth knowing before changing anything here:

* Every figure comes from `app.services.billing.summarize`. Do not add a second
  calculation (a SQL SUM, a frontend sum) — the owner and tenant must see the
  same numbers for the same invoice.
* Only the owner writes. Staff have no money access in Phase 3. A tenant reads
  their own invoices, payments and deposit and nothing else.
* Money is never hard-deleted. Payments and deposits are *reversed*; invoices
  are *voided*; all stay visible and are excluded from totals.
* Anything that changes what is owed on an invoice locks the invoice row first,
  so two simultaneous requests cannot together over-pay it.
"""

from __future__ import annotations

import uuid
from datetime import date, datetime, timezone
from decimal import Decimal
from typing import Annotated

from fastapi import APIRouter, Depends, HTTPException, Query, status
from sqlalchemy import select
from sqlalchemy.exc import IntegrityError
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy.orm import selectinload

from app.api.deps import AccessiblePG, CurrentUser, DbSession, RequireOwner, require_role
from app.models.billing import Invoice, InvoiceItem, Payment, SecurityDeposit
from app.models.enums import InvoiceItemType, InvoiceStatus, TenantStatus, UserRole
from app.models.property import PG
from app.models.tenant import Tenant
from app.models.user import User
from app.schemas.billing import (
    BulkResult,
    DepositCreate,
    DepositEntryOut,
    DepositOut,
    DuesOut,
    InvoiceBulkCreate,
    InvoiceCreate,
    InvoiceItemIn,
    InvoiceItemOut,
    InvoiceOut,
    InvoiceRow,
    InvoiceUpdate,
    MonthSummary,
    PaymentCreate,
    PaymentOut,
    ReverseRequest,
    TenantDues,
    VoidRequest,
)
from app.services.billing import (
    ZERO,
    default_due_date,
    first_of_month,
    live_payments,
    money,
    month_label,
    summarize,
    today_ist,
)

router = APIRouter(tags=["billing"])

RequireTenant = Annotated[User, Depends(require_role(UserRole.TENANT))]

# Who can be billed. Phase 5 adds `notice_given`, which still owes rent.
BILLABLE = {TenantStatus.MOVE_IN, TenantStatus.ACTIVE}
# Who can have a deposit collected: a booking deposit is normal, so leads count.
DEPOSIT_OK = {
    TenantStatus.LEAD_BOOKED,
    TenantStatus.MOVE_IN,
    TenantStatus.ACTIVE,
    TenantStatus.NOTICE_GIVEN,
}

EARLIEST_MONTH = date(2020, 1, 1)


# ------------------------------------------------------------ small helpers


def _utcnow() -> datetime:
    return datetime.now(timezone.utc)


def _check_month(value: date) -> date:
    month = first_of_month(value)
    today = today_ist()
    next_month = (
        date(today.year + 1, 1, 1) if today.month == 12 else date(today.year, today.month + 1, 1)
    )
    if month < EARLIEST_MONTH or month > next_month:
        raise HTTPException(
            422,
            "Choose a billing month from this year or last, no later than next month",
        )
    return month


def _check_due(due: date | None, month: date) -> date:
    due = due or default_due_date(month, today_ist())
    if due < month:
        raise HTTPException(
            422,
            "The due date cannot be before the billing month starts",
        )
    return due


async def _owned_pg_id(db: AsyncSession, owner: User, pg_id: uuid.UUID) -> None:
    found = await db.scalar(select(PG.id).where(PG.id == pg_id, PG.owner_id == owner.id))
    if found is None:
        raise HTTPException(status.HTTP_403_FORBIDDEN, "You do not have access to this PG")


async def _owner_tenant(db: AsyncSession, owner: User, tenant_id: uuid.UUID) -> Tenant:
    tenant = await db.get(Tenant, tenant_id)
    if tenant is None:
        raise HTTPException(status.HTTP_404_NOT_FOUND, "Tenant not found")
    await _owned_pg_id(db, owner, tenant.pg_id)
    return tenant


async def _my_tenant(db: AsyncSession, user: User) -> Tenant:
    tenant = await db.scalar(select(Tenant).where(Tenant.user_id == user.id))
    if tenant is None:
        raise HTTPException(status.HTTP_404_NOT_FOUND, "No stay record is linked to this login")
    return tenant


def _invoice_select():
    return select(Invoice).options(selectinload(Invoice.items), selectinload(Invoice.payments))


async def _load_invoice(
    db: AsyncSession, invoice_id: uuid.UUID, *, lock: bool = False
) -> Invoice:
    # populate_existing: always read fresh from the database. Without it, an
    # invoice already in this session keeps its old `payments` list and a reply
    # sent right after recording a payment would show the old balance.
    query = _invoice_select().where(Invoice.id == invoice_id).execution_options(populate_existing=True)
    if lock:
        # Serialises everything that changes what this invoice owes.
        query = query.with_for_update(of=Invoice)
    invoice = (await db.execute(query)).scalar_one_or_none()
    if invoice is None:
        raise HTTPException(status.HTTP_404_NOT_FOUND, "Invoice not found")
    return invoice


async def _owner_invoice(
    db: AsyncSession, owner: User, invoice_id: uuid.UUID, *, lock: bool = False
) -> Invoice:
    invoice = await _load_invoice(db, invoice_id, lock=lock)
    await _owned_pg_id(db, owner, invoice.pg_id)
    return invoice


async def _tenant_names(db: AsyncSession, tenant_ids: set[uuid.UUID]) -> dict[uuid.UUID, str]:
    if not tenant_ids:
        return {}
    rows = await db.execute(select(Tenant.id, Tenant.full_name).where(Tenant.id.in_(tenant_ids)))
    return {tid: name for tid, name in rows}


# --------------------------------------------------------------- serialising


def _payment_out(payment: Payment, *, owner: bool) -> PaymentOut:
    return PaymentOut(
        id=payment.id,
        amount=payment.amount,
        method=payment.method,
        paid_on=payment.paid_on,
        note=payment.note,
        created_at=payment.created_at,
        reversed=payment.reversed_at is not None,
        reversed_at=payment.reversed_at,
        reverse_reason=payment.reverse_reason if owner else None,
    )


def _invoice_out(invoice: Invoice, tenant_name: str, *, owner: bool) -> InvoiceOut:
    s = summarize(invoice)
    return InvoiceOut(
        id=invoice.id,
        tenant_id=invoice.tenant_id,
        tenant_name=tenant_name,
        pg_id=invoice.pg_id,
        invoice_month=invoice.invoice_month,
        due_date=invoice.due_date,
        status=s.status,
        total=s.total,
        paid=s.paid,
        balance=s.balance,
        note=invoice.note,
        created_at=invoice.created_at,
        void_reason=invoice.void_reason if owner else None,
        items=[
            InvoiceItemOut(id=i.id, item_type=i.item_type, label=i.label, amount=i.amount)
            for i in invoice.items
        ],
        payments=[_payment_out(p, owner=owner) for p in invoice.payments],
    )


def _invoice_row(invoice: Invoice, tenant_name: str) -> InvoiceRow:
    s = summarize(invoice)
    return InvoiceRow(
        id=invoice.id,
        tenant_id=invoice.tenant_id,
        tenant_name=tenant_name,
        pg_id=invoice.pg_id,
        invoice_month=invoice.invoice_month,
        due_date=invoice.due_date,
        status=s.status,
        total=s.total,
        paid=s.paid,
        balance=s.balance,
    )


async def _full_out(db: AsyncSession, invoice: Invoice, *, owner: bool) -> InvoiceOut:
    names = await _tenant_names(db, {invoice.tenant_id})
    return _invoice_out(invoice, names.get(invoice.tenant_id, ""), owner=owner)


def _set_items(invoice: Invoice, items: list[InvoiceItemIn]) -> None:
    """The only place an invoice's lines and stored total are written, so the
    stored total cannot disagree with the lines."""
    invoice.items.clear()
    for position, item in enumerate(items):
        invoice.items.append(
            InvoiceItem(
                item_type=item.item_type,
                label=(item.label or "").strip() or None,
                amount=money(item.amount),
                position=position,
            )
        )
    invoice.total_amount = money(sum((i.amount for i in items), ZERO))


# ------------------------------------------------------------ owner: invoices


@router.post(
    "/tenants/{tenant_id}/invoices", response_model=InvoiceOut, status_code=status.HTTP_201_CREATED
)
async def create_invoice(
    tenant_id: uuid.UUID, body: InvoiceCreate, owner: RequireOwner, db: DbSession
):
    tenant = await _owner_tenant(db, owner, tenant_id)
    if tenant.status not in BILLABLE:
        raise HTTPException(
            status.HTTP_409_CONFLICT,
            "Only tenants who have moved in can be billed. Mark them as moved in first.",
        )
    month = _check_month(body.invoice_month)
    tenant_name = tenant.full_name  # read now: a rollback below expires the object
    invoice = Invoice(
        tenant_id=tenant.id,
        pg_id=tenant.pg_id,
        invoice_month=month,
        due_date=_check_due(body.due_date, month),
        note=(body.note or "").strip() or None,
        created_by=owner.id,
        total_amount=ZERO,
    )
    _set_items(invoice, body.items)
    db.add(invoice)
    try:
        await db.flush()
    except IntegrityError:
        await db.rollback()
        raise HTTPException(
            status.HTTP_409_CONFLICT,
            f"{tenant_name} already has an invoice for {month_label(month)}. "
            "Edit it, or void it first.",
        )
    await db.commit()
    return await _full_out(db, await _load_invoice(db, invoice.id), owner=True)


@router.post("/pgs/{pg_id}/invoices/bulk", response_model=BulkResult)
async def generate_rent_for_all(
    pg: AccessiblePG, body: InvoiceBulkCreate, owner: RequireOwner, db: DbSession
):
    """One rent-only invoice for every eligible tenant. Owner-triggered, never
    automatic. Electricity and extras are added afterwards by editing."""
    await _owned_pg_id(db, owner, pg.id)
    month = _check_month(body.invoice_month)
    due = _check_due(body.due_date, month)

    tenants = (
        await db.scalars(select(Tenant).where(Tenant.pg_id == pg.id).order_by(Tenant.full_name))
    ).all()
    already = set(
        await db.scalars(
            select(Invoice.tenant_id).where(
                Invoice.pg_id == pg.id,
                Invoice.invoice_month == month,
                Invoice.voided_at.is_(None),
            )
        )
    )

    created = skipped_existing = skipped_not_billable = 0
    for tenant in tenants:
        if tenant.status not in BILLABLE or tenant.monthly_rent <= 0:
            skipped_not_billable += 1
            continue
        if tenant.id in already:
            skipped_existing += 1
            continue
        invoice = Invoice(
            tenant_id=tenant.id,
            pg_id=pg.id,
            invoice_month=month,
            due_date=due,
            created_by=owner.id,
            total_amount=ZERO,
        )
        _set_items(
            invoice,
            [InvoiceItemIn(item_type=InvoiceItemType.RENT, amount=tenant.monthly_rent)],
        )
        db.add(invoice)
        created += 1

    try:
        await db.commit()
    except IntegrityError:
        # Someone generated the same month at the same moment.
        await db.rollback()
        raise HTTPException(
            status.HTTP_409_CONFLICT, "Invoices for this month were just generated. Refresh."
        )
    return BulkResult(
        created=created,
        skipped_existing=skipped_existing,
        skipped_not_billable=skipped_not_billable,
    )


@router.get("/pgs/{pg_id}/invoices", response_model=list[InvoiceRow])
async def list_invoices(
    pg: AccessiblePG,
    owner: RequireOwner,
    db: DbSession,
    month: date | None = None,
    status_filter: Annotated[InvoiceStatus | None, Query(alias="status")] = None,
    tenant_id: uuid.UUID | None = None,
):
    await _owned_pg_id(db, owner, pg.id)
    query = _invoice_select().where(Invoice.pg_id == pg.id)
    if month is not None:
        query = query.where(Invoice.invoice_month == first_of_month(month))
    if tenant_id is not None:
        query = query.where(Invoice.tenant_id == tenant_id)
    invoices = (
        await db.scalars(query.order_by(Invoice.invoice_month.desc(), Invoice.created_at.desc()))
    ).all()
    names = await _tenant_names(db, {i.tenant_id for i in invoices})
    rows = [_invoice_row(i, names.get(i.tenant_id, "")) for i in invoices]
    if status_filter is not None:
        rows = [r for r in rows if r.status == status_filter]
    return rows


@router.get("/pgs/{pg_id}/dues", response_model=DuesOut)
async def pg_dues(pg: AccessiblePG, owner: RequireOwner, db: DbSession, month: date | None = None):
    """What is owed across the PG, plus the selected month's billed / collected."""
    await _owned_pg_id(db, owner, pg.id)
    month = first_of_month(month or today_ist())
    invoices = (
        await db.scalars(_invoice_select().where(Invoice.pg_id == pg.id, Invoice.voided_at.is_(None)))
    ).all()
    tenants = {
        t.id: t for t in (await db.scalars(select(Tenant).where(Tenant.pg_id == pg.id))).all()
    }

    billed = collected = outstanding_month = ZERO
    count = 0
    per_tenant: dict[uuid.UUID, dict] = {}
    outstanding_total = overdue_total = ZERO

    for invoice in invoices:
        s = summarize(invoice)
        if invoice.invoice_month == month:
            count += 1
            billed += s.total
            collected += s.paid
            outstanding_month += s.balance
        if s.balance <= 0:
            continue
        outstanding_total += s.balance
        late = s.status == InvoiceStatus.OVERDUE
        if late:
            overdue_total += s.balance
        row = per_tenant.setdefault(
            invoice.tenant_id,
            {"outstanding": ZERO, "overdue": ZERO, "open": 0, "oldest": invoice.due_date},
        )
        row["outstanding"] += s.balance
        row["overdue"] += s.balance if late else ZERO
        row["open"] += 1
        row["oldest"] = min(row["oldest"], invoice.due_date)

    rows = [
        TenantDues(
            tenant_id=tid,
            tenant_name=tenants[tid].full_name if tid in tenants else "",
            phone=tenants[tid].phone if tid in tenants else "",
            outstanding=money(v["outstanding"]),
            overdue=money(v["overdue"]),
            open_invoices=v["open"],
            oldest_due_date=v["oldest"],
        )
        for tid, v in per_tenant.items()
    ]
    # Most overdue first: that is the list an owner works down.
    rows.sort(key=lambda r: (r.overdue <= 0, r.oldest_due_date))
    return DuesOut(
        month_summary=MonthSummary(
            month=month,
            invoice_count=count,
            billed=money(billed),
            collected=money(collected),
            outstanding=money(outstanding_month),
        ),
        outstanding_total=money(outstanding_total),
        overdue_total=money(overdue_total),
        tenants=rows,
    )


@router.get("/invoices/{invoice_id}", response_model=InvoiceOut)
async def get_invoice(invoice_id: uuid.UUID, user: CurrentUser, db: DbSession):
    """One endpoint for owner and tenant, so both are served by the same code
    path and the same numbers. A tenant only reaches their own, non-void ones."""
    invoice = await _load_invoice(db, invoice_id)
    if user.role == UserRole.OWNER:
        await _owned_pg_id(db, user, invoice.pg_id)
        return await _full_out(db, invoice, owner=True)
    if user.role == UserRole.TENANT:
        tenant = await _my_tenant(db, user)
        if invoice.tenant_id != tenant.id:
            raise HTTPException(status.HTTP_403_FORBIDDEN, "You can only view your own bills")
        if invoice.voided_at is not None:
            raise HTTPException(status.HTTP_404_NOT_FOUND, "Invoice not found")
        return await _full_out(db, invoice, owner=False)
    raise HTTPException(status.HTTP_403_FORBIDDEN, "This action is not available for your role")


@router.patch("/invoices/{invoice_id}", response_model=InvoiceOut)
async def update_invoice(
    invoice_id: uuid.UUID, body: InvoiceUpdate, owner: RequireOwner, db: DbSession
):
    invoice = await _owner_invoice(db, owner, invoice_id, lock=True)
    _require_editable(invoice)
    if body.items is not None:
        _set_items(invoice, body.items)
    if body.due_date is not None:
        invoice.due_date = _check_due(body.due_date, invoice.invoice_month)
    if body.note is not None:
        invoice.note = body.note.strip() or None
    await db.commit()
    return await _full_out(db, await _load_invoice(db, invoice_id), owner=True)


@router.post("/invoices/{invoice_id}/void", response_model=InvoiceOut)
async def void_invoice(
    invoice_id: uuid.UUID, body: VoidRequest, owner: RequireOwner, db: DbSession
):
    invoice = await _owner_invoice(db, owner, invoice_id, lock=True)
    _require_editable(invoice)
    invoice.voided_at = _utcnow()
    invoice.void_reason = (body.reason or "").strip() or None
    await db.commit()
    return await _full_out(db, await _load_invoice(db, invoice_id), owner=True)


def _require_editable(invoice: Invoice) -> None:
    if invoice.voided_at is not None:
        raise HTTPException(status.HTTP_409_CONFLICT, "This invoice has been voided")
    if live_payments(invoice.payments):
        raise HTTPException(
            status.HTTP_409_CONFLICT,
            "This invoice already has payments. Reverse them first if the invoice is wrong.",
        )


# ------------------------------------------------------------ owner: payments


@router.post(
    "/invoices/{invoice_id}/payments",
    response_model=InvoiceOut,
    status_code=status.HTTP_201_CREATED,
)
async def record_payment(
    invoice_id: uuid.UUID, body: PaymentCreate, owner: RequireOwner, db: DbSession
):
    invoice = await _owner_invoice(db, owner, invoice_id, lock=True)
    if invoice.voided_at is not None:
        raise HTTPException(status.HTTP_409_CONFLICT, "This invoice has been voided")
    if body.paid_on > today_ist():
        raise HTTPException(422, "The payment date cannot be in the future")

    balance = summarize(invoice).balance
    amount = money(body.amount)
    if amount > balance:
        raise HTTPException(
            422,
            f"That is more than the balance. Only ₹{balance:,.2f} is outstanding on this invoice."
            if balance > 0
            else "This invoice is already fully paid.",
        )

    db.add(
        Payment(
            invoice_id=invoice.id,
            amount=amount,
            method=body.method,
            paid_on=body.paid_on,
            note=(body.note or "").strip() or None,
            recorded_by=owner.id,
        )
    )
    await db.commit()
    return await _full_out(db, await _load_invoice(db, invoice_id), owner=True)


@router.post("/payments/{payment_id}/reverse", response_model=InvoiceOut)
async def reverse_payment(
    payment_id: uuid.UUID, body: ReverseRequest, owner: RequireOwner, db: DbSession
):
    payment = await db.get(Payment, payment_id)
    if payment is None:
        raise HTTPException(status.HTTP_404_NOT_FOUND, "Payment not found")
    invoice = await _owner_invoice(db, owner, payment.invoice_id, lock=True)
    payment = next(p for p in invoice.payments if p.id == payment_id)
    if payment.reversed_at is not None:
        raise HTTPException(status.HTTP_409_CONFLICT, "This payment was already reversed")
    payment.reversed_at = _utcnow()
    payment.reversed_by = owner.id
    payment.reverse_reason = body.reason.strip()
    await db.commit()
    return await _full_out(db, await _load_invoice(db, invoice.id), owner=True)


# ------------------------------------------------------------ tenant: reading


@router.get("/tenants/me/invoices", response_model=list[InvoiceOut])
async def my_invoices(user: RequireTenant, db: DbSession):
    """Newest first. The tenant sees the full invoice (lines and payments) in
    the list so one screen can show the bill and the history."""
    tenant = await _my_tenant(db, user)
    invoices = (
        await db.scalars(
            _invoice_select()
            .where(Invoice.tenant_id == tenant.id, Invoice.voided_at.is_(None))
            .order_by(Invoice.invoice_month.desc())
        )
    ).all()
    return [_invoice_out(i, tenant.full_name, owner=False) for i in invoices]


# ------------------------------------------------------------------ deposits


def _deposit_out(tenant: Tenant, entries: list[SecurityDeposit], *, owner: bool) -> DepositOut:
    collected = money(sum((e.amount for e in entries if e.reversed_at is None), ZERO))
    required = money(tenant.security_deposit)
    return DepositOut(
        required=required,
        collected=collected,
        pending=money(max(required - collected, ZERO)),
        entries=[
            DepositEntryOut(
                id=e.id,
                amount=e.amount,
                method=e.method,
                collected_on=e.collected_on,
                note=e.note,
                reversed=e.reversed_at is not None,
                reversed_at=e.reversed_at,
                reverse_reason=e.reverse_reason if owner else None,
            )
            for e in entries
        ],
    )


async def _deposit_entries(db: AsyncSession, tenant_id: uuid.UUID) -> list[SecurityDeposit]:
    return list(
        (
            await db.scalars(
                select(SecurityDeposit)
                .where(SecurityDeposit.tenant_id == tenant_id)
                .order_by(SecurityDeposit.collected_on, SecurityDeposit.created_at)
            )
        ).all()
    )


@router.get("/tenants/me/deposit", response_model=DepositOut)
async def my_deposit(user: RequireTenant, db: DbSession):
    tenant = await _my_tenant(db, user)
    return _deposit_out(tenant, await _deposit_entries(db, tenant.id), owner=False)


@router.get("/tenants/{tenant_id}/deposit", response_model=DepositOut)
async def tenant_deposit(tenant_id: uuid.UUID, owner: RequireOwner, db: DbSession):
    tenant = await _owner_tenant(db, owner, tenant_id)
    return _deposit_out(tenant, await _deposit_entries(db, tenant.id), owner=True)


@router.post(
    "/tenants/{tenant_id}/deposits", response_model=DepositOut, status_code=status.HTTP_201_CREATED
)
async def collect_deposit(
    tenant_id: uuid.UUID, body: DepositCreate, owner: RequireOwner, db: DbSession
):
    tenant = await _owner_tenant(db, owner, tenant_id)
    # Lock the tenant so two simultaneous collections cannot together exceed it.
    await db.execute(select(Tenant.id).where(Tenant.id == tenant.id).with_for_update())
    await db.refresh(tenant)
    if tenant.status not in DEPOSIT_OK:
        raise HTTPException(status.HTTP_409_CONFLICT, "This tenant has left, so no deposit can be collected")
    if body.collected_on > today_ist():
        raise HTTPException(422, "The date cannot be in the future")

    entries = await _deposit_entries(db, tenant.id)
    state = _deposit_out(tenant, entries, owner=True)
    amount = money(body.amount)
    if state.required <= 0:
        raise HTTPException(
            422,
            "Set this tenant's security deposit amount first (Edit tenant).",
        )
    if amount > state.pending:
        raise HTTPException(
            422,
            f"That is more than the deposit still pending (₹{state.pending:,.2f}).",
        )

    db.add(
        SecurityDeposit(
            tenant_id=tenant.id,
            amount=amount,
            method=body.method,
            collected_on=body.collected_on,
            note=(body.note or "").strip() or None,
            recorded_by=owner.id,
        )
    )
    await db.commit()
    return _deposit_out(tenant, await _deposit_entries(db, tenant.id), owner=True)


@router.post("/deposits/{deposit_id}/reverse", response_model=DepositOut)
async def reverse_deposit(
    deposit_id: uuid.UUID, body: ReverseRequest, owner: RequireOwner, db: DbSession
):
    entry = await db.get(SecurityDeposit, deposit_id)
    if entry is None:
        raise HTTPException(status.HTTP_404_NOT_FOUND, "Deposit entry not found")
    tenant = await _owner_tenant(db, owner, entry.tenant_id)
    if entry.reversed_at is not None:
        raise HTTPException(status.HTTP_409_CONFLICT, "This entry was already reversed")
    entry.reversed_at = _utcnow()
    entry.reversed_by = owner.id
    entry.reverse_reason = body.reason.strip()
    await db.commit()
    return _deposit_out(tenant, await _deposit_entries(db, tenant.id), owner=True)
