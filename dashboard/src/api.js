const ADMIN_BASE = (import.meta.env.VITE_CMS_API_URL || '').replace(/\/+$/, '') + '/api/v1/admin';

async function request(path, options = {}) {
  const res = await fetch(`${ADMIN_BASE}${path}`, {
    headers: {
      ...(options.body && !(options.body instanceof FormData)
        ? { 'Content-Type': 'application/json' }
        : {}),
      ...(options.headers || {}),
    },
    ...options,
  });

  if (!res.ok) {
    let errMsg = `Error HTTP ${res.status}`;
    try {
      const data = await res.json();
      if (data?.detail) {
        errMsg = typeof data.detail === 'string' ? data.detail : JSON.stringify(data.detail);
      }
    } catch (_) {}
    throw new Error(errMsg);
  }

  return res.json();
}

export const cmsApi = {
  getOverview: () => request('/overview'),

  // Dispositivos (Verificadores y Pantallas /turnos)
  listDevices: () => request('/devices'),
  createDevice: (payload) =>
    request('/devices', { method: 'POST', body: JSON.stringify(payload) }),
  updateDevice: (id, payload) =>
    request(`/devices/${id}`, { method: 'PATCH', body: JSON.stringify(payload) }),
  bulkAssignDevices: (payload) =>
    request('/devices/bulk-assign', { method: 'POST', body: JSON.stringify(payload) }),
  approveDevice: (id, payload = {}) =>
    request(`/devices/${id}/approve`, { method: 'POST', body: JSON.stringify(payload) }),
  blockDevice: (id) => request(`/devices/${id}/block`, { method: 'POST' }),
  resetDeviceToken: (id) => request(`/devices/${id}/reset-token`, { method: 'POST' }),
  syncDevice: (id) => request(`/devices/${id}/sync`, { method: 'POST' }),
  reloadDevice: (id) => request(`/devices/${id}/reload`, { method: 'POST' }),
  deleteDevice: (id) => request(`/devices/${id}`, { method: 'DELETE' }),

  // Biblioteca de Medios
  listMedia: (params = {}) => {
    const qs = new URLSearchParams();
    if (params.media_type) qs.set('media_type', params.media_type);
    if (params.q) qs.set('q', params.q);
    const suffix = qs.toString() ? `?${qs.toString()}` : '';
    return request(`/media${suffix}`);
  },
  uploadMediaWithProgress: (files, defaultDurationSec = 8, onProgress) =>
    new Promise((resolve, reject) => {
      const formData = new FormData();
      Array.from(files).forEach((f) => formData.append('files', f));
      formData.append('default_duration_sec', String(defaultDurationSec));

      const xhr = new XMLHttpRequest();
      xhr.open('POST', `${ADMIN_BASE}/media/upload`);

      xhr.upload.onprogress = (ev) => {
        if (ev.lengthComputable && onProgress) {
          onProgress(Math.round((ev.loaded / ev.total) * 100));
        }
      };

      xhr.onload = () => {
        try {
          const parsed = JSON.parse(xhr.responseText || '{}');
          if (xhr.status >= 200 && xhr.status < 300) {
            resolve(parsed);
          } else {
            reject(new Error(parsed?.detail || `Error al subir (${xhr.status})`));
          }
        } catch (err) {
          reject(err);
        }
      };

      xhr.onerror = () => reject(new Error('Error de red al subir archivos'));
      xhr.send(formData);
    }),
  updateMedia: (id, payload) =>
    request(`/media/${id}`, { method: 'PATCH', body: JSON.stringify(payload) }),
  deleteMedia: (id) => request(`/media/${id}`, { method: 'DELETE' }),

  // Playlists
  listPlaylists: () => request('/playlists'),
  getPlaylist: (id) => request(`/playlists/${id}`),
  createPlaylist: (payload) =>
    request('/playlists', { method: 'POST', body: JSON.stringify(payload) }),
  updatePlaylist: (id, payload) =>
    request(`/playlists/${id}`, { method: 'PUT', body: JSON.stringify(payload) }),
  duplicatePlaylist: (id) =>
    request(`/playlists/${id}/duplicate`, { method: 'POST' }),
  deletePlaylist: (id) => request(`/playlists/${id}`, { method: 'DELETE' }),

  // Suscripción SSE en tiempo real para el Dashboard
  subscribeEvents: (onEvent, onConnectionChange) => {
    const es = new EventSource(`${ADMIN_BASE}/events`);
    es.onopen = () => onConnectionChange?.(true);
    es.onerror = () => onConnectionChange?.(false);

    const events = [
      'connected',
      'kiosk_connected',
      'kiosk_disconnected',
      'device_discovered',
      'device_status',
      'device_updated',
      'playlist_updated',
      'media_updated',
    ];
    events.forEach((evtName) => {
      es.addEventListener(evtName, (ev) => {
        try {
          onEvent(evtName, JSON.parse(ev.data || '{}'));
        } catch (_) {
          onEvent(evtName, {});
        }
      });
    });

    return () => es.close();
  },
};

export function formatBytes(bytes = 0) {
  if (!bytes || bytes <= 0) return '0 B';
  const units = ['B', 'KB', 'MB', 'GB'];
  const idx = Math.min(Math.floor(Math.log(bytes) / Math.log(1024)), units.length - 1);
  const val = bytes / Math.pow(1024, idx);
  return `${val.toFixed(idx === 0 ? 0 : 1)} ${units[idx]}`;
}

export function formatRelativeTime(isoDate) {
  if (!isoDate) return 'Nunca';
  const diffSec = Math.max(0, Math.floor((Date.now() - new Date(isoDate).getTime()) / 1000));
  if (diffSec < 15) return 'Justo ahora';
  if (diffSec < 60) return `Hace ${diffSec}s`;
  const diffMin = Math.floor(diffSec / 60);
  if (diffMin < 60) return `Hace ${diffMin} min`;
  const diffHr = Math.floor(diffMin / 60);
  if (diffHr < 24) return `Hace ${diffHr} h`;
  return new Date(isoDate).toLocaleDateString('es-ES', { day: '2-digit', month: 'short' });
}
