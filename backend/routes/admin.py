import hashlib
import mimetypes
import uuid
from datetime import datetime, timedelta, timezone
from pathlib import Path
from typing import Optional

from fastapi import APIRouter, Depends, File, Form, HTTPException, Query, Request, UploadFile
from fastapi.responses import StreamingResponse
from sqlalchemy import func
from sqlalchemy.orm import Session, joinedload

from config import settings
from database.db import get_db
from database.models import Device, MediaFile, Playlist, PlaylistItem
from schemas import (
    BulkAssignRequest,
    DeviceCreate,
    DeviceUpdate,
    MediaUpdate,
    PlaylistCreate,
    PlaylistUpdate,
)
from services.realtime_hub import realtime_hub

router = APIRouter(tags=["CMS Administration"])

ALLOWED_IMAGE_MIMES = {
    "image/webp",
    "image/png",
    "image/jpeg",
    "image/jpg",
    "image/gif",
    "image/avif",
}
ALLOWED_VIDEO_MIMES = {
    "video/mp4",
    "video/webm",
    "video/ogg",
    "video/quicktime",
}


def resolve_base_url(request: Request) -> str:
    if settings.PUBLIC_BASE_URL:
        return settings.PUBLIC_BASE_URL
    return str(request.base_url).rstrip("/")


def compute_device_online(device: Device) -> bool:
    if device.auth_status == "blocked":
        return False
    if realtime_hub.is_device_connected(device.ip_address, device.device_code, device.id):
        return True
    if device.is_online and device.last_seen:
        cutoff = datetime.now(timezone.utc) - timedelta(seconds=120)
        last_seen = (
            device.last_seen
            if device.last_seen.tzinfo
            else device.last_seen.replace(tzinfo=timezone.utc)
        )
        return last_seen >= cutoff
    return False


def serialize_media(media: MediaFile, base_url: str, playlists_count: int = 0) -> dict:
    return {
        "id": media.id,
        "title": media.title,
        "filename": media.filename,
        "original_filename": media.original_filename,
        "media_type": media.media_type,
        "mime_type": media.mime_type,
        "checksum_sha256": media.checksum_sha256,
        "file_size_bytes": media.file_size_bytes,
        "default_duration_sec": media.default_duration_sec,
        "preview_url": f"{base_url}/api/v1/signage/media/{media.id}?preview=1",
        "playlists_count": playlists_count,
        "created_at": media.created_at,
    }


def serialize_playlist(playlist: Playlist, base_url: str) -> dict:
    sorted_items = sorted(playlist.items, key=lambda x: x.sort_order)
    return {
        "id": playlist.id,
        "name": playlist.name,
        "description": playlist.description,
        "inactivity_timeout_sec": playlist.inactivity_timeout_sec,
        "show_banner": playlist.show_banner,
        "banner_text": playlist.banner_text,
        "version": playlist.version,
        "is_active": playlist.is_active,
        "items_count": len(sorted_items),
        "devices_count": len(playlist.devices),
        "created_at": playlist.created_at,
        "updated_at": playlist.updated_at,
        "items": [
            {
                "id": it.id,
                "sort_order": it.sort_order,
                "media_id": it.media_id,
                "custom_duration_sec": it.custom_duration_sec,
                "effective_duration_sec": (
                    it.custom_duration_sec
                    if it.custom_duration_sec
                    else (None if it.media.media_type == "video" else it.media.default_duration_sec)
                ),
                "is_enabled": it.is_enabled,
                "starts_at": it.starts_at,
                "ends_at": it.ends_at,
                "media": serialize_media(it.media, base_url) if it.media else None,
            }
            for it in sorted_items
            if it.media
        ],
    }


