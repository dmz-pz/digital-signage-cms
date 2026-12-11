import secrets
from datetime import datetime, timezone
from typing import Optional
from urllib.parse import quote

from fastapi import APIRouter, Depends, HTTPException, Query, Request
from fastapi.responses import FileResponse, StreamingResponse
from sqlalchemy.orm import Session, joinedload

from config import settings
from database.db import SessionLocal, get_db
from database.models import Device, MediaFile, Playlist, PlaylistItem
from schemas import KioskStatusPayload
from services.realtime_hub import realtime_hub

router = APIRouter(tags=["Kiosk Signage"])

PAIRING_ALPHABET = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789"


def generate_pairing_code() -> str:
    part1 = "".join(secrets.choice(PAIRING_ALPHABET) for _ in range(3))
    part2 = "".join(secrets.choice(PAIRING_ALPHABET) for _ in range(3))
    return f"{part1}-{part2}"


def summarize_user_agent(ua: str) -> str:
    if not ua:
        return "Navegador desconocido"
    low = ua.lower()
    if "aarch64" in low or "armv" in low or "arm64" in low:
        os_name = "Linux ARM (Orange/Raspberry Pi)"
    elif "android" in low:
        os_name = "Android Móvil"
    elif "iphone" in low or "ipad" in low:
        os_name = "iOS"
    elif "windows" in low:
        os_name = "Windows PC"
    elif "macintosh" in low or "mac os" in low:
        os_name = "macOS"
    elif "linux" in low:
        os_name = "Linux"
    else:
        os_name = "Otro SO"

    if "edg/" in low:
        browser = "Edge"
    elif "chromium" in low:
        browser = "Chromium"
    elif "chrome/" in low:
        browser = "Chrome"
    elif "firefox/" in low:
        browser = "Firefox"
    elif "safari/" in low:
        browser = "Safari"
    else:
        browser = "Navegador"

    return f"{os_name} • {browser}"


def resolve_base_url(request: Request) -> str:
    if settings.PUBLIC_BASE_URL:
        return settings.PUBLIC_BASE_URL
    return str(request.base_url).rstrip("/")


def find_or_autoregister_device(
    db: Session,
    ip_address: str,
    device_code: Optional[str] = None,
    device_token: Optional[str] = None,
    user_agent: str = "",
    referer: str = "",
) -> tuple[Device, bool]:
    """
    Autenticación y Anti-Suplantación de Pantallas:
    1. Si el navegador envía su `device_token` único, recupera exactamente su registro.
    2. Si un dispositivo fue pre-registrado por el Administrador en el Dashboard (`device_token IS NULL`),
       el primer navegador físico que se conecte con ese `device_code` vincula y bloquea su token.
    3. Si un tercero en la red intenta usar un `device_code` YA vinculado a otro token, NO suplanta
       al equipo real: cae en la Cola de Aprobación (`auth_status = 'pending'`) como solicitud separada.
    4. Cualquier navegador nuevo entra siempre como `auth_status = 'pending'` hasta que el Admin lo apruebe.
    """
    clean_code = (device_code or "").strip()
    clean_ip = (ip_address or "").strip()
    clean_token = (device_token or "").strip()[:80]
    ua_summary = summarize_user_agent(user_agent)

    now = datetime.now(timezone.utc)
    device: Optional[Device] = None
    created = False

    # 1. Búsqueda prioritaria por token criptográfico del navegador
    if clean_token:
        device = db.query(Device).filter(Device.device_token == clean_token).first()

    # 2. Si el token es nuevo, revisar si existe una pantalla pre-registrada sin token vinculado
    impersonated_code: Optional[str] = None
    if not device and clean_code:
        candidate = db.query(Device).filter(Device.device_code == clean_code).first()
        if candidate:
            if not candidate.device_token:
                # Reclamo legítimo del primer arranque (pre-registrado o migrado)
                device = candidate
                if clean_token:
                    device.device_token = clean_token
            else:
                # ¡Intento de usar un código que ya pertenece a otro dispositivo!
                impersonated_code = clean_code

    # 3. Respaldo legado solo cuando el cliente no envió ni token ni código
    if not device and not clean_token and not clean_code and clean_ip:
        auto_code = f"SCREEN-{clean_ip.replace('.', '-').replace(':', '-')}"
        device = db.query(Device).filter(Device.device_code == auto_code).first()

    # 4. Crear nueva solicitud en Cola de Aprobación (pending)
    if not device:
        suffix = secrets.token_hex(2).upper()
        if impersonated_code:
            generated_code = f"{impersonated_code}-REQ-{suffix}"[:60]
            note_msg = f"Solicitó el código '{impersonated_code}' (ya vinculado a otro equipo)"
        elif clean_code:
            generated_code = clean_code[:60]
            note_msg = None
        else:
            generated_code = f"SCREEN-{suffix}-{clean_ip.replace('.', '-')[-6:]}"[:60]
            note_msg = None

        # Garantizar unicidad absoluta de device_code
        while db.query(Device.id).filter(Device.device_code == generated_code).first():
            generated_code = f"{generated_code[:53]}-{secrets.token_hex(2).upper()}"

        is_turnos = (
            "/turnos" in referer.lower()
            or any(k in generated_code.lower() for k in ("turno", "tv", "cola", "dept"))
        )
        inferred_type = "turn_display" if is_turnos else "price_checker"
        label_prefix = "Solicitud Turnos" if is_turnos else "Solicitud Verificador"

        device = Device(
            device_code=generated_code,
            ip_address=clean_ip or None,
            name=f"{label_prefix} ({clean_code or clean_ip or suffix})",
            device_type=inferred_type,
            auth_status="pending",
            device_token=clean_token or None,
            pairing_code=generate_pairing_code(),
            user_agent=ua_summary[:255],
            notes=note_msg,
            is_online=True,
            last_seen=now,
            sync_status="pending",
            sync_progress=0,
        )
        db.add(device)
        created = True

    if clean_ip:
        device.ip_address = clean_ip
    if user_agent:
        device.user_agent = ua_summary[:255]
    if not device.pairing_code:
        device.pairing_code = generate_pairing_code()

    device.is_online = device.auth_status != "blocked"
    device.last_seen = now
    db.commit()
    db.refresh(device)
    return device, created


