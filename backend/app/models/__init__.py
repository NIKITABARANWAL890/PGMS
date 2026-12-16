"""Models for Phases 1-3: the foundation tables, tenants and their documents, and billing.

Complaints, move-outs, notices and notifications exist in schema.sql
but belong to Phases 3-6 and are deliberately not modelled yet: migrating
tables nothing queries is wasted motion (phase1_tasks.md section 2).
"""

from app.db.base import Base
from app.models.billing import Invoice, InvoiceItem, Payment, SecurityDeposit
from app.models.enums import (
    BedStatus,
    DocumentType,
    InvoiceItemType,
    InvoiceStatus,
    PaymentMethod,
    RoomType,
    TenantStatus,
    UserRole,
    VerificationStatus,
)
from app.models.property import PG, Bed, Building, Floor, Room
from app.models.refresh_token import RefreshToken
from app.models.staff_assignment import StaffAssignment
from app.models.tenant import Tenant, TenantDocument
from app.models.user import User

__all__ = [
    "Base",
    "Bed",
    "BedStatus",
    "Building",
    "DocumentType",
    "Floor",
    "Invoice",
    "InvoiceItem",
    "InvoiceItemType",
    "InvoiceStatus",
    "Payment",
    "PaymentMethod",
    "SecurityDeposit",
    "PG",
    "RefreshToken",
    "Room",
    "RoomType",
    "StaffAssignment",
    "Tenant",
    "TenantDocument",
    "TenantStatus",
    "User",
    "UserRole",
    "VerificationStatus",
]
