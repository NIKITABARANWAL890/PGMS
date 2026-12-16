"""Phase-1 enum types.

These mirror schema.sql exactly. Roles are a fixed enum on `users` rather than
a `roles` table — that is a deliberate decision (schema_notes.md section 1),
not an oversight: MVP roles are fixed, so a configurable table would model
flexibility that was explicitly deferred to post-MVP.

Only the enums used by the 8 Phase-1 tables are defined here. The other 12
enum types in schema.sql belong to Phases 2-6.
"""

import enum


class UserRole(str, enum.Enum):
    OWNER = "owner"
    STAFF = "staff"
    TENANT = "tenant"


class PGType(str, enum.Enum):
    """Owner UI guide 3.1 — Girls / Boys / Co-living."""

    GIRLS = "girls"
    BOYS = "boys"
    CO_LIVING = "co_living"


class RoomType(str, enum.Enum):
    SINGLE = "single"
    DOUBLE = "double"
    TRIPLE = "triple"
    SHARING = "sharing"


class BedStatus(str, enum.Enum):
    # 'maintenance' is a first-class state, not a derived one — the Staff
    # wireframe's "Rooms Needing Attention" panel shows it separately from
    # occupied/vacant.
    OCCUPIED = "occupied"
    VACANT = "vacant"
    MAINTENANCE = "maintenance"


def enum_values(enum_cls: type[enum.Enum]) -> list[str]:
    """For SQLAlchemy's values_callable, so Postgres stores 'owner', not 'OWNER'."""
    return [member.value for member in enum_cls]


class TenantStatus(str, enum.Enum):
    """The tenant lifecycle. Phase 2 only moves a tenant through the first
    three; the rest are driven by Phase 5's notice and settlement flows."""

    LEAD_BOOKED = "lead_booked"
    MOVE_IN = "move_in"
    ACTIVE = "active"
    NOTICE_GIVEN = "notice_given"
    MOVE_OUT = "move_out"
    SETTLED = "settled"
    EXITED = "exited"


class DocumentType(str, enum.Enum):
    AADHAAR = "aadhaar"
    PAN = "pan"
    STUDENT_ID = "student_id"
    OTHER = "other"


class VerificationStatus(str, enum.Enum):
    PENDING = "pending"
    VERIFIED = "verified"
    REJECTED = "rejected"


class InvoiceItemType(str, enum.Enum):
    RENT = "rent"
    ELECTRICITY = "electricity"
    MESS = "mess"
    OTHER = "other"


class PaymentMethod(str, enum.Enum):
    UPI = "upi"
    BANK_TRANSFER = "bank_transfer"
    CASH = "cash"
    CHEQUE = "cheque"


class InvoiceStatus(str, enum.Enum):
    """Never stored. Derived by app.services.billing from items, payments and
    today's date, so it cannot drift from the money (and 'overdue' can exist
    without a job running at midnight)."""

    UNPAID = "unpaid"
    PARTIAL = "partial"
    PAID = "paid"
    OVERDUE = "overdue"
    VOID = "void"
