"""The one place invoice numbers are calculated.

Owner list, owner detail, PG dues, tenant list and tenant detail all build their
figures by calling `summarize`. There is no second implementation anywhere (no
SQL SUM that could disagree with it), so the owner and the tenant cannot be shown
different balances for the same invoice. That is Phase 3's Definition of Done.

Money is Decimal, quantised to paise. Nothing here uses float.
"""

from __future__ import annotations

from dataclasses import dataclass
from datetime import date, datetime, timedelta, timezone
from decimal import ROUND_HALF_UP, Decimal
from typing import Iterable

from app.models.billing import Invoice, Payment
from app.models.enums import InvoiceStatus

PAISE = Decimal("0.01")
ZERO = Decimal("0.00")

# India has no daylight saving, so a fixed offset is exact and needs no tz database.
IST = timezone(timedelta(hours=5, minutes=30))


def money(value: Decimal | int | str) -> Decimal:
    return Decimal(value).quantize(PAISE, rounding=ROUND_HALF_UP)


def today_ist() -> date:
    """"Today" for due dates. The server clock is UTC, which is a different date
    from India's for 5.5 hours of every day."""
    return datetime.now(IST).date()


def live_payments(payments: Iterable[Payment]) -> list[Payment]:
    return [p for p in payments if p.reversed_at is None]


@dataclass(frozen=True)
class InvoiceSummary:
    total: Decimal
    paid: Decimal
    balance: Decimal
    status: InvoiceStatus

    @property
    def is_open(self) -> bool:
        """Money still owed on a live invoice."""
        return self.status not in (InvoiceStatus.PAID, InvoiceStatus.VOID)


def summarize(invoice: Invoice, today: date | None = None) -> InvoiceSummary:
    """Total, paid, balance and status of one invoice. Needs `items` and
    `payments` loaded."""
    today = today or today_ist()
    total = money(sum((i.amount for i in invoice.items), ZERO))
    paid = money(sum((p.amount for p in live_payments(invoice.payments)), ZERO))
    balance = money(total - paid)

    if invoice.voided_at is not None:
        status = InvoiceStatus.VOID
    elif balance <= 0:
        status = InvoiceStatus.PAID
    elif invoice.due_date < today:
        # Even if partly paid: the unpaid part is late. `paid` still shows.
        status = InvoiceStatus.OVERDUE
    elif paid > 0:
        status = InvoiceStatus.PARTIAL
    else:
        status = InvoiceStatus.UNPAID

    return InvoiceSummary(total=total, paid=paid, balance=balance, status=status)


def first_of_month(value: date) -> date:
    return value.replace(day=1)


def default_due_date(invoice_month: date, today: date | None = None) -> date:
    """The 5th of the billed month, unless the owner picks another day.

    If that day has already passed for a month that is current or upcoming, a
    brand-new invoice would be overdue the moment it exists, so the default is a
    week from today instead. A past month being back-filled keeps its real,
    past due date.
    """
    today = today or today_ist()
    due = invoice_month.replace(day=5)
    if due < today and invoice_month >= first_of_month(today):
        return today + timedelta(days=7)
    return due


def month_label(value: date) -> str:
    return value.strftime("%B %Y")
