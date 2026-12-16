from __future__ import annotations

import uuid
from datetime import date, datetime
from decimal import Decimal

from pydantic import BaseModel, Field, field_validator, model_validator

from app.models.enums import InvoiceItemType, InvoiceStatus, PaymentMethod

# One line or one payment above this is almost certainly a typo.
MAX_AMOUNT = Decimal("1000000")


def _amount(**extra):
    return Field(max_digits=10, decimal_places=2, **extra)


class InvoiceItemIn(BaseModel):
    item_type: InvoiceItemType
    label: str | None = Field(default=None, max_length=100)
    amount: Decimal = _amount()

    @model_validator(mode="after")
    def _check(self):
        if abs(self.amount) > MAX_AMOUNT:
            raise ValueError("A single line cannot exceed ₹10,00,000")
        if self.item_type == InvoiceItemType.OTHER:
            if not (self.label or "").strip():
                raise ValueError("Describe an 'other' charge, for example 'Laundry' or 'Discount'")
        elif self.amount < 0:
            raise ValueError("Only an 'other' line can be negative (a discount)")
        return self


def _validate_items(items: list[InvoiceItemIn]) -> list[InvoiceItemIn]:
    if sum(1 for i in items if i.item_type == InvoiceItemType.RENT) > 1:
        raise ValueError("An invoice can have only one rent line")
    if sum((i.amount for i in items), Decimal("0")) <= 0:
        raise ValueError("The invoice total must be more than zero")
    return items


class InvoiceCreate(BaseModel):
    invoice_month: date
    due_date: date | None = None
    note: str | None = Field(default=None, max_length=300)
    items: list[InvoiceItemIn] = Field(min_length=1, max_length=20)

    @field_validator("items")
    @classmethod
    def _items(cls, value):
        return _validate_items(value)


class InvoiceUpdate(BaseModel):
    due_date: date | None = None
    note: str | None = Field(default=None, max_length=300)
    items: list[InvoiceItemIn] | None = Field(default=None, min_length=1, max_length=20)

    @field_validator("items")
    @classmethod
    def _items(cls, value):
        return _validate_items(value) if value is not None else value


class InvoiceBulkCreate(BaseModel):
    invoice_month: date
    due_date: date | None = None


class VoidRequest(BaseModel):
    reason: str | None = Field(default=None, max_length=300)


class PaymentCreate(BaseModel):
    amount: Decimal = _amount(gt=0)
    method: PaymentMethod
    paid_on: date
    note: str | None = Field(default=None, max_length=200)

    @field_validator("amount")
    @classmethod
    def _cap(cls, value):
        if value > MAX_AMOUNT:
            raise ValueError("A single payment cannot exceed ₹10,00,000")
        return value


class ReverseRequest(BaseModel):
    reason: str = Field(min_length=3, max_length=300)


class DepositCreate(BaseModel):
    amount: Decimal = _amount(gt=0)
    method: PaymentMethod
    collected_on: date
    note: str | None = Field(default=None, max_length=200)


# ---------------------------------------------------------------- responses


class InvoiceItemOut(BaseModel):
    id: uuid.UUID
    item_type: InvoiceItemType
    label: str | None
    amount: Decimal


class PaymentOut(BaseModel):
    id: uuid.UUID
    amount: Decimal
    method: PaymentMethod
    paid_on: date
    note: str | None
    created_at: datetime
    reversed: bool
    reversed_at: datetime | None
    # Owner only. A tenant is told a payment was reversed, not the owner's notes.
    reverse_reason: str | None = None


class InvoiceOut(BaseModel):
    id: uuid.UUID
    tenant_id: uuid.UUID
    tenant_name: str
    pg_id: uuid.UUID
    invoice_month: date
    due_date: date
    status: InvoiceStatus
    total: Decimal
    paid: Decimal
    balance: Decimal
    note: str | None
    created_at: datetime
    void_reason: str | None = None
    items: list[InvoiceItemOut]
    payments: list[PaymentOut]


class InvoiceRow(BaseModel):
    """A list row: the same figures, without the line-by-line detail."""

    id: uuid.UUID
    tenant_id: uuid.UUID
    tenant_name: str
    pg_id: uuid.UUID
    invoice_month: date
    due_date: date
    status: InvoiceStatus
    total: Decimal
    paid: Decimal
    balance: Decimal


class BulkResult(BaseModel):
    created: int
    skipped_existing: int
    skipped_not_billable: int


class MonthSummary(BaseModel):
    month: date
    invoice_count: int
    billed: Decimal
    collected: Decimal
    outstanding: Decimal


class TenantDues(BaseModel):
    tenant_id: uuid.UUID
    tenant_name: str
    phone: str
    outstanding: Decimal
    overdue: Decimal
    open_invoices: int
    oldest_due_date: date


class DuesOut(BaseModel):
    month_summary: MonthSummary
    outstanding_total: Decimal
    overdue_total: Decimal
    tenants: list[TenantDues]


class DepositEntryOut(BaseModel):
    id: uuid.UUID
    amount: Decimal
    method: PaymentMethod
    collected_on: date
    note: str | None
    reversed: bool
    reversed_at: datetime | None
    reverse_reason: str | None = None


class DepositOut(BaseModel):
    required: Decimal
    collected: Decimal
    pending: Decimal
    entries: list[DepositEntryOut]
