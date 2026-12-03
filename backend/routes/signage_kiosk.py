from datetime import datetime, timezone
from typing import Optional
from fastapi import APIRouter, Depends, HTTPException, Query, Request
from fastapi.responses import FileResponse, StreamingResponse
from sqlalchemy.orm import Session, joinedload

from config import settings
from database.db import SessionLocal, get_db
from database.models import Device, MediaFile, Playlist, PlaylistItem
from schemas import KioskStatusPayload
from services.realtime_hub import realtime_hub

router = APIRouter(tags=["Kiosk Signage"])


def resolve_base_url(request: Request) -> str:
    if settings.PUBLIC_BASE_URL:
        return settings.PUBLIC_BASE_URL
    return str(request.base_url).rstrip("/")


def find_or_autoregister_device(
    db: Session,
    ip_address: str,
    device_code: Optional[str] = None,
    referer: str = "",
) -> tuple[Device, bool]:
    """
    Busca la pantalla por `device_code` si fue provisto; solo usa `ip_address`
    cuando la pantalla NO tiene `device_code` explícito.
    Así múltiples pantallas en el mismo equipo (localhost) o tras un repetidor NAT
    se registran y administran de forma 100% independiente.
    """
    clean_code = (device_code or "").strip()
    clean_ip = (ip_address or "").strip()

    device: Optional[Device] = None
    if clean_code:
        device = db.query(Device).filter(Device.device_code == clean_code).first()
    elif clean_ip:
        # Solo buscar por IP cuando la pantalla no envió ?device=CODIGO
        auto_code = f"SCREEN-{clean_ip.replace('.', '-').replace(':', '-')}"
        device = (
            db.query(Device)
            .filter((Device.device_code == auto_code) | (Device.ip_address == clean_ip))
            .first()
        )

    now = datetime.now(timezone.utc)
    created = False

    if not device:
        generated_code = clean_code or f"SCREEN-{clean_ip.replace('.', '-').replace(':', '-') or 'LOCAL'}"
        is_turnos = (
            "/turnos" in referer.lower()
            or any(k in generated_code.lower() for k in ("turno", "tv", "cola", "dept"))
        )
        inferred_type = "turn_display" if is_turnos else "price_checker"
        label_prefix = "Pantalla Turnos" if is_turnos else "Verificador"

        device = Device(
            device_code=generated_code,
            ip_address=clean_ip or None,
            name=f"{label_prefix} ({clean_code or clean_ip or 'Local'})",
            device_type=inferred_type,
            is_online=True,
            last_seen=now,
            sync_status="synced",
            sync_progress=100,
        )
        db.add(device)
        created = True

    if clean_ip:
        device.ip_address = clean_ip
    device.is_online = True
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
    ip: Optional[str] = Query(default=None, description="IP reportada por el verificador o TV"),
    device_code: Optional[str] = Query(default=None, description="Código opcional del dispositivo"),
    db: Session = Depends(get_db),
):
    client_ip = request.client.host if request.client else "127.0.0.1"
    effective_ip = ip if (ip and ip != "127.0.0.1") else (ip or client_ip)

    referer = request.headers.get("referer", "")
    device, created = find_or_autoregister_device(db, effective_ip, device_code, referer=referer)
    if created:
        await realtime_hub.broadcast_admin(
            "device_discovered",
            {
                "id": device.id,
                "device_code": device.device_code,
                "ip_address": device.ip_address,
                "name": device.name,
            },
        )

    base_url = resolve_base_url(request)
    # Si no tiene playlist asignada o está inactiva, enviamos items: []
    # para que sync-client.js limpie IndexedDB y actualice el estado del reproductor.
    playlist_payload = {
        "id": 0,
        "name": "Sin Playlist Asignada",
        "version": 0,
        "inactivity_timeout_sec": 0 if device.device_type == "turn_display" else 30,
        "show_banner": False,
        "banner_text": "",
        "items": [],
    }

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
                        "download_url": f"{base_url}/api/v1/signage/media/{media.id}",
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
def download_signage_media(media_id: int, db: Session = Depends(get_db)):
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
async def report_signage_status(payload: KioskStatusPayload, request: Request, db: Session = Depends(get_db)):
    client_ip = request.client.host if request.client else "127.0.0.1"
    effective_ip = (
        payload.ip_address
        if (payload.ip_address and payload.ip_address != "127.0.0.1")
        else (payload.ip_address or client_ip)
    )

    referer = request.headers.get("referer", "")
    device, _ = find_or_autoregister_device(db, effective_ip, payload.device_code, referer=referer)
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
    return {"ok": True}


@router.get("/stream")
async def stream_signage_events(
    request: Request,
    ip: Optional[str] = Query(default=None),
    device_code: Optional[str] = Query(default=None),
    db: Session = Depends(get_db),
):
    client_ip = request.client.host if request.client else "127.0.0.1"
    effective_ip = ip if (ip and ip != "127.0.0.1") else (ip or client_ip)
    referer = request.headers.get("referer", "")
    device, _ = find_or_autoregister_device(db, effective_ip, device_code, referer=referer)
    resolved_code = device.device_code
    resolved_ip = device.ip_address or effective_ip
    device_id = device.id

    def mark_disconnected() -> None:
        with SessionLocal() as session:
            d = session.query(Device).filter(Device.id == device_id).first()
            if d and not realtime_hub.is_device_connected(d.ip_address, d.device_code):
                d.is_online = False
                session.commit()

    return StreamingResponse(
        realtime_hub.subscribe_kiosk(
            ip_address=resolved_ip,
            device_code=resolved_code,
            on_disconnect=mark_disconnected,
        ),
        media_type="text/event-stream",
        headers={
            "Cache-Control": "no-cache",
            "Connection": "keep-alive",
            "X-Accel-Buffering": "no",
        },
    )