def serialize_device(device: Device) -> dict:
    online = compute_device_online(device)
    sse_connected = realtime_hub.is_device_connected(
        device.ip_address, device.device_code, device.id
    )
    return {
        "id": device.id,
        "device_code": device.device_code,
        "ip_address": device.ip_address,
        "name": device.name,
        "device_type": device.device_type,
        "queue_department": device.queue_department,
        "zone": device.zone,
        "assigned_playlist_id": device.assigned_playlist_id,
        "assigned_playlist": (
            {
                "id": device.assigned_playlist.id,
                "name": device.assigned_playlist.name,
                "version": device.assigned_playlist.version,
                "is_active": device.assigned_playlist.is_active,
            }
            if device.assigned_playlist
            else None
        ),
        "audio_enabled": device.audio_enabled,
        "auth_status": device.auth_status,
        "pairing_code": device.pairing_code,
        "user_agent": device.user_agent,
        "has_token": bool(device.device_token),
        "is_online": online,
        "sse_connected": sse_connected,
        "last_seen": device.last_seen,
        "sync_status": device.sync_status,
        "sync_progress": device.sync_progress,
        "reported_playlist_version": device.reported_playlist_version,
        "notes": device.notes,
        "created_at": device.created_at,
        "updated_at": device.updated_at,
    }


# ==============================================================================
# 1. RESUMEN Y STREAM EN TIEMPO REAL DEL DASHBOARD
# ==============================================================================
@router.get("/overview")
def get_admin_overview(db: Session = Depends(get_db)):
    all_devices = db.query(Device).options(joinedload(Device.assigned_playlist)).all()
    approved_devices = [d for d in all_devices if d.auth_status == "approved"]
    pending_count = sum(1 for d in all_devices if d.auth_status == "pending")
    blocked_count = sum(1 for d in all_devices if d.auth_status == "blocked")

    online_count = sum(1 for d in approved_devices if compute_device_online(d))
    checkers_count = sum(1 for d in approved_devices if d.device_type == "price_checker")
    turns_count = sum(1 for d in approved_devices if d.device_type == "turn_display")
    unassigned_count = sum(1 for d in approved_devices if d.assigned_playlist_id is None)

    media_count = db.query(func.count(MediaFile.id)).scalar() or 0
    total_bytes = db.query(func.coalesce(func.sum(MediaFile.file_size_bytes), 0)).scalar() or 0
    videos_count = (
        db.query(func.count(MediaFile.id)).filter(MediaFile.media_type == "video").scalar() or 0
    )
    images_count = (
        db.query(func.count(MediaFile.id)).filter(MediaFile.media_type == "image").scalar() or 0
    )

    playlists_total = db.query(func.count(Playlist.id)).scalar() or 0
    playlists_active = (
        db.query(func.count(Playlist.id)).filter(Playlist.is_active.is_(True)).scalar() or 0
    )

    return {
        "devices": {
            "total": len(approved_devices),
            "online": online_count,
            "offline": len(approved_devices) - online_count,
            "price_checkers": checkers_count,
            "turn_displays": turns_count,
            "unassigned": unassigned_count,
            "pending": pending_count,
            "blocked": blocked_count,
        },
        "media": {
            "total": media_count,
            "videos": videos_count,
            "images": images_count,
            "total_size_bytes": int(total_bytes),
        },
        "playlists": {
            "total": playlists_total,
            "active": playlists_active,
        },
    }


@router.get("/events")
async def stream_admin_events():
    return StreamingResponse(
        realtime_hub.subscribe_admin(),
        media_type="text/event-stream",
        headers={
            "Cache-Control": "no-cache",
            "Connection": "keep-alive",
            "X-Accel-Buffering": "no",
        },
    )


# ==============================================================================
# 2. BIBLIOTECA DE MEDIOS (ASSETS: IMÁGENES Y VIDEOS)
# ==============================================================================
@router.get("/media")
def list_media(
    request: Request,
    media_type: Optional[str] = Query(default=None),
    q: Optional[str] = Query(default=None),
    db: Session = Depends(get_db),
):
    query = db.query(MediaFile)
    if media_type in ("video", "image"):
        query = query.filter(MediaFile.media_type == media_type)
    if q:
        query = query.filter(MediaFile.title.ilike(f"%{q.strip()}%"))

    files = query.order_by(MediaFile.created_at.desc()).all()

    usage_rows = (
        db.query(PlaylistItem.media_id, func.count(func.distinct(PlaylistItem.playlist_id)))
        .group_by(PlaylistItem.media_id)
        .all()
    )
    usage_map = {media_id: count for media_id, count in usage_rows}
    base_url = resolve_base_url(request)

    return [serialize_media(m, base_url, usage_map.get(m.id, 0)) for m in files]