def is_item_currently_scheduled(item: PlaylistItem, now: datetime) -> bool:
    if not item.is_enabled:
        return False
    if item.starts_at and now < item.starts_at:
        return False
    if item.ends_at and now > item.ends_at:
        return False
    return True


@router.get("/manifest")
async def get_signage_manifest(
    request: Request,
    ip: Optional[str] = Query(default=None),
    device_code: Optional[str] = Query(default=None),
    device_token: Optional[str] = Query(default=None),
    db: Session = Depends(get_db),
):
    client_ip = request.client.host if request.client else "127.0.0.1"
    effective_ip = ip if (ip and ip != "127.0.0.1") else (ip or client_ip)
    referer = request.headers.get("referer", "")
    user_agent = request.headers.get("user-agent", "")

    device, created = find_or_autoregister_device(
        db,
        ip_address=effective_ip,
        device_code=device_code,
        device_token=device_token,
        user_agent=user_agent,
        referer=referer,
    )
    if created:
        await realtime_hub.broadcast_admin(
            "device_discovered",
            {
                "id": device.id,
                "device_code": device.device_code,
                "ip_address": device.ip_address,
                "name": device.name,
                "auth_status": device.auth_status,
                "pairing_code": device.pairing_code,
            },
        )

    empty_playlist = {
        "id": 0,
        "name": "Sin Playlist Asignada",
        "version": 0,
        "inactivity_timeout_sec": 0 if device.device_type == "turn_display" else 30,
        "show_banner": False,
        "banner_text": "",
        "items": [],
    }

    # Si el dispositivo NO está aprobado ('pending' o 'blocked'), no entregar ningún contenido
    if device.auth_status != "approved":
        return {
            "authorized": False,
            "auth_status": device.auth_status,
            "pairing_code": device.pairing_code,
            "device": {
                "id": device.id,
                "device_code": device.device_code,
                "name": device.name,
                "ip_address": device.ip_address or effective_ip,
                "device_type": device.device_type,
                "queue_department": None,
                "zone": device.zone,
                "audio_enabled": False,
            },
            "playlist": empty_playlist,
        }

    base_url = resolve_base_url(request)
    playlist_payload = empty_playlist
    token_qs = f"?token={quote(device.device_token)}" if device.device_token else ""

    if device.assigned_playlist_id:
        playlist: Optional[Playlist] = (
            db.query(Playlist)
            .options(joinedload(Playlist.items).joinedload(PlaylistItem.media))
            .filter(Playlist.id == device.assigned_playlist_id)
            .first()
        )
        if playlist and playlist.is_active:
            now = datetime.now(timezone.utc)
            active_items = [
                it for it in playlist.items if it.media and is_item_currently_scheduled(it, now)
            ]
            active_items.sort(key=lambda x: x.sort_order)

            items_json = []
            for idx, it in enumerate(active_items, start=1):
                media = it.media
                duration_sec = (
                    None
                    if media.media_type == "video" and not it.custom_duration_sec
                    else (it.custom_duration_sec or media.default_duration_sec)
                )
                items_json.append(
                    {
                        "sort_order": idx,
                        "media_id": media.id,
                        "title": media.title,
                        "media_type": media.media_type,
                        "mime_type": media.mime_type,
                        "checksum_sha256": media.checksum_sha256,
                        "file_size_bytes": media.file_size_bytes,
                        "duration_sec": duration_sec,
                        "download_url": f"{base_url}/api/v1/signage/media/{media.id}{token_qs}",
                    }
                )

            playlist_payload = {
                "id": playlist.id,
                "name": playlist.name,
                "version": playlist.version,
                "inactivity_timeout_sec": (
                    0 if device.device_type == "turn_display" else playlist.inactivity_timeout_sec
                ),
                "show_banner": playlist.show_banner,
                "banner_text": playlist.banner_text,
                "items": items_json,
            }

    return {
        "authorized": True,
        "auth_status": "approved",
        "pairing_code": device.pairing_code,
        "device": {
            "id": device.id,
            "device_code": device.device_code,
            "name": device.name,
            "ip_address": device.ip_address or effective_ip,
            "device_type": device.device_type,
            "queue_department": device.queue_department,
            "zone": device.zone,
            "audio_enabled": device.audio_enabled,
        },
        "playlist": playlist_payload,
    }


