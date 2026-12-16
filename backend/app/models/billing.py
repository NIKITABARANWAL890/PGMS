"""Invoices, their line items, payments and security-deposit collections.

Two rules shape this file:

* Money is NUMERIC(10,2) / Decimal, never float.
* Nothing here is hard-deleted once money is involved. A wrong payment or
  deposit is *reversed* (kept, flagged, excluded from totals); a wrong invoice
  is *voided*. The audit trail is the point.

An invoice's status is deliberately not a column — see InvoiceStatus.
"""

from __future__ import annotations

import uuid
from datetime import date, datetime
from decimal import Decimal

from sqlalchemy import (
    CheckConstraint,
    Date,
    DateTime,
    Enum as SAEnum,
    ForeignKey,
    Index,
    Numeric,
    String,
    Text,
    text,
)
from sqlalchemy.dialects.postgresql import UUID as PGUUID
from sqlalchemy.orm import Mapped, mapped_column, relationship

from app.db.base import Base, created_at_col, uuid_pk
from app.models.enums import InvoiceItemType, PaymentMethod, enum_values


class Invoice(Base):
    __tablename__ = "invoices"
    __table_args__ = (
        CheckConstraint("total_amount > 0", name="invoices_total_amount_check"),
        CheckConstraint(
            "invoice_month = date_trunc('month', invoice_month)::date",
            name="invoices_month_is_first_of_month",
        ),
        Index("idx_invoices_tenant", "tenant_id"),
        Index("idx_invoices_pg_month", "pg_id", "invoice_month"),
        # One live invoice per tenant per month. Voided ones are excluded so a
        # month can be billed again after a mistake is voided.
        Index(
            "uq_invoices_tenant_month",
            "tenant_id",
            "invoice_month",
            unique=True,
            postgresql_where=text("voided_at IS NULL"),
        ),
    )

    id: Mapped[uuid.UUID] = uuid_pk()
    tenant_id: Mapped[uuid.UUID] = mapped_column(
        PGUUID(as_uuid=True), ForeignKey("tenants.id"), nullable=False
    )
    # Denormalised for the PG-wide dues and (Phase 6) reports.
    pg_id: Mapped[uuid.UUID] = mapped_column(
        PGUUID(as_uuid=True), ForeignKey("pgs.id"), nullable=False
    )
    invoice_month: Mapped[date] = mapped_column(Date, nullable=False)
    total_amount: Mapped[Decimal] = mapped_column(Numeric(10, 2), nullable=False)
    due_date: Mapped[date] = mapped_column(Date, nullable=False)
    note: Mapped[str | None] = mapped_column(String(300))
    created_by: Mapped[uuid.UUID] = mapped_column(
        PGUUID(as_uuid=True), ForeignKey("users.id"), nullable=False
    )
    created_at: Mapped[datetime] = created_at_col()
    voided_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    void_reason: Mapped[str | None] = mapped_column(String(300))

    items: Mapped[list["InvoiceItem"]] = relationship(
        back_populates="invoice",
        cascade="all, delete-orphan",
        order_by="InvoiceItem.position",
    )
    payments: Mapped[list["Payment"]] = relationship(
        back_populates="invoice", order_by="Payment.created_at"
    )


class InvoiceItem(Base):
    __tablename__ = "invoice_items"
    __table_args__ = (
        # Only 'other' may be negative (a discount).
        CheckConstraint(
            "item_type = 'other' OR amount >= 0", name="invoice_items_amount_check"
        ),
        Index("idx_invoice_items_invoice", "invoice_id"),
    )

    id: Mapped[uuid.UUID] = uuid_pk()
    invoice_id: Mapped[uuid.UUID] = mapped_column(
        PGUUID(as_uuid=True), ForeignKey("invoices.id", ondelete="CASCADE"), nullable=False
    )
    item_type: Mapped[InvoiceItemType] = mapped_column(
        SAEnum(InvoiceItemType, name="invoice_item_type", values_callable=enum_values),
        nullable=False,
    )
    label: Mapped[str | None] = mapped_column(String(100))
    amount: Mapped[Decimal] = mapped_column(Numeric(10, 2), nullable=False)
    position: Mapped[int] = mapped_column(nullable=False, server_default="0")

    invoice: Mapped["Invoice"] = relationship(back_populates="items")


class Payment(Base):
    __tablename__ = "payments"
    __table_args__ = (
        CheckConstraint("amount > 0", name="payments_amount_check"),
        Index("idx_payments_invoice", "invoice_id"),
    )

    id: Mapped[uuid.UUID] = uuid_pk()
    invoice_id: Mapped[uuid.UUID] = mapped_column(
        PGUUID(as_uuid=True), ForeignKey("invoices.id"), nullable=False
    )
    amount: Mapped[Decimal] = mapped_column(Numeric(10, 2), nullable=False)
    method: Mapped[PaymentMethod] = mapped_column(
        SAEnum(PaymentMethod, name="payment_method", values_callable=enum_values),
        nullable=False,
    )
    paid_on: Mapped[date] = mapped_column(Date, nullable=False)
    note: Mapped[str | None] = mapped_column(String(200))  # UTR, cheque number, ...
    recorded_by: Mapped[uuid.UUID] = mapped_column(
        PGUUID(as_uuid=True), ForeignKey("users.id"), nullable=False
    )
    created_at: Mapped[datetime] = created_at_col()
    reversed_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    reversed_by: Mapped[uuid.UUID | None] = mapped_column(
        PGUUID(as_uuid=True), ForeignKey("users.id")
    )
    reverse_reason: Mapped[str | None] = mapped_column(String(300))

    invoice: Mapped["Invoice"] = relationship(back_populates="payments")


class SecurityDeposit(Base):
    """One row per *collection*, so instalments keep their history. The deposit
    a tenant owes is `tenants.security_deposit`; what has been collected is the
    sum of live rows here."""

    __tablename__ = "security_deposits"
    __table_args__ = (
        CheckConstraint("amount > 0", name="security_deposits_amount_check"),
        Index("idx_security_deposits_tenant", "tenant_id"),
    )

    id: Mapped[uuid.UUID] = uuid_pk()
    tenant_id: Mapped[uuid.UUID] = mapped_column(
        PGUUID(as_uuid=True), ForeignKey("tenants.id"), nullable=False
    )
    amount: Mapped[Decimal] = mapped_column(Numeric(10, 2), nullable=False)
    method: Mapped[PaymentMethod] = mapped_column(
        SAEnum(PaymentMethod, name="payment_method", values_callable=enum_values),
        nullable=False,
    )
    collected_on: Mapped[date] = mapped_column(Date, nullable=False)
    note: Mapped[str | None] = mapped_column(String(200))
    recorded_by: Mapped[uuid.UUID] = mapped_column(
        PGUUID(as_uuid=True), ForeignKey("users.id"), nullable=False
    )
    created_at: Mapped[datetime] = created_at_col()
    reversed_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    reversed_by: Mapped[uuid.UUID | None] = mapped_column(
        PGUUID(as_uuid=True), ForeignKey("users.id")
    )
    reverse_reason: Mapped[str | None] = mapped_column(String(300))