@router.post("/media/upload")
async def upload_media_files(
    request: Request,
    files: list[UploadFile] = File(...),
    default_duration_sec: int = Form(default=8),
    db: Session = Depends(get_db),
):
    if not files:
        raise HTTPException(status_code=400, detail="No se recibieron archivos")

    base_url = resolve_base_url(request)
    uploaded_results = []

    for upload in files:
        raw_name = upload.filename or "asset"
        guessed_mime, _ = mimetypes.guess_type(raw_name)
        mime_type = (upload.content_type or guessed_mime or "").lower()

        if mime_type in ALLOWED_IMAGE_MIMES or mime_type.startswith("image/"):
            media_type = "image"
        elif mime_type in ALLOWED_VIDEO_MIMES or mime_type.startswith("video/"):
            media_type = "video"
        else:
            raise HTTPException(
                status_code=400,
                detail=f"Formato no soportado para '{raw_name}' ({mime_type}). Sube imágenes (.webp, .png, .jpg) o videos (.mp4, .webm).",
            )

        hasher = hashlib.sha256()
        total_bytes = 0
        ext = Path(raw_name).suffix.lower() or (".mp4" if media_type == "video" else ".webp")
        temp_filename = f"tmp_{uuid.uuid4().hex}{ext}"
        temp_path = settings.MEDIA_STORAGE_PATH / temp_filename

        try:
            with temp_path.open("wb") as out_file:
                while True:
                    chunk = await upload.read(1024 * 1024)  # bloques de 1 MB
                    if not chunk:
                        break
                    total_bytes += len(chunk)
                    if total_bytes > settings.MAX_UPLOAD_SIZE_BYTES:
                        raise HTTPException(
                            status_code=413,
                            detail=f"El archivo '{raw_name}' supera el límite configurado.",
                        )
                    hasher.update(chunk)
                    out_file.write(chunk)
        except Exception:
            temp_path.unlink(missing_ok=True)
            raise
        finally:
            await upload.close()

        checksum = hasher.hexdigest()

        # Deduplicación automática por SHA-256
        existing = db.query(MediaFile).filter(MediaFile.checksum_sha256 == checksum).first()
        if existing:
            temp_path.unlink(missing_ok=True)
            uploaded_results.append(
                {**serialize_media(existing, base_url), "deduplicated": True}
            )
            continue

        final_filename = f"{checksum[:16]}_{uuid.uuid4().hex[:6]}{ext}"
        final_path = settings.MEDIA_STORAGE_PATH / final_filename
        temp_path.rename(final_path)

        clean_title = Path(raw_name).stem.replace("_", " ").replace("-", " ").strip() or "Contenido Publicitario"

        new_media = MediaFile(
            title=clean_title[:150],
            filename=final_filename,
            original_filename=raw_name[:255],
            media_type=media_type,
            mime_type=mime_type,
            checksum_sha256=checksum,
            file_size_bytes=total_bytes,
            default_duration_sec=max(3, min(default_duration_sec, 3600)),
        )
        db.add(new_media)
        db.commit()
        db.refresh(new_media)

        uploaded_results.append(
            {**serialize_media(new_media, base_url), "deduplicated": False}
        )

    await realtime_hub.broadcast_admin("media_updated", {"count": len(uploaded_results)})
    return {"uploaded": uploaded_results}


@router.patch("/media/{media_id}")
async def update_media(
    media_id: int,
    payload: MediaUpdate,
    request: Request,
    db: Session = Depends(get_db),
):
    media = db.query(MediaFile).filter(MediaFile.id == media_id).first()
    if not media:
        raise HTTPException(status_code=404, detail="Archivo multimedia no encontrado")

    if payload.title is not None:
        media.title = payload.title.strip()
    if payload.default_duration_sec is not None:
        media.default_duration_sec = payload.default_duration_sec

    # Si está en playlists, subir versión para refrescar metadatos/duración en pantallas
    affected_playlists = (
        db.query(Playlist)
        .join(PlaylistItem, PlaylistItem.playlist_id == Playlist.id)
        .filter(PlaylistItem.media_id == media_id)
        .all()
    )
    targets: list[tuple[Optional[str], Optional[str]]] = []
    for pl in affected_playlists:
        pl.version += 1
        for dev in pl.devices:
            targets.append((dev.ip_address, dev.device_code))

    db.commit()
    db.refresh(media)

    if targets:
        await realtime_hub.notify_kiosk_targets(targets, event="sync_playlist")

    return serialize_media(media, resolve_base_url(request))


