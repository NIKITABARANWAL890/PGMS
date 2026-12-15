from __future__ import annotations

import uuid
from datetime import date, datetime
from decimal import Decimal

from pydantic import BaseModel, ConfigDict, EmailStr, Field

from app.models.enums import DocumentType, TenantStatus, VerificationStatus

Money = Decimal


class TenantCreate(BaseModel):
    full_name: str = Field(min_length=1, max_length=150)
    phone: str = Field(min_length=10, max_length=15)
    email: EmailStr | None = None
    date_of_birth: date | None = None
    emergency_contact_name: str | None = Field(default=None, max_length=150)
    emergency_contact_phone: str | None = Field(default=None, min_length=10, max_length=15)
    # Optional: if a bed is given and no rent is, the bed's own rent is used.
    monthly_rent: Money | None = Field(default=None, ge=0, max_digits=10, decimal_places=2)
    security_deposit: Money = Field(default=Decimal("0"), ge=0, max_digits=10, decimal_places=2)
    bed_id: uuid.UUID | None = None


class TenantUpdate(BaseModel):
    """Profile and money fields only. Bed and status have their own endpoints,
    because each carries rules that a plain field edit would skip."""

    full_name: str | None = Field(default=None, min_length=1, max_length=150)
    phone: str | None = Field(default=None, min_length=10, max_length=15)
    email: EmailStr | None = None
    date_of_birth: date | None = None
    emergency_contact_name: str | None = Field(default=None, max_length=150)
    emergency_contact_phone: str | None = Field(default=None, min_length=10, max_length=15)
    monthly_rent: Money | None = Field(default=None, ge=0, max_digits=10, decimal_places=2)
    security_deposit: Money | None = Field(default=None, ge=0, max_digits=10, decimal_places=2)
    move_in_date: date | None = None


class AssignBed(BaseModel):
    bed_id: uuid.UUID


class StatusChange(BaseModel):
    status: TenantStatus
    move_in_date: date | None = None


class BedLocation(BaseModel):
    bed_id: uuid.UUID
    bed_label: str
    room_id: uuid.UUID
    room_number: str
    floor_label: str
    building_name: str


class TenantOut(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: uuid.UUID
    pg_id: uuid.UUID
    pg_name: str
    full_name: str
    phone: str
    email: str | None
    date_of_birth: date | None
    emergency_contact_name: str | None
    emergency_contact_phone: str | None
    monthly_rent: Money
    security_deposit: Money
    status: TenantStatus
    move_in_date: date | None
    has_login: bool
    bed: BedLocation | None
    created_at: datetime


class TenantLoginOut(BaseModel):
    email: str
    temporary_password: str
    created: bool


class DocumentOut(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: uuid.UUID
    tenant_id: uuid.UUID
    document_type: DocumentType
    filename: str
    content_type: str
    size_bytes: int
    verification_status: VerificationStatus
    uploaded_at: datetime
    verified_at: datetime | None


class DocumentVerify(BaseModel):
    verification_status: VerificationStatus
