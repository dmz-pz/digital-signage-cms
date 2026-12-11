import React, { useCallback, useEffect, useState } from 'react';
import {
  Monitor,
  ListVideo,
  Film,
  Layers,
  HardDrive,
  Wifi,
  WifiOff,
  RefreshCw,
  CheckCircle2,
  AlertCircle,
} from 'lucide-react';
import { cmsApi, formatBytes } from './api.js';
import ScreensView from './components/ScreensView.jsx';
import MediaLibraryView from './components/MediaLibraryView.jsx';
import PlaylistsView from './components/PlaylistsView.jsx';

export default function App() {
  const [activeTab, setActiveTab] = useState('screens');
  const [overview, setOverview] = useState(null);
  const [devices, setDevices] = useState([]);
  const [playlists, setPlaylists] = useState([]);
  const [mediaList, setMediaList] = useState([]);
  const [sseOnline, setSseOnline] = useState(false);
  const [loading, setLoading] = useState(true);
  const [backendError, setBackendError] = useState('');
  const [toast, setToast] = useState(null);

  const notify = useCallback((message, type = 'success') => {
    setToast({ message, type });
    setTimeout(() => {
      setToast((prev) => (prev?.message === message ? null : prev));
    }, 4000);
  }, []);

  const loadAll = useCallback(async () => {
    try {
      const [ov, devs, pls, med] = await Promise.all([
        cmsApi.getOverview(),
        cmsApi.listDevices(),
        cmsApi.listPlaylists(),
        cmsApi.listMedia(),
      ]);
      setOverview(ov);
      setDevices(devs);
      setPlaylists(pls);
      setMediaList(med);
      setBackendError('');
    } catch (err) {
      setBackendError(err.message || 'No se pudo conectar al servidor FastAPI en puerto 5030');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    loadAll();
  }, [loadAll]);

  // Suscripción en tiempo real a eventos SSE del servidor (auto-descubrimiento, progreso 0->100%, etc.)
  useEffect(() => {
    const unsubscribe = cmsApi.subscribeEvents(
      (eventName) => {
        if (eventName !== 'connected') {
          loadAll();
        }
      },
      (connected) => setSseOnline(connected)
    );
    return unsubscribe;
  }, [loadAll]);

  const approvedCount = devices.filter((d) => (d.auth_status || 'approved') === 'approved').length;
  const pendingCount = devices.filter((d) => d.auth_status === 'pending').length;

  const navItems = [
    {
      id: 'screens',
      label: 'Pantallas y Dispositivos',
      icon: Monitor,
      badge: approvedCount,
      pendingBadge: pendingCount,
    },
    { id: 'playlists', label: 'Playlists y Programación', icon: ListVideo, badge: playlists.length },
    { id: 'media', label: 'Biblioteca Multimedia', icon: Film, badge: mediaList.length },
  ];

  return (
    <div className="min-h-screen bg-slate-950 text-slate-100 flex flex-col md:flex-row">
      {/* Sidebar Estilo Screenly */}
      <aside className="w-full md:w-64 shrink-0 border-b md:border-b-0 md:border-r border-slate-800 bg-slate-900/70 p-5 flex flex-col justify-between">
        <div className="space-y-6">
          <div className="flex items-center gap-3">
            <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-indigo-600 text-white shadow-lg shadow-indigo-600/30">
              <Layers className="h-5 w-5" />
            </div>
            <div>
              <h1 className="font-bold tracking-tight text-white">SignageHub CMS</h1>
              <p className="text-[11px] text-slate-400">Verificadores + Turnos</p>
            </div>
          </div>

          <nav className="space-y-1.5">
            {navItems.map((item) => {
              const Icon = item.icon;
              const isActive = activeTab === item.id;
              return (
                <button
                  key={item.id}
                  onClick={() => setActiveTab(item.id)}
                  className={`w-full flex items-center justify-between rounded-xl px-3.5 py-2.5 text-sm font-medium transition ${
                    isActive
                      ? 'bg-indigo-600 text-white shadow-md shadow-indigo-600/20'
                      : 'text-slate-400 hover:bg-slate-800/80 hover:text-slate-100'
                  }`}
                >
                  <span className="flex items-center gap-2.5">
                    <Icon className="h-4 w-4" />
                    {item.label}
                  </span>
                  <span className="flex items-center gap-1.5">
                    {item.pendingBadge > 0 && (
                      <span
                        title={`${item.pendingBadge} solicitud(es) pendiente(s) de aprobación`}
                        className="rounded-full bg-amber-500 px-2 py-0.5 text-[11px] font-bold text-slate-950 animate-pulse"
                      >
                        +{item.pendingBadge}
                      </span>
                    )}
                    <span
                      className={`rounded-full px-2 py-0.5 text-xs ${
                        isActive ? 'bg-indigo-500 text-white' : 'bg-slate-800 text-slate-400'
                      }`}
                    >
                      {item.badge}
                    </span>
                  </span>
                </button>
              );
            })}
          </nav>
        </div>

        {/* Estado del Servidor CMS */}
        <div className="mt-6 rounded-xl border border-slate-800 bg-slate-950/70 p-3.5 text-xs space-y-1.5">
          <div className="flex items-center justify-between">
            <span className="font-medium text-slate-300">Canal Tiempo Real</span>
            {sseOnline ? (
              <span className="inline-flex items-center gap-1 text-emerald-400">
                <Wifi className="h-3.5 w-3.5" /> Activo
              </span>
            ) : (
              <span className="inline-flex items-center gap-1 text-amber-400">
                <WifiOff className="h-3.5 w-3.5" /> Reconectando
              </span>
            )}
          </div>
          <p className="text-[11px] text-slate-500">API Kioscos: Puerto 5030</p>
        </div>
      </aside>

      {/* Contenido Principal */}
      <main className="flex-1 p-6 lg:p-8 space-y-6 overflow-y-auto">
        {/* Tarjetas KPI superiores */}
        <div className="grid grid-cols-2 gap-4 lg:grid-cols-4">
          <div className="rounded-2xl border border-slate-800 bg-slate-900/60 p-4">
            <div className="flex items-center justify-between text-xs text-slate-400">
              <span>Pantallas En Línea</span>
              <Monitor className="h-4 w-4 text-emerald-400" />
            </div>
            <p className="mt-2 text-2xl font-bold text-white">
              {overview?.devices?.online ?? 0}{' '}
              <span className="text-sm font-normal text-slate-500">
                / {overview?.devices?.total ?? 0}
              </span>
            </p>
            <p className="mt-1 text-[11px] text-slate-400">
              {overview?.devices?.price_checkers ?? 0} verificadores •{' '}
              {overview?.devices?.turn_displays ?? 0} turnos
            </p>
          </div>

          <div className="rounded-2xl border border-slate-800 bg-slate-900/60 p-4">
            <div className="flex items-center justify-between text-xs text-slate-400">
              <span>Playlists Activas</span>
              <ListVideo className="h-4 w-4 text-indigo-400" />
            </div>
            <p className="mt-2 text-2xl font-bold text-white">
              {overview?.playlists?.active ?? 0}{' '}
              <span className="text-sm font-normal text-slate-500">
                / {overview?.playlists?.total ?? 0}
              </span>
            </p>
            <p className="mt-1 text-[11px] text-slate-400">
              {overview?.devices?.unassigned ?? 0} pantalla(s) sin asignar
            </p>
          </div>

          <div className="rounded-2xl border border-slate-800 bg-slate-900/60 p-4">
            <div className="flex items-center justify-between text-xs text-slate-400">
              <span>Archivos Multimedia</span>
              <Film className="h-4 w-4 text-purple-400" />
            </div>
            <p className="mt-2 text-2xl font-bold text-white">{overview?.media?.total ?? 0}</p>
            <p className="mt-1 text-[11px] text-slate-400">
              {overview?.media?.videos ?? 0} videos • {overview?.media?.images ?? 0} imágenes
            </p>
          </div>

          <div className="rounded-2xl border border-slate-800 bg-slate-900/60 p-4">
            <div className="flex items-center justify-between text-xs text-slate-400">
              <span>Almacenamiento CMS</span>
              <HardDrive className="h-4 w-4 text-sky-400" />
            </div>
            <p className="mt-2 text-2xl font-bold text-white">
              {formatBytes(overview?.media?.total_size_bytes ?? 0)}
            </p>
            <button
              onClick={loadAll}
              className="mt-1 inline-flex items-center gap-1 text-[11px] text-indigo-400 hover:text-indigo-300"
            >
              <RefreshCw className="h-3 w-3" /> Actualizar datos
            </button>
          </div>
        </div>

        {/* Alerta si el backend o PostgreSQL no está encendido */}
        {backendError && (
          <div className="flex items-center justify-between gap-4 rounded-xl border border-rose-500/40 bg-rose-950/40 px-4 py-3 text-sm text-rose-200">
            <div className="flex items-center gap-2.5">
              <AlertCircle className="h-5 w-5 shrink-0 text-rose-400" />
              <span>
                <strong>Servidor CMS desconectado:</strong> {backendError}. Asegúrate de levantar{' '}
                <code>docker compose up -d</code> y ejecutar <code>python app.py</code> en{' '}
                <code>backend/</code>.
              </span>
            </div>
            <button
              onClick={loadAll}
              className="shrink-0 rounded-lg bg-rose-600 px-3 py-1.5 text-xs font-semibold text-white hover:bg-rose-500"
            >
              Reintentar
            </button>
          </div>
        )}

        {/* Vistas Principales */}
        {loading ? (
          <div className="py-16 text-center text-sm text-slate-400">
            Cargando panel de señalización digital...
          </div>
        ) : (
          <>
            {activeTab === 'screens' && (
              <ScreensView
                devices={devices}
                playlists={playlists}
                onRefresh={loadAll}
                notify={notify}
              />
            )}
            {activeTab === 'playlists' && (
              <PlaylistsView
                playlists={playlists}
                mediaList={mediaList}
                onRefresh={loadAll}
                notify={notify}
              />
            )}
            {activeTab === 'media' && (
              <MediaLibraryView
                mediaList={mediaList}
                onRefresh={loadAll}
                notify={notify}
              />
            )}
          </>
        )}
      </main>

      {/* Notificaciones Toast */}
      {toast && (
        <div
          className={`fixed bottom-5 right-5 z-50 flex items-center gap-2.5 rounded-xl border px-4 py-3 text-sm font-medium shadow-2xl ${
            toast.type === 'error'
              ? 'border-rose-500/40 bg-rose-950 text-rose-100'
              : 'border-emerald-500/40 bg-slate-900 text-emerald-200'
          }`}
        >
          {toast.type === 'error' ? (
            <AlertCircle className="h-4 w-4 text-rose-400" />
          ) : (
            <CheckCircle2 className="h-4 w-4 text-emerald-400" />
          )}
          <span>{toast.message}</span>
        </div>
      )}
    </div>
  );
}