@router.delete("/media/{media_id}")
async def delete_media(media_id: int, db: Session = Depends(get_db)):
    media = db.query(MediaFile).filter(MediaFile.id == media_id).first()
    if not media:
        raise HTTPException(status_code=404, detail="Archivo multimedia no encontrado")

    affected_playlists = (
        db.query(Playlist)
        .join(PlaylistItem, PlaylistItem.playlist_id == Playlist.id)
        .filter(PlaylistItem.media_id == media_id)
        .all()
    )
    targets: list[tuple[Optional[str], Optional[str]]] = []
    for pl in affected_playlists:
        pl.version += 1
        for dev in pl.devices:
            targets.append((dev.ip_address, dev.device_code))

    file_path = settings.MEDIA_STORAGE_PATH / media.filename
    db.delete(media)
    db.commit()
    file_path.unlink(missing_ok=True)

    if targets:
        await realtime_hub.notify_kiosk_targets(targets, event="sync_playlist")
    await realtime_hub.broadcast_admin("media_updated", {"deleted_id": media_id})
    return {"ok": True}


# ==============================================================================
# 3. PLAYLISTS Y ORDEN DE REPRODUCCIÓN
# ==============================================================================
@router.get("/playlists")
def list_playlists(request: Request, db: Session = Depends(get_db)):
    playlists = (
        db.query(Playlist)
        .options(
            joinedload(Playlist.items).joinedload(PlaylistItem.media),
            joinedload(Playlist.devices),
        )
        .order_by(Playlist.updated_at.desc())
        .all()
    )
    base_url = resolve_base_url(request)
    return [serialize_playlist(pl, base_url) for pl in playlists]


@router.get("/playlists/{playlist_id}")
def get_playlist(playlist_id: int, request: Request, db: Session = Depends(get_db)):
    playlist = (
        db.query(Playlist)
        .options(
            joinedload(Playlist.items).joinedload(PlaylistItem.media),
            joinedload(Playlist.devices),
        )
        .filter(Playlist.id == playlist_id)
        .first()
    )
    if not playlist:
        raise HTTPException(status_code=404, detail="Playlist no encontrada")
    return serialize_playlist(playlist, resolve_base_url(request))


@router.post("/playlists")
async def create_playlist(
    payload: PlaylistCreate,
    request: Request,
    db: Session = Depends(get_db),
):
    playlist = Playlist(
        name=payload.name.strip(),
        description=payload.description.strip() if payload.description else None,
        inactivity_timeout_sec=payload.inactivity_timeout_sec,
        show_banner=payload.show_banner,
        banner_text=payload.banner_text,
        is_active=payload.is_active,
        version=1,
    )
    db.add(playlist)
    db.flush()

    if payload.items:
        for order_idx, item_in in enumerate(payload.items, start=1):
            media_exists = db.query(MediaFile.id).filter(MediaFile.id == item_in.media_id).first()
            if not media_exists:
                continue
            db.add(
                PlaylistItem(
                    playlist_id=playlist.id,
                    media_id=item_in.media_id,
                    sort_order=order_idx,
                    custom_duration_sec=item_in.custom_duration_sec,
                    is_enabled=item_in.is_enabled,
                    starts_at=item_in.starts_at,
                    ends_at=item_in.ends_at,
                )
            )

    db.commit()
    db.refresh(playlist)
    await realtime_hub.broadcast_admin("playlist_updated", {"id": playlist.id})
    return get_playlist(playlist.id, request, db)


