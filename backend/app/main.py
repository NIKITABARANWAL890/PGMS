"""FastAPI application entrypoint."""

from fastapi import FastAPI
from fastapi.middleware.cors import CORSMiddleware

from app.core.config import settings
from app.api.routes import auth, billing, pgs, staff, structure, tenants

app = FastAPI(
    title=settings.app_name,
    version="0.1.0",
    description=(
        "Phases 1-3: auth, the PG/building/floor/room/bed hierarchy, staff PG "
        "assignment, tenants (profile, bed assignment, documents, login), and "
        "billing (invoices, payments, security deposits). "
        "Complaints, move-outs and dashboards arrive in Phases 4-6."
    ),
)

app.add_middleware(
    CORSMiddleware,
    allow_origins=settings.cors_origin_list,
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)

app.include_router(auth.router)
app.include_router(pgs.router)
app.include_router(structure.router)
app.include_router(staff.router)
app.include_router(tenants.router)
app.include_router(billing.router)


@app.get("/health", tags=["meta"])
async def health() -> dict[str, str]:
    return {"status": "ok", "phase": "3"}
