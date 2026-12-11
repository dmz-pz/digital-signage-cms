import asyncio
import json
import uuid
from dataclasses import dataclass, field
from typing import Any, AsyncGenerator, Optional


@dataclass
class KioskConnection:
    conn_id: str
    device_id: Optional[int]
    ip_address: str
    device_code: str
    queue: asyncio.Queue = field(default_factory=lambda: asyncio.Queue(maxsize=64))


class RealtimeHub:
    """
    Motor central Server-Sent Events (SSE):
    1. Canal para pantallas Kiosco (`/api/v1/signage/stream`): envía `sync_playlist` y `force_reload`.
    2. Canal para el Dashboard Administrativo (`/api/v1/admin/events`): actualiza en vivo el estado
       online/offline, solicitudes pendientes de aprobación y barras de progreso de descarga.
    """

    def __init__(self) -> None:
        self._kiosks: dict[str, KioskConnection] = {}
        self._admins: dict[str, asyncio.Queue] = {}

    def is_device_connected(
        self,
        ip_address: Optional[str],
        device_code: Optional[str],
        device_id: Optional[int] = None,
    ) -> bool:
        for conn in self._kiosks.values():
            if device_id is not None and conn.device_id is not None:
                if conn.device_id == device_id:
                    return True
                continue
            if conn.device_code and device_code:
                if conn.device_code == device_code:
                    return True
                continue
            if ip_address and conn.ip_address and conn.ip_address == ip_address:
                return True
        return False

    def connected_kiosks_count(self) -> int:
        return len(self._kiosks)

    async def subscribe_kiosk(
        self,
        ip_address: str,
        device_code: str = "",
        device_id: Optional[int] = None,
        on_disconnect: Optional[Any] = None,
    ) -> AsyncGenerator[str, None]:
        conn_id = str(uuid.uuid4())
        conn = KioskConnection(
            conn_id=conn_id,
            device_id=device_id,
            ip_address=ip_address or "",
            device_code=device_code or "",
        )
        self._kiosks[conn_id] = conn
        await self.broadcast_admin(
            "kiosk_connected",
            {"device_id": device_id, "ip_address": ip_address, "device_code": device_code},
        )

        try:
            yield self._format_sse("connected", {"conn_id": conn_id, "status": "listening"})
            while True:
                try:
                    msg = await asyncio.wait_for(conn.queue.get(), timeout=15.0)
                    yield msg
                except asyncio.TimeoutError:
                    yield ": keepalive\n\n"
        finally:
            self._kiosks.pop(conn_id, None)
            if on_disconnect:
                try:
                    on_disconnect()
                except Exception:
                    pass
            await self.broadcast_admin(
                "kiosk_disconnected",
                {"device_id": device_id, "ip_address": ip_address, "device_code": device_code},
            )

    async def subscribe_admin(self) -> AsyncGenerator[str, None]:
        admin_id = str(uuid.uuid4())
        queue: asyncio.Queue = asyncio.Queue(maxsize=128)
        self._admins[admin_id] = queue

        try:
            yield self._format_sse("connected", {"kiosks_online": len(self._kiosks)})
            while True:
                try:
                    msg = await asyncio.wait_for(queue.get(), timeout=15.0)
                    yield msg
                except asyncio.TimeoutError:
                    yield ": keepalive\n\n"
        finally:
            self._admins.pop(admin_id, None)

    async def notify_device_ids(
        self,
        device_ids: list[int],
        event: str = "sync_playlist",
        stagger_ms: int = 800,
    ) -> int:
        target_set = set(device_ids)
        matched = [c for c in self._kiosks.values() if c.device_id in target_set]
        for idx, conn in enumerate(matched):
            payload = {"delay_ms": 200 + (idx * stagger_ms)} if event == "sync_playlist" else {}
            self._enqueue_safe(conn.queue, self._format_sse(event, payload))
        return len(matched)

    async def notify_kiosk_targets(
        self,
        targets: list[tuple[Optional[str], Optional[str]]],
        event: str = "sync_playlist",
        stagger_ms: int = 800,
    ) -> int:
        matched_conns: list[KioskConnection] = []
        seen_ids: set[str] = set()

        for ip_addr, dev_code in targets:
            for conn in self._kiosks.values():
                if conn.conn_id in seen_ids:
                    continue
                if conn.device_code and dev_code:
                    is_match = conn.device_code == dev_code
                else:
                    is_match = bool(ip_addr and conn.ip_address and conn.ip_address == ip_addr)
                if is_match:
                    matched_conns.append(conn)
                    seen_ids.add(conn.conn_id)

        for idx, conn in enumerate(matched_conns):
            payload = {"delay_ms": 400 + (idx * stagger_ms)} if event == "sync_playlist" else {}
            self._enqueue_safe(conn.queue, self._format_sse(event, payload))

        return len(matched_conns)

    async def broadcast_admin(self, event: str, data: dict[str, Any]) -> None:
        if not self._admins:
            return
        sse_text = self._format_sse(event, data)
        for queue in list(self._admins.values()):
            self._enqueue_safe(queue, sse_text)

    @staticmethod
    def _enqueue_safe(queue: asyncio.Queue, item: str) -> None:
        if queue.full():
            try:
                queue.get_nowait()
            except asyncio.QueueEmpty:
                pass
        try:
            queue.put_nowait(item)
        except asyncio.QueueFull:
            pass

    @staticmethod
    def _format_sse(event: str, data: dict[str, Any]) -> str:
        return f"event: {event}\ndata: {json.dumps(data, ensure_ascii=False)}\n\n"


realtime_hub = RealtimeHub()
