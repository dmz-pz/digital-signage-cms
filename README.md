# SignageHub CMS (`digital-signage-cms`)

Panel de Control Centralizado (estilo **Screenly**) para administrar el contenido publicitario (imágenes y videos) y su asignación en tiempo real hacia:
1. **Verificadores de Precio (`/`)** del proyecto `smart-price-checker` (publicidad en estado de reposo + cintillo inferior).
2. **Pantallas de Turnos por Departamento (`/turnos`)** (publicidad continua 70% + control remoto del departamento de colas mostrado).

---

## Arquitectura

* **Base de Datos (`docker-compose.yml`):** PostgreSQL 16 (`puerto 5432`) + Adminer opcional (`puerto 8085`).
* **Backend (`backend/` — Puerto `5030`):** FastAPI + SQLAlchemy 2.0 + `psycopg` v3 + Server-Sent Events (`SSE`) en tiempo real y deduplicación de archivos multimedia por hash `SHA-256`.
* **Dashboard Administrativo (`dashboard/` — Puerto `5173` en dev o servido desde `:5030` en producción):** React + Vite + Tailwind CSS.

---

## Puesta en Marcha Rápida

### 1. Levantar PostgreSQL con Docker
En la raíz de `digital-signage-cms`:
```powershell
docker compose up -d
```
*(Esto levanta PostgreSQL usando las credenciales de `.env` y crea las tablas iniciales).*

### 2. Iniciar el Backend FastAPI (Puerto `5030`)
```powershell
cd backend
python -m venv .venv
.\.venv\Scripts\Activate.ps1
pip install -r requirements.txt
python app.py
```
* Documentación interactiva Swagger: http://localhost:5030/docs

### 3. Iniciar el Dashboard Web (React + Tailwind)
En otra terminal:
```powershell
cd dashboard
npm install
npm run dev
```
* Abre el Dashboard en: http://localhost:5173

*(Para producción puedes ejecutar `npm run build` dentro de `dashboard/` y FastAPI servirá automáticamente el Dashboard compilado directamente en `http://localhost:5030`).*

---

## Cómo Conectar `smart-price-checker` en Local

* **Vista `/turnos`:** Ya apunta automáticamente a `http://<hostname>:5030/api/v1/signage`. Solo abre `http://localhost:5020/turnos?device=TV-CARNICERIA-01` y verás aparecer la pantalla automáticamente en el Dashboard.
* **Vista Principal Verificador (`/`):** Por defecto apunta a la IP de red `192.168.15.102:5030`. Si estás probando en `localhost`, abre DevTools (`F12`) en el verificador y ejecuta una sola vez:
  ```js
  localStorage.setItem('SIGNAGE_API_URL', 'http://localhost:5030/api/v1/signage');
  location.reload();
  ```
  También puedes identificar cada verificador por URL: `http://localhost:5020/?device=VERIF-PASILLO-01`.
