from __future__ import annotations

import uuid
from datetime import date, datetime
from decimal import Decimal
from typing import TYPE_CHECKING

from sqlalchemy import (
    CheckConstraint,
    Date,
    DateTime,
    Enum as SAEnum,
    ForeignKey,
    Index,
    Integer,
    LargeBinary,
    Numeric,
    String,
    text,
)
from sqlalchemy.dialects.postgresql import UUID as PGUUID
from sqlalchemy.orm import Mapped, deferred, mapped_column, relationship

from app.db.base import Base, created_at_col, updated_at_col, uuid_pk
from app.models.enums import (
    DocumentType,
    TenantStatus,
    VerificationStatus,
    enum_values,
)

if TYPE_CHECKING:
    from app.models.property import Bed


class Tenant(Base):
    __tablename__ = "tenants"
    __table_args__ = (
        CheckConstraint("monthly_rent >= 0", name="tenants_monthly_rent_check"),
        CheckConstraint("security_deposit >= 0", name="tenants_security_deposit_check"),
        Index("idx_tenants_pg", "pg_id"),
        Index("idx_tenants_status", "status"),
        # A bed holds at most one tenant. Enforced by the database, not just by
        # the assignment code, so two simultaneous requests cannot both win.
        Index(
            "uq_tenants_bed",
            "bed_id",
            unique=True,
            postgresql_where=text("bed_id IS NOT NULL"),
        ),
        # The same person entered twice in one PG. Exited tenants are excluded
        # so someone who left can come back later.
        Index(
            "uq_tenants_pg_phone",
            "pg_id",
            "phone",
            unique=True,
            postgresql_where=text("status <> 'exited'"),
        ),
    )

    id: Mapped[uuid.UUID] = uuid_pk()
    # Nullable: a lead has no login until the owner gives them one.
    user_id: Mapped[uuid.UUID | None] = mapped_column(
        PGUUID(as_uuid=True), ForeignKey("users.id"), unique=True
    )
    pg_id: Mapped[uuid.UUID] = mapped_column(
        PGUUID(as_uuid=True), ForeignKey("pgs.id"), nullable=False
    )
    bed_id: Mapped[uuid.UUID | None] = mapped_column(
        PGUUID(as_uuid=True), ForeignKey("beds.id")
    )
    full_name: Mapped[str] = mapped_column(String(150), nullable=False)
    phone: Mapped[str] = mapped_column(String(15), nullable=False)
    email: Mapped[str | None] = mapped_column(String(255))
    date_of_birth: Mapped[date | None] = mapped_column(Date)
    emergency_contact_name: Mapped[str | None] = mapped_column(String(150))
    emergency_contact_phone: Mapped[str | None] = mapped_column(String(15))
    monthly_rent: Mapped[Decimal] = mapped_column(Numeric(10, 2), nullable=False)
    security_deposit: Mapped[Decimal] = mapped_column(Numeric(10, 2), nullable=False)
    status: Mapped[TenantStatus] = mapped_column(
        SAEnum(TenantStatus, name="tenant_status", values_callable=enum_values),
        nullable=False,
        server_default=TenantStatus.LEAD_BOOKED.value,
        default=TenantStatus.LEAD_BOOKED,
    )
    move_in_date: Mapped[date | None] = mapped_column(Date)
    created_at: Mapped[datetime] = created_at_col()
    updated_at: Mapped[datetime] = updated_at_col()

    bed: Mapped["Bed | None"] = relationship()
    documents: Mapped[list["TenantDocument"]] = relationship(
        back_populates="tenant", cascade="all, delete-orphan"
    )


class TenantDocument(Base):
    """A KYC document, stored in the database itself.

    The file bytes are `deferred`, so listing a tenant's documents never pulls
    megabytes of Aadhaar scans off the disk — only the one download endpoint
    asks for them.
    """

    __tablename__ = "tenant_documents"
    __table_args__ = (Index("idx_tenant_documents_tenant", "tenant_id"),)

    id: Mapped[uuid.UUID] = uuid_pk()
    tenant_id: Mapped[uuid.UUID] = mapped_column(
        PGUUID(as_uuid=True), ForeignKey("tenants.id", ondelete="CASCADE"), nullable=False
    )
    document_type: Mapped[DocumentType] = mapped_column(
        SAEnum(DocumentType, name="document_type", values_callable=enum_values),
        nullable=False,
    )
    filename: Mapped[str] = mapped_column(String(255), nullable=False)
    content_type: Mapped[str] = mapped_column(String(100), nullable=False)
    size_bytes: Mapped[int] = mapped_column(Integer, nullable=False)
    content: Mapped[bytes] = deferred(mapped_column(LargeBinary, nullable=False))
    verification_status: Mapped[VerificationStatus] = mapped_column(
        SAEnum(
            VerificationStatus, name="verification_status", values_callable=enum_values
        ),
        nullable=False,
        server_default=VerificationStatus.PENDING.value,
        default=VerificationStatus.PENDING,
    )
    uploaded_at: Mapped[datetime] = created_at_col()
    verified_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    verified_by: Mapped[uuid.UUID | None] = mapped_column(
        PGUUID(as_uuid=True), ForeignKey("users.id")
    )

    tenant: Mapped["Tenant"] = relationship(back_populates="documents")
