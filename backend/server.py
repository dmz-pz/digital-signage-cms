"""
Punto de entrada de PRODUCCIÓN para Digital Signage CMS (On-Premise / LAN).
Sirve tanto la API de Kioscos/SSE como el Dashboard React compilado (`dashboard/dist`)
en un único puerto (5030), sin modo recarga de desarrollo.
"""

import socket
import sys
from pathlib import Path

BASE_BACKEND_DIR = Path(__file__).resolve().parent
if str(BASE_BACKEND_DIR) not in sys.path:
    sys.path.insert(0, str(BASE_BACKEND_DIR))

import uvicorn
from config import PROJECT_ROOT, settings


def detect_lan_ip() -> str:
    sock = socket.socket(socket.AF_INET, socket.SOCK_DGRAM)
    try:
        sock.connect(("10.255.255.255", 1))
        return sock.getsockname()[0]
    except Exception:
        return "127.0.0.1"
    finally:
        sock.close()


if __name__ == "__main__":
    dist_index = PROJECT_ROOT / "dashboard" / "dist" / "index.html"
    lan_ip = detect_lan_ip()
    port = settings.CMS_PORT

    print("=" * 72)
    print("  SIGNAGEHUB CMS — SERVIDOR DE PRODUCCIÓN EN RED LOCAL (LAN)")
    print("=" * 72)
    if dist_index.exists():
        print(f"  [OK] Dashboard React compilado detectado ({dist_index.parent})")
        print(f"  -> Panel Admin (este equipo): http://localhost:{port}")
        print(f"  -> Panel Admin (red LAN):     http://{lan_ip}:{port}")
    else:
        print("  [AVISO] No se encontró 'dashboard/dist/index.html'.")
        print("          Ejecuta primero 'pnpm build' dentro de la carpeta 'dashboard'")
        print("          para servir la interfaz web desde este mismo puerto.")

    print("-" * 72)
    print(f"  -> API Kioscos / SSE:         http://{lan_ip}:{port}/api/v1/signage")
    print(f"  -> URL Orange Pi Verificador: http://{lan_ip}:5020/?device=VERIF-PASILLO-01")
    print(f"  -> URL Orange Pi Turnos:      http://{lan_ip}:5020/turnos?device=TV-CARNICERIA-01")
    print("=" * 72)

    # IMPORTANTE: workers=1 mantiene el motor SSE (realtime_hub) unificado en memoria
    uvicorn.run(
        "app:app",
        app_dir=str(BASE_BACKEND_DIR),
        host=settings.CMS_HOST,
        port=port,
        reload=False,
        workers=1,
        log_level="info",
    )