@router.put("/playlists/{playlist_id}")
async def update_playlist(
    playlist_id: int,
    payload: PlaylistUpdate,
    request: Request,
    db: Session = Depends(get_db),
):
    playlist = (
        db.query(Playlist)
        .options(joinedload(Playlist.devices), joinedload(Playlist.items))
        .filter(Playlist.id == playlist_id)
        .first()
    )
    if not playlist:
        raise HTTPException(status_code=404, detail="Playlist no encontrada")

    if payload.name is not None:
        playlist.name = payload.name.strip()
    if "description" in payload.model_fields_set:
        playlist.description = payload.description.strip() if payload.description else None
    if payload.inactivity_timeout_sec is not None:
        playlist.inactivity_timeout_sec = payload.inactivity_timeout_sec
    if payload.show_banner is not None:
        playlist.show_banner = payload.show_banner
    if payload.banner_text is not None:
        playlist.banner_text = payload.banner_text
    if payload.is_active is not None:
        playlist.is_active = payload.is_active

    if payload.items is not None:
        db.query(PlaylistItem).filter(PlaylistItem.playlist_id == playlist.id).delete()
        for order_idx, item_in in enumerate(payload.items, start=1):
            media_exists = db.query(MediaFile.id).filter(MediaFile.id == item_in.media_id).first()
            if not media_exists:
                continue
            db.add(
                PlaylistItem(
                    playlist_id=playlist.id,
                    media_id=item_in.media_id,
                    sort_order=order_idx,
                    custom_duration_sec=item_in.custom_duration_sec,
                    is_enabled=item_in.is_enabled,
                    starts_at=item_in.starts_at,
                    ends_at=item_in.ends_at,
                )
            )

    playlist.version += 1
    playlist.updated_at = datetime.now(timezone.utc)

    device_ids: list[int] = []
    for dev in playlist.devices:
        if dev.auth_status == "approved":
            dev.sync_status = "pending"
            device_ids.append(dev.id)

    db.commit()

    notified = 0
    if device_ids:
        notified = await realtime_hub.notify_device_ids(device_ids, event="sync_playlist")

    await realtime_hub.broadcast_admin(
        "playlist_updated", {"id": playlist.id, "version": playlist.version, "notified": notified}
    )
    return get_playlist(playlist.id, request, db)


@router.post("/playlists/{playlist_id}/duplicate")
async def duplicate_playlist(playlist_id: int, request: Request, db: Session = Depends(get_db)):
    source = (
        db.query(Playlist)
        .options(joinedload(Playlist.items))
        .filter(Playlist.id == playlist_id)
        .first()
    )
    if not source:
        raise HTTPException(status_code=404, detail="Playlist no encontrada")

    cloned = Playlist(
        name=f"{source.name} (Copia)"[:120],
        description=source.description,
        inactivity_timeout_sec=source.inactivity_timeout_sec,
        show_banner=source.show_banner,
        banner_text=source.banner_text,
        is_active=source.is_active,
        version=1,
    )
    db.add(cloned)
    db.flush()

    for it in sorted(source.items, key=lambda x: x.sort_order):
        db.add(
            PlaylistItem(
                playlist_id=cloned.id,
                media_id=it.media_id,
                sort_order=it.sort_order,
                custom_duration_sec=it.custom_duration_sec,
                is_enabled=it.is_enabled,
                starts_at=it.starts_at,
                ends_at=it.ends_at,
            )
        )

    db.commit()
    return get_playlist(cloned.id, request, db)


@router.delete("/playlists/{playlist_id}")
async def delete_playlist(playlist_id: int, db: Session = Depends(get_db)):
    playlist = (
        db.query(Playlist)
        .options(joinedload(Playlist.devices))
        .filter(Playlist.id == playlist_id)
        .first()
    )
    if not playlist:
        raise HTTPException(status_code=404, detail="Playlist no encontrada")

    targets = [(dev.ip_address, dev.device_code) for dev in playlist.devices]
    db.delete(playlist)
    db.commit()

    if targets:
        await realtime_hub.notify_kiosk_targets(targets, event="sync_playlist")
    await realtime_hub.broadcast_admin("playlist_updated", {"deleted_id": playlist_id})
    return {"ok": True}


# ==============================================================================
# 4. GESTIÓN DE DISPOSITIVOS (VERIFICADORES Y PANTALLAS /TURNOS)
# ==============================================================================
@router.get("/devices")
def list_devices(
    device_type: Optional[str] = Query(default=None),
    zone: Optional[str] = Query(default=None),
    db: Session = Depends(get_db),
):
    query = db.query(Device).options(joinedload(Device.assigned_playlist))
    if device_type in ("price_checker", "turn_display"):
        query = query.filter(Device.device_type == device_type)
    if zone:
        query = query.filter(Device.zone == zone)

    devices = query.order_by(Device.name.asc()).all()
    return [serialize_device(d) for d in devices]


