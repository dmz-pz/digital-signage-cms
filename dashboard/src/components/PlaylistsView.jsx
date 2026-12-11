import React, { useEffect, useState } from 'react';
import {
  ListVideo,
  Plus,
  Copy,
  Trash2,
  GripVertical,
  ArrowUp,
  ArrowDown,
  Save,
  Film,
  Image,
  Clock,
} from 'lucide-react';
import { cmsApi, formatBytes } from '../api.js';

function toLocalDatetimeInput(isoStr) {
  if (!isoStr) return '';
  const d = new Date(isoStr);
  if (Number.isNaN(d.getTime())) return '';
  const pad = (n) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(
    d.getHours()
  )}:${pad(d.getMinutes())}`;
}

export default function PlaylistsView({ playlists, mediaList, onRefresh, notify }) {
  const [selectedId, setSelectedId] = useState(playlists[0]?.id || null);
  const [draft, setDraft] = useState(null);
  const [dragIndex, setDragIndex] = useState(null);
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    if (!selectedId && playlists.length > 0) {
      setSelectedId(playlists[0].id);
      return;
    }
    if (selectedId && !playlists.some((p) => p.id === selectedId)) {
      setSelectedId(playlists[0]?.id || null);
    }
  }, [playlists, selectedId]);

  useEffect(() => {
    const active = playlists.find((p) => p.id === selectedId);
    if (!active) {
      setDraft(null);
      return;
    }
    setDraft({
      id: active.id,
      name: active.name,
      description: active.description || '',
      inactivity_timeout_sec: active.inactivity_timeout_sec ?? 30,
      show_banner: active.show_banner !== false,
      banner_text:
        active.banner_text ||
        'Pase su producto por el lector o toque la pantalla para consultar el precio',
      is_active: active.is_active !== false,
      version: active.version,
      devices_count: active.devices_count || 0,
      items: (active.items || []).map((it, idx) => ({
        uid: `${it.id || idx}-${Math.random().toString(36).slice(2, 7)}`,
        media_id: it.media_id,
        custom_duration_sec: it.custom_duration_sec ?? '',
        is_enabled: it.is_enabled !== false,
        starts_at: toLocalDatetimeInput(it.starts_at),
        ends_at: toLocalDatetimeInput(it.ends_at),
        media: it.media,
      })),
    });
  }, [selectedId, playlists]);

  const handleCreatePlaylist = async () => {
    const name = window.prompt('Nombre de la nueva Playlist:', 'Promociones de la Semana');
    if (!name || !name.trim()) return;
    try {
      const created = await cmsApi.createPlaylist({
        name: name.trim(),
        inactivity_timeout_sec: 30,
        show_banner: true,
        is_active: true,
        items: [],
      });
      notify('Playlist creada');
      await onRefresh();
      setSelectedId(created.id);
    } catch (err) {
      notify(err.message, 'error');
    }
  };

  const handleDuplicate = async (plId) => {
    try {
      const cloned = await cmsApi.duplicatePlaylist(plId);
      notify('Playlist duplicada');
      await onRefresh();
      setSelectedId(cloned.id);
    } catch (err) {
      notify(err.message, 'error');
    }
  };

  const handleDelete = async (pl) => {
    if (
      !window.confirm(
        `¿Eliminar la playlist "${pl.name}"? (${pl.devices_count} pantalla(s) quedarán sin asignar)`
      )
    )
      return;
    try {
      await cmsApi.deletePlaylist(pl.id);
      notify('Playlist eliminada');
      await onRefresh();
    } catch (err) {
      notify(err.message, 'error');
    }
  };

  const addMediaToDraft = (media) => {
    if (!draft) return;
    setDraft({
      ...draft,
      items: [
        ...draft.items,
        {
          uid: `${media.id}-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
          media_id: media.id,
          custom_duration_sec: media.media_type === 'image' ? media.default_duration_sec : '',
          is_enabled: true,
          starts_at: '',
          ends_at: '',
          media,
        },
      ],
    });
  };

  const moveItem = (fromIdx, toIdx) => {
    if (!draft || toIdx < 0 || toIdx >= draft.items.length) return;
    const copy = [...draft.items];
    const [moved] = copy.splice(fromIdx, 1);
    copy.splice(toIdx, 0, moved);
    setDraft({ ...draft, items: copy });
  };

  const updateDraftItem = (idx, patch) => {
    const copy = [...draft.items];
    copy[idx] = { ...copy[idx], ...patch };
    setDraft({ ...draft, items: copy });
  };

  const removeDraftItem = (idx) => {
    const copy = draft.items.filter((_, i) => i !== idx);
    setDraft({ ...draft, items: copy });
  };

  const handleSaveAndPublish = async () => {
    if (!draft) return;
    setSaving(true);
    try {
      const payload = {
        name: draft.name.trim(),
        description: draft.description.trim() || null,
        inactivity_timeout_sec: Number(draft.inactivity_timeout_sec) || 0,
        show_banner: Boolean(draft.show_banner),
        banner_text: draft.banner_text,
        is_active: Boolean(draft.is_active),
        items: draft.items.map((it) => ({
          media_id: it.media_id,
          custom_duration_sec: it.custom_duration_sec ? Number(it.custom_duration_sec) : null,
          is_enabled: Boolean(it.is_enabled),
          starts_at: it.starts_at ? new Date(it.starts_at).toISOString() : null,
          ends_at: it.ends_at ? new Date(it.ends_at).toISOString() : null,
        })),
      };

      const updated = await cmsApi.updatePlaylist(draft.id, payload);
      notify(
        `Playlist publicada (v${updated.version}). Sincronizando automáticamente ${updated.devices_count} pantalla(s).`
      );
      await onRefresh();
    } catch (err) {
      notify(err.message, 'error');
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="grid grid-cols-1 gap-6 lg:grid-cols-12">
      {/* Columna Izquierda: Listado de Playlists */}
      <div className="lg:col-span-4 space-y-4">
        <div className="flex items-center justify-between">
          <h3 className="text-sm font-semibold uppercase tracking-wider text-slate-400">
            Playlists ({playlists.length})
          </h3>
          <button
            onClick={handleCreatePlaylist}
            className="inline-flex items-center gap-1.5 rounded-lg bg-indigo-600 px-3 py-1.5 text-xs font-semibold text-white hover:bg-indigo-500"
          >
            <Plus className="h-3.5 w-3.5" /> Nueva Lista
          </button>
        </div>

        {playlists.length === 0 ? (
          <div className="rounded-2xl border border-dashed border-slate-800 bg-slate-900/40 p-8 text-center text-sm text-slate-400">
            Crea tu primera Playlist para organizar tus anuncios y asignarlos a pantallas.
          </div>
        ) : (
          <div className="space-y-2.5">
            {playlists.map((pl) => {
              const active = pl.id === selectedId;
              return (
                <div
                  key={pl.id}
                  onClick={() => setSelectedId(pl.id)}
                  className={`cursor-pointer rounded-xl border p-4 transition ${
                    active
                      ? 'border-indigo-500 bg-indigo-950/30 shadow-md shadow-indigo-950/30'
                      : 'border-slate-800 bg-slate-900/60 hover:border-slate-700'
                  }`}
                >
                  <div className="flex items-start justify-between gap-2">
                    <div>
                      <div className="flex items-center gap-2">
                        <span className="font-semibold text-slate-100">{pl.name}</span>
                        <span className="rounded bg-slate-800 px-1.5 py-0.5 text-[10px] font-mono text-slate-300">
                          v{pl.version}
                        </span>
                      </div>
                      <p className="mt-1 text-xs text-slate-400">
                        {pl.items_count} anuncio(s) • {pl.devices_count} pantalla(s)
                      </p>
                    </div>

                    <div
                      onClick={(e) => e.stopPropagation()}
                      className="flex items-center gap-1"
                    >
                      <button
                        onClick={() => handleDuplicate(pl.id)}
                        title="Duplicar playlist"
                        className="rounded p-1.5 text-slate-400 hover:bg-slate-800 hover:text-white"
                      >
                        <Copy className="h-3.5 w-3.5" />
                      </button>
                      <button
                        onClick={() => handleDelete(pl)}
                        title="Eliminar playlist"
                        className="rounded p-1.5 text-slate-400 hover:bg-rose-600/20 hover:text-rose-400"
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                      </button>
                    </div>
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </div>

      {/* Columna Derecha: Editor Estilo Screenly */}
      <div className="lg:col-span-8">
        {!draft ? (
          <div className="rounded-2xl border border-dashed border-slate-800 bg-slate-900/30 p-12 text-center">
            <ListVideo className="mx-auto h-12 w-12 text-slate-600 mb-3" />
            <p className="text-sm text-slate-400">
              Selecciona o crea una Playlist a la izquierda para editar su programación.
            </p>
          </div>
        ) : (
          <div className="space-y-6 rounded-2xl border border-slate-800 bg-slate-900/60 p-6">
            {/* Barra superior del editor */}
            <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-800 pb-4">
              <div>
                <h3 className="text-lg font-bold text-white">{draft.name}</h3>
                <p className="text-xs text-slate-400">
                  Versión actual v{draft.version} • Asignada a {draft.devices_count} pantalla(s)
                </p>
              </div>
              <button
                onClick={handleSaveAndPublish}
                disabled={saving}
                className="inline-flex items-center gap-2 rounded-xl bg-emerald-600 px-4 py-2.5 text-sm font-semibold text-white hover:bg-emerald-500 disabled:opacity-50 shadow-lg shadow-emerald-600/20"
              >
                <Save className="h-4 w-4" />
                {saving ? 'Publicando...' : 'Guardar y Publicar en Pantallas'}
              </button>
            </div>

            {/* Parámetros generales de la Playlist */}
            <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
              <div className="sm:col-span-2">
                <label className="block text-xs font-medium text-slate-400 mb-1">
                  Nombre de la Playlist
                </label>
                <input
                  value={draft.name}
                  onChange={(e) => setDraft({ ...draft, name: e.target.value })}
                  className="w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-sm text-white focus:border-indigo-500 focus:outline-none"
                />
              </div>

              <div>
                <label className="block text-xs font-medium text-slate-400 mb-1">
                  Reposo en Verificadores (seg)
                </label>
                <input
                  type="number"
                  min={5}
                  max={600}
                  value={draft.inactivity_timeout_sec}
                  onChange={(e) =>
                    setDraft({ ...draft, inactivity_timeout_sec: e.target.value })
                  }
                  className="w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-sm text-white focus:border-indigo-500 focus:outline-none"
                />
              </div>
            </div>

            <div className="rounded-xl border border-slate-800 bg-slate-950/60 p-3.5 space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <label className="flex items-center gap-2 text-sm text-slate-200 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={draft.show_banner}
                    onChange={(e) => setDraft({ ...draft, show_banner: e.target.checked })}
                    className="h-4 w-4 rounded border-slate-700 bg-slate-900 text-indigo-600"
                  />
                  Mostrar cintillo inferior invitando a escanear productos
                </label>

                <label className="flex items-center gap-2 text-xs text-slate-300 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={draft.is_active}
                    onChange={(e) => setDraft({ ...draft, is_active: e.target.checked })}
                    className="h-4 w-4 rounded border-slate-700 bg-slate-900 text-emerald-600"
                  />
                  Playlist Activa
                </label>
              </div>

              {draft.show_banner && (
                <input
                  value={draft.banner_text}
                  onChange={(e) => setDraft({ ...draft, banner_text: e.target.value })}
                  placeholder="Texto del cintillo inferior..."
                  className="w-full rounded-lg border border-slate-800 bg-slate-900 px-3 py-1.5 text-xs text-slate-200 focus:border-indigo-500 focus:outline-none"
                />
              )}
            </div>

            {/* Secuencia Ordenable Drag & Drop */}
            <div className="space-y-2.5">
              <div className="flex items-center justify-between">
                <h4 className="text-xs font-semibold uppercase tracking-wider text-slate-400">
                  Secuencia de Reproducción ({draft.items.length} ítems — arrastra para reordenar)
                </h4>
              </div>

              {draft.items.length === 0 ? (
                <div className="rounded-xl border border-dashed border-slate-800 p-6 text-center text-xs text-slate-500">
                  La playlist está vacía. Haz clic en los medios de abajo para agregarlos a la secuencia.
                </div>
              ) : (
                <div className="space-y-2">
                  {draft.items.map((it, idx) => {
                    const m = it.media;
                    const isVideo = m?.media_type === 'video';
                    return (
                      <div
                        key={it.uid}
                        draggable
                        onDragStart={() => setDragIndex(idx)}
                        onDragOver={(e) => e.preventDefault()}
                        onDrop={() => {
                          if (dragIndex !== null && dragIndex !== idx) {
                            moveItem(dragIndex, idx);
                          }
                          setDragIndex(null);
                        }}
                        className={`flex flex-col gap-3 rounded-xl border p-3 transition ${
                          it.is_enabled
                            ? 'border-slate-800 bg-slate-950/80'
                            : 'border-slate-800/50 bg-slate-950/30 opacity-60'
                        }`}
                      >
                        {/* Fila superior: preview, información y acciones rápidas */}
                        <div className="flex items-center justify-between gap-3">
                          <div className="flex items-center gap-3 flex-1 min-w-0">
                            <GripVertical className="h-4 w-4 shrink-0 cursor-grab text-slate-500" />
                            <span className="flex h-6 w-6 shrink-0 items-center justify-center rounded-full bg-slate-800 text-xs font-bold text-slate-300">
                              {idx + 1}
                            </span>

                            <div className="h-12 w-20 shrink-0 overflow-hidden rounded-lg bg-slate-900 border border-slate-800">
                              {m &&
                                (isVideo ? (
                                  <video
                                    src={m.preview_url}
                                    muted
                                    preload="metadata"
                                    className="h-full w-full object-cover"
                                  />
                                ) : (
                                  <img
                                    src={m.preview_url}
                                    alt={m.title}
                                    className="h-full w-full object-cover"
                                  />
                                ))}
                            </div>

                            <div className="min-w-0 flex-1">
                              <p className="truncate text-sm font-medium text-slate-100">
                                {m?.title || `Archivo #${it.media_id}`}
                              </p>
                              <div className="mt-0.5 flex flex-wrap items-center gap-2 text-[11px] text-slate-400">
                                <span className="uppercase">{m?.media_type}</span>
                                {m && <span>• {formatBytes(m.file_size_bytes)}</span>}
                              </div>
                            </div>
                          </div>

                          <div className="flex shrink-0 items-center gap-1.5">
                            <input
                              type="checkbox"
                              checked={it.is_enabled}
                              onChange={(e) =>
                                updateDraftItem(idx, { is_enabled: e.target.checked })
                              }
                              title="Activar / Pausar este ítem"
                              className="h-4 w-4 cursor-pointer rounded border-slate-700 bg-slate-900 text-indigo-600"
                            />

                            <button
                              type="button"
                              onClick={() => moveItem(idx, idx - 1)}
                              disabled={idx === 0}
                              title="Subir en la secuencia"
                              className="rounded p-1.5 text-slate-400 hover:bg-slate-800 hover:text-white disabled:opacity-30"
                            >
                              <ArrowUp className="h-3.5 w-3.5" />
                            </button>
                            <button
                              type="button"
                              onClick={() => moveItem(idx, idx + 1)}
                              disabled={idx === draft.items.length - 1}
                              title="Bajar en la secuencia"
                              className="rounded p-1.5 text-slate-400 hover:bg-slate-800 hover:text-white disabled:opacity-30"
                            >
                              <ArrowDown className="h-3.5 w-3.5" />
                            </button>
                            <button
                              type="button"
                              onClick={() => removeDraftItem(idx)}
                              title="Quitar de la playlist"
                              className="rounded p-1.5 text-slate-400 hover:bg-rose-600/20 hover:text-rose-400"
                            >
                              <Trash2 className="h-3.5 w-3.5" />
                            </button>
                          </div>
                        </div>

                        {/* Fila inferior: duración y vigencia programada */}
                        <div className="flex flex-wrap items-center gap-2.5 border-t border-slate-800/70 pt-2.5">
                          <label
                            title={
                              isVideo
                                ? 'Duración máxima opcional en segundos (déjalo vacío para reproducir el video completo)'
                                : 'Segundos en pantalla'
                            }
                            className="flex shrink-0 items-center gap-1.5 rounded-lg border border-slate-800 bg-slate-900 px-2.5 py-1 text-xs text-slate-300"
                          >
                            <Clock className="h-3.5 w-3.5 text-slate-400" />
                            <span className="text-[11px] text-slate-400">
                              {isVideo ? 'Duración máx.:' : 'Duración:'}
                            </span>
                            <input
                              type="number"
                              min={3}
                              max={3600}
                              value={it.custom_duration_sec}
                              placeholder={
                                isVideo ? 'Auto' : String(m?.default_duration_sec || 8)
                              }
                              onChange={(e) =>
                                updateDraftItem(idx, { custom_duration_sec: e.target.value })
                              }
                              className="w-14 bg-transparent text-center font-medium text-white placeholder:text-slate-500 focus:outline-none"
                            />
                            <span>s</span>
                          </label>

                          <label className="flex items-center gap-1.5 text-[11px] text-slate-400">
                            <span>Desde:</span>
                            <input
                              type="datetime-local"
                              value={it.starts_at}
                              onChange={(e) => updateDraftItem(idx, { starts_at: e.target.value })}
                              title="Inicio programado opcional"
                              className="rounded-lg border border-slate-800 bg-slate-900 px-2 py-1 text-[11px] text-slate-300 focus:border-indigo-500 focus:outline-none"
                            />
                          </label>

                          <label className="flex items-center gap-1.5 text-[11px] text-slate-400">
                            <span>Hasta:</span>
                            <input
                              type="datetime-local"
                              value={it.ends_at}
                              onChange={(e) => updateDraftItem(idx, { ends_at: e.target.value })}
                              title="Fin programado opcional"
                              className="rounded-lg border border-slate-800 bg-slate-900 px-2 py-1 text-[11px] text-slate-300 focus:border-indigo-500 focus:outline-none"
                            />
                          </label>
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}
            </div>

            {/* Selector rápido para agregar medios de la Biblioteca */}
            <div className="border-t border-slate-800 pt-4 space-y-3">
              <h4 className="text-xs font-semibold uppercase tracking-wider text-slate-400">
                Agregar contenido desde la Biblioteca ({mediaList.length} disponibles)
              </h4>
              {mediaList.length === 0 ? (
                <p className="text-xs text-slate-500">
                  Primero sube imágenes o videos en la pestaña "Biblioteca Multimedia".
                </p>
              ) : (
                <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-3 md:grid-cols-4 max-h-56 overflow-y-auto pr-1">
                  {mediaList.map((m) => (
                    <button
                      key={m.id}
                      type="button"
                      onClick={() => addMediaToDraft(m)}
                      className="group flex items-center gap-2.5 rounded-xl border border-slate-800 bg-slate-950 p-2 text-left hover:border-indigo-500 transition"
                    >
                      <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg bg-slate-900 text-indigo-400">
                        {m.media_type === 'video' ? (
                          <Film className="h-4 w-4" />
                        ) : (
                          <Image className="h-4 w-4" />
                        )}
                      </div>
                      <div className="min-w-0 flex-1">
                        <p className="truncate text-xs font-medium text-slate-200 group-hover:text-indigo-300">
                          {m.title}
                        </p>
                        <p className="text-[10px] text-slate-500">+ Agregar</p>
                      </div>
                    </button>
                  ))}
                </div>
              )}
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