@router.get("/media/{media_id}")
def download_signage_media(
    media_id: int,
    token: Optional[str] = Query(default=None),
    preview: Optional[int] = Query(default=None),
    db: Session = Depends(get_db),
):
    # Permitir descarga solo a dispositivos aprobados (o vista previa del Dashboard)
    if preview != 1:
        if not token:
            raise HTTPException(status_code=403, detail="Token de dispositivo requerido")
        authorized_dev = (
            db.query(Device.id)
            .filter(Device.device_token == token, Device.auth_status == "approved")
            .first()
        )
        if not authorized_dev:
            raise HTTPException(status_code=403, detail="Dispositivo no autorizado para descargar medios")

    media = db.query(MediaFile).filter(MediaFile.id == media_id).first()
    if not media:
        raise HTTPException(status_code=404, detail="Archivo multimedia no encontrado")

    file_path = settings.MEDIA_STORAGE_PATH / media.filename
    if not file_path.exists():
        raise HTTPException(status_code=404, detail="El archivo físico no existe en almacenamiento")

    return FileResponse(
        path=file_path,
        media_type=media.mime_type,
        filename=media.original_filename or media.filename,
        headers={
            "Cache-Control": "public, max-age=31536000, immutable",
            "ETag": f'"{media.checksum_sha256}"',
        },
    )


@router.post("/status")
async def report_signage_status(
    payload: KioskStatusPayload,
    request: Request,
    db: Session = Depends(get_db),
):
    client_ip = request.client.host if request.client else "127.0.0.1"
    effective_ip = (
        payload.ip_address
        if (payload.ip_address and payload.ip_address != "127.0.0.1")
        else (payload.ip_address or client_ip)
    )
    referer = request.headers.get("referer", "")
    user_agent = request.headers.get("user-agent", "")

    device, _ = find_or_autoregister_device(
        db,
        ip_address=effective_ip,
        device_code=payload.device_code,
        device_token=payload.device_token,
        user_agent=user_agent,
        referer=referer,
    )

    if device.auth_status != "approved":
        return {"ok": False, "authorized": False, "auth_status": device.auth_status}

    device.sync_status = payload.sync_status
    device.sync_progress = payload.sync_progress
    if payload.playlist_version is not None:
        device.reported_playlist_version = payload.playlist_version
    device.last_seen = datetime.now(timezone.utc)
    device.is_online = True
    db.commit()

    await realtime_hub.broadcast_admin(
        "device_status",
        {
            "id": device.id,
            "device_code": device.device_code,
            "ip_address": device.ip_address,
            "sync_status": device.sync_status,
            "sync_progress": device.sync_progress,
            "reported_playlist_version": device.reported_playlist_version,
            "is_online": True,
        },
    )
    return {"ok": True, "authorized": True}


@router.get("/stream")
async def stream_signage_events(
    request: Request,
    ip: Optional[str] = Query(default=None),
    device_code: Optional[str] = Query(default=None),
    device_token: Optional[str] = Query(default=None),
    db: Session = Depends(get_db),
):
    client_ip = request.client.host if request.client else "127.0.0.1"
    effective_ip = ip if (ip and ip != "127.0.0.1") else (ip or client_ip)
    referer = request.headers.get("referer", "")
    user_agent = request.headers.get("user-agent", "")

    device, _ = find_or_autoregister_device(
        db,
        ip_address=effective_ip,
        device_code=device_code,
        device_token=device_token,
        user_agent=user_agent,
        referer=referer,
    )
    resolved_code = device.device_code
    resolved_ip = device.ip_address or effective_ip
    device_id = device.id

    def mark_disconnected() -> None:
        with SessionLocal() as session:
            d = session.query(Device).filter(Device.id == device_id).first()
            if d and not realtime_hub.is_device_connected(d.ip_address, d.device_code, d.id):
                d.is_online = False
                session.commit()

    # Mantenemos el stream SSE incluso mientras está 'pending' para que, en el mismo instante
    # en que el Admin pulse "Aprobar", la pantalla despierte y cargue su Playlist sin tocarla.
    return StreamingResponse(
        realtime_hub.subscribe_kiosk(
            ip_address=resolved_ip,
            device_code=resolved_code,
            device_id=device_id,
            on_disconnect=mark_disconnected,
        ),
        media_type="text/event-stream",
        headers={
            "Cache-Control": "no-cache",
            "Connection": "keep-alive",
            "X-Accel-Buffering": "no",
        },
    )
