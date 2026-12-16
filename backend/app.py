import logging
import sys
from contextlib import asynccontextmanager
from pathlib import Path

BASE_BACKEND_DIR = Path(__file__).resolve().parent
if str(BASE_BACKEND_DIR) not in sys.path:
    sys.path.insert(0, str(BASE_BACKEND_DIR))

import uvicorn
from fastapi import FastAPI, HTTPException
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import FileResponse
from fastapi.staticfiles import StaticFiles

from config import PROJECT_ROOT, settings
from database.db import init_db
from routes.admin import router as admin_router
from routes.signage_kiosk import router as signage_kiosk_router

logging.basicConfig(
    level=logging.INFO,
    format="%(asctime)s | %(levelname)s | %(message)s",
)
logger = logging.getLogger("signage-cms")


@asynccontextmanager
async def lifespan(_app: FastAPI):
    try:
        init_db()
        logger.info("Base de datos PostgreSQL verificada y tablas listas.")
    except Exception as exc:
        logger.warning(
            "No se pudo conectar aún a PostgreSQL (%s). "
            "Asegúrate de levantar 'docker compose up -d' en digital-signage-cms.",
            exc,
        )
    yield


app = FastAPI(
    title="Digital Signage CMS API",
    description="Panel de Control estilo Screenly para Verificadores de Precio y Pantallas de Turnos",
    version="1.0.0",
    lifespan=lifespan,
)

allow_all = "*" in settings.CORS_ORIGINS
app.add_middleware(
    CORSMiddleware,
    allow_origins=["*"] if allow_all else settings.CORS_ORIGINS,
    allow_credentials=False if allow_all else True,
    allow_methods=["*"],
    allow_headers=["*"],
)

# Endpoints públicos para Kioscos (compatibles 100% con smart-price-checker)
app.include_router(signage_kiosk_router, prefix="/api/v1/signage")

# Endpoints administrativos para el Dashboard React
app.include_router(admin_router, prefix="/api/v1/admin")


@app.get("/api/health")
def health_check():
    return {"status": "ok", "service": "digital-signage-cms", "port": settings.CMS_PORT}


# Servir el build de producción del Dashboard React si existe `dashboard/dist`
DASHBOARD_DIST = (PROJECT_ROOT / "dashboard" / "dist").resolve()
if DASHBOARD_DIST.exists():
    assets_dir = DASHBOARD_DIST / "assets"
    if assets_dir.exists():
        app.mount("/assets", StaticFiles(directory=assets_dir), name="dashboard-assets")

    @app.get("/{full_path:path}", include_in_schema=False)
    def serve_spa(full_path: str):
        if full_path.startswith("api/"):
            raise HTTPException(status_code=404, detail="Endpoint API no encontrado")
        if full_path:
            candidate = (DASHBOARD_DIST / full_path).resolve()
            if candidate.is_relative_to(DASHBOARD_DIST) and candidate.is_file():
                return FileResponse(candidate)
        return FileResponse(DASHBOARD_DIST / "index.html")


if __name__ == "__main__":
    uvicorn.run(
        "app:app",
        app_dir=str(BASE_BACKEND_DIR),
        host=settings.CMS_HOST,
        port=settings.CMS_PORT,
        reload=True,
    )
