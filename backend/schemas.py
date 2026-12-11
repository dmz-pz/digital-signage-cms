from datetime import datetime
from typing import Literal, Optional
from pydantic import BaseModel, Field


DeviceType = Literal["price_checker", "turn_display"]
AuthStatusType = Literal["pending", "approved", "blocked"]


# --- Media Schemas ---
class MediaUpdate(BaseModel):
    title: Optional[str] = Field(default=None, min_length=1, max_length=150)
    default_duration_sec: Optional[int] = Field(default=None, ge=3, le=3600)


class MediaOut(BaseModel):
    id: int
    title: str
    filename: str
    original_filename: Optional[str] = None
    media_type: str
    mime_type: str
    checksum_sha256: str
    file_size_bytes: int
    default_duration_sec: int
    preview_url: str
    playlists_count: int = 0
    created_at: datetime


# --- Playlist Schemas ---
class PlaylistItemInput(BaseModel):
    media_id: int
    custom_duration_sec: Optional[int] = Field(default=None, ge=3, le=3600)
    is_enabled: bool = True
    starts_at: Optional[datetime] = None
    ends_at: Optional[datetime] = None


class PlaylistCreate(BaseModel):
    name: str = Field(..., min_length=1, max_length=120)
    description: Optional[str] = Field(default=None, max_length=255)
    inactivity_timeout_sec: int = Field(default=30, ge=0, le=3600)
    show_banner: bool = True
    banner_text: str = Field(
        default="Pase su producto por el lector o toque la pantalla para consultar el precio",
        max_length=200,
    )
    is_active: bool = True
    items: Optional[list[PlaylistItemInput]] = None


class PlaylistUpdate(BaseModel):
    name: Optional[str] = Field(default=None, min_length=1, max_length=120)
    description: Optional[str] = Field(default=None, max_length=255)
    inactivity_timeout_sec: Optional[int] = Field(default=None, ge=0, le=3600)
    show_banner: Optional[bool] = None
    banner_text: Optional[str] = Field(default=None, max_length=200)
    is_active: Optional[bool] = None
    items: Optional[list[PlaylistItemInput]] = None


# --- Device Schemas ---
class DeviceCreate(BaseModel):
    device_code: str = Field(..., min_length=2, max_length=60)
    ip_address: Optional[str] = Field(default=None, max_length=45)
    name: str = Field(..., min_length=1, max_length=120)
    device_type: DeviceType = "price_checker"
    queue_department: Optional[str] = Field(default=None, max_length=50)
    zone: Optional[str] = Field(default=None, max_length=80)
    assigned_playlist_id: Optional[int] = None
    audio_enabled: bool = False
    notes: Optional[str] = Field(default=None, max_length=255)


class DeviceUpdate(BaseModel):
    device_code: Optional[str] = Field(default=None, min_length=2, max_length=60)
    ip_address: Optional[str] = Field(default=None, max_length=45)
    name: Optional[str] = Field(default=None, min_length=1, max_length=120)
    device_type: Optional[DeviceType] = None
    queue_department: Optional[str] = Field(default=None, max_length=50)
    zone: Optional[str] = Field(default=None, max_length=80)
    assigned_playlist_id: Optional[int] = None
    audio_enabled: Optional[bool] = None
    auth_status: Optional[AuthStatusType] = None
    notes: Optional[str] = Field(default=None, max_length=255)


class BulkAssignRequest(BaseModel):
    device_ids: list[int] = Field(..., min_length=1)
    playlist_id: Optional[int] = None
    queue_department: Optional[str] = None
    audio_enabled: Optional[bool] = None


# --- Kiosk Status Payload (enviado por sync-client.js) ---
class KioskStatusPayload(BaseModel):
    ip_address: Optional[str] = None
    device_code: Optional[str] = None
    device_token: Optional[str] = None
    sync_status: str = "synced"
    sync_progress: int = Field(default=100, ge=0, le=100)
    playlist_version: Optional[int] = None