@router.post("/devices")
async def create_device(payload: DeviceCreate, db: Session = Depends(get_db)):
    existing = db.query(Device).filter(Device.device_code == payload.device_code.strip()).first()
    if existing:
        raise HTTPException(status_code=409, detail="Ya existe una pantalla con ese código")

    device = Device(
        device_code=payload.device_code.strip(),
        ip_address=payload.ip_address.strip() if payload.ip_address else None,
        name=payload.name.strip(),
        device_type=payload.device_type,
        queue_department=payload.queue_department or None,
        zone=payload.zone.strip() if payload.zone else None,
        assigned_playlist_id=payload.assigned_playlist_id,
        audio_enabled=payload.audio_enabled,
        auth_status="approved",
        notes=payload.notes.strip() if payload.notes else None,
    )
    db.add(device)
    db.commit()
    db.refresh(device)

    await realtime_hub.notify_kiosk_targets(
        [(device.ip_address, device.device_code)], event="sync_playlist"
    )
    await realtime_hub.broadcast_admin("device_updated", {"id": device.id})
    return serialize_device(device)


@router.patch("/devices/{device_id}")
async def update_device(device_id: int, payload: DeviceUpdate, db: Session = Depends(get_db)):
    device = (
        db.query(Device)
        .options(joinedload(Device.assigned_playlist))
        .filter(Device.id == device_id)
        .first()
    )
    if not device:
        raise HTTPException(status_code=404, detail="Dispositivo no encontrado")

    fields = payload.model_fields_set
    if "device_code" in fields and payload.device_code:
        device.device_code = payload.device_code.strip()
    if "ip_address" in fields:
        device.ip_address = payload.ip_address.strip() if payload.ip_address else None
    if "name" in fields and payload.name:
        device.name = payload.name.strip()
    if "device_type" in fields and payload.device_type:
        device.device_type = payload.device_type
    if "queue_department" in fields:
        device.queue_department = payload.queue_department or None
    if "zone" in fields:
        device.zone = payload.zone.strip() if payload.zone else None
    if "assigned_playlist_id" in fields:
        device.assigned_playlist_id = payload.assigned_playlist_id
        device.sync_status = "pending"
    if "audio_enabled" in fields and payload.audio_enabled is not None:
        device.audio_enabled = payload.audio_enabled
    if "auth_status" in fields and payload.auth_status:
        device.auth_status = payload.auth_status
        if payload.auth_status == "blocked":
            device.is_online = False
    if "notes" in fields:
        device.notes = payload.notes.strip() if payload.notes else None

    device.updated_at = datetime.now(timezone.utc)
    db.commit()
    db.refresh(device)

    await realtime_hub.notify_device_ids([device.id], event="sync_playlist", stagger_ms=0)
    await realtime_hub.broadcast_admin("device_updated", {"id": device.id})
    return serialize_device(device)


@router.post("/devices/{device_id}/approve")
async def approve_device(
    device_id: int,
    payload: Optional[DeviceUpdate] = None,
    db: Session = Depends(get_db),
):
    device = (
        db.query(Device)
        .options(joinedload(Device.assigned_playlist))
        .filter(Device.id == device_id)
        .first()
    )
    if not device:
        raise HTTPException(status_code=404, detail="Dispositivo no encontrado")

    if payload:
        fields = payload.model_fields_set
        if "name" in fields and payload.name:
            device.name = payload.name.strip()
        if "device_code" in fields and payload.device_code:
            device.device_code = payload.device_code.strip()
        if "device_type" in fields and payload.device_type:
            device.device_type = payload.device_type
        if "queue_department" in fields:
            device.queue_department = payload.queue_department or None
        if "zone" in fields:
            device.zone = payload.zone.strip() if payload.zone else None
        if "assigned_playlist_id" in fields:
            device.assigned_playlist_id = payload.assigned_playlist_id

    device.auth_status = "approved"
    device.sync_status = "pending"
    device.updated_at = datetime.now(timezone.utc)
    db.commit()
    db.refresh(device)

    notified = await realtime_hub.notify_device_ids([device.id], event="sync_playlist", stagger_ms=0)
    await realtime_hub.broadcast_admin("device_updated", {"id": device.id, "auth_status": "approved"})
    return {**serialize_device(device), "notified_live": notified > 0}


