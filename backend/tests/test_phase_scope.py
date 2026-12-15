"""Scope guard: nothing from a later phase may creep in early.

Phases 1-2 own ten tables. Billing, complaints, move-outs and notices wait.

These are plain synchronous checks -- they inspect the app's own metadata, so
they need no database and no event loop.
"""

from __future__ import annotations


def test_no_phase_3_to_6_tables_are_modelled():
    """Phases 1-2 own 10 tables. Anything else here would be the next phase's work."""
    from app.models import Base

    assert sorted(Base.metadata.tables) == [
        "beds",
        "buildings",
        "floors",
        "pgs",
        "refresh_tokens",
        "rooms",
        "staff_assignments",
        "tenant_documents",
        "tenants",
        "users",
    ]


def test_no_billing_complaint_or_moveout_endpoints_exist():
    from app.main import app

    paths = list(app.openapi()["paths"])
    forbidden = (
        "invoice",
        "bill",
        "payment",
        "complaint",
        "moveout",
        "move-out",
        "settlement",
        "notice",
        "notification",
    )
    offenders = [p for p in paths if any(word in p.lower() for word in forbidden)]
    assert offenders == [], f"Phase 3-6 endpoints leaked into Phase 2: {offenders}"


def test_no_staff_permissions_table_exists():
    """The deferred permission matrix must stay deferred (plan section 2A)."""
    from app.models import Base

    assert "staff_permissions" not in Base.metadata.tables
    assert "roles" not in Base.metadata.tables, "roles is a fixed enum, not a table"