@router.post("/devices/{device_id}/block")
async def block_device(device_id: int, db: Session = Depends(get_db)):
    device = (
        db.query(Device)
        .options(joinedload(Device.assigned_playlist))
        .filter(Device.id == device_id)
        .first()
    )
    if not device:
        raise HTTPException(status_code=404, detail="Dispositivo no encontrado")

    device.auth_status = "blocked"
    device.is_online = False
    device.updated_at = datetime.now(timezone.utc)
    db.commit()
    db.refresh(device)

    notified = await realtime_hub.notify_device_ids([device.id], event="sync_playlist", stagger_ms=0)
    await realtime_hub.broadcast_admin("device_updated", {"id": device.id, "auth_status": "blocked"})
    return {**serialize_device(device), "notified_live": notified > 0}


@router.post("/devices/{device_id}/reset-token")
async def reset_device_token(device_id: int, db: Session = Depends(get_db)):
    device = (
        db.query(Device)
        .options(joinedload(Device.assigned_playlist))
        .filter(Device.id == device_id)
        .first()
    )
    if not device:
        raise HTTPException(status_code=404, detail="Dispositivo no encontrado")

    device.device_token = None
    device.updated_at = datetime.now(timezone.utc)
    db.commit()
    db.refresh(device)

    await realtime_hub.broadcast_admin("device_updated", {"id": device.id})
    return serialize_device(device)


@router.post("/devices/bulk-assign")
async def bulk_assign_devices(payload: BulkAssignRequest, db: Session = Depends(get_db)):
    devices = db.query(Device).filter(Device.id.in_(payload.device_ids)).all()
    if not devices:
        raise HTTPException(status_code=404, detail="No se encontraron dispositivos seleccionados")

    fields = payload.model_fields_set
    targets: list[tuple[Optional[str], Optional[str]]] = []

    for dev in devices:
        if "playlist_id" in fields:
            dev.assigned_playlist_id = payload.playlist_id
            dev.sync_status = "pending"
        if "queue_department" in fields and dev.device_type == "turn_display":
            dev.queue_department = payload.queue_department or None
        if "audio_enabled" in fields and payload.audio_enabled is not None:
            dev.audio_enabled = payload.audio_enabled
        dev.updated_at = datetime.now(timezone.utc)
        targets.append((dev.ip_address, dev.device_code))

    db.commit()
    notified = await realtime_hub.notify_device_ids([d.id for d in devices], event="sync_playlist")
    await realtime_hub.broadcast_admin("device_updated", {"bulk_count": len(devices)})
    return {"updated": len(devices), "notified_live": notified}


@router.post("/devices/{device_id}/sync")
async def trigger_device_sync(device_id: int, db: Session = Depends(get_db)):
    device = db.query(Device).filter(Device.id == device_id).first()
    if not device:
        raise HTTPException(status_code=404, detail="Dispositivo no encontrado")

    notified = await realtime_hub.notify_device_ids([device.id], event="sync_playlist", stagger_ms=0)
    return {"ok": True, "notified_live": notified > 0}


@router.post("/devices/{device_id}/reload")
async def trigger_device_reload(device_id: int, db: Session = Depends(get_db)):
    device = db.query(Device).filter(Device.id == device_id).first()
    if not device:
        raise HTTPException(status_code=404, detail="Dispositivo no encontrado")

    notified = await realtime_hub.notify_device_ids([device.id], event="force_reload", stagger_ms=0)
    return {"ok": True, "notified_live": notified > 0}


@router.delete("/devices/{device_id}")
async def delete_device(device_id: int, db: Session = Depends(get_db)):
    device = db.query(Device).filter(Device.id == device_id).first()
    if not device:
        raise HTTPException(status_code=404, detail="Dispositivo no encontrado")

    db.delete(device)
    db.commit()
    await realtime_hub.broadcast_admin("device_updated", {"deleted_id": device_id})
    return {"ok": True}
