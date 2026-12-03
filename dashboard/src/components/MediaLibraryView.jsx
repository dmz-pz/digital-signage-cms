import React, { useMemo, useRef, useState } from 'react';
import {
  UploadCloud,
  Film,
  Image,
  Search,
  Trash2,
  Eye,
  Clock,
  X,
} from 'lucide-react';
import { cmsApi, formatBytes } from '../api.js';

export default function MediaLibraryView({ mediaList, onRefresh, notify }) {
  const [filterType, setFilterType] = useState('all');
  const [searchQuery, setSearchQuery] = useState('');
  const [isDragging, setIsDragging] = useState(false);
  const [uploading, setUploading] = useState(false);
  const [uploadProgress, setUploadProgress] = useState(0);
  const [defaultDuration, setDefaultDuration] = useState(8);
  const [previewItem, setPreviewItem] = useState(null);
  const fileInputRef = useRef(null);

  const filteredMedia = useMemo(() => {
    return mediaList.filter((m) => {
      if (filterType !== 'all' && m.media_type !== filterType) return false;
      if (searchQuery.trim()) {
        const q = searchQuery.toLowerCase();
        return (
          m.title.toLowerCase().includes(q) ||
          (m.original_filename || '').toLowerCase().includes(q)
        );
      }
      return true;
    });
  }, [mediaList, filterType, searchQuery]);

  const processUpload = async (fileList) => {
    if (!fileList || fileList.length === 0) return;
    setUploading(true);
    setUploadProgress(0);
    try {
      const res = await cmsApi.uploadMediaWithProgress(
        fileList,
        defaultDuration,
        (pct) => setUploadProgress(pct)
      );
      const count = res?.uploaded?.length || 0;
      const dedupCount = (res?.uploaded || []).filter((u) => u.deduplicated).length;
      notify(
        dedupCount > 0
          ? `${count} archivo(s) procesado(s) (${dedupCount} ya existía por SHA-256)`
          : `${count} archivo(s) subido(s) a la biblioteca`
      );
      await onRefresh();
    } catch (err) {
      notify(err.message, 'error');
    } finally {
      setUploading(false);
      setUploadProgress(0);
      if (fileInputRef.current) fileInputRef.current.value = '';
    }
  };

  const handleDrop = (e) => {
    e.preventDefault();
    setIsDragging(false);
    if (e.dataTransfer.files?.length) {
      processUpload(e.dataTransfer.files);
    }
  };

  const handleUpdateDuration = async (media, sec) => {
    const val = Math.max(3, Number(sec) || 8);
    if (val === media.default_duration_sec) return;
    try {
      await cmsApi.updateMedia(media.id, { default_duration_sec: val });
      notify(`Duración por defecto actualizada (${val}s)`);
      await onRefresh();
    } catch (err) {
      notify(err.message, 'error');
    }
  };

  const handleRename = async (media) => {
    const nextTitle = window.prompt('Nuevo título para este contenido:', media.title);
    if (!nextTitle || nextTitle.trim() === media.title) return;
    try {
      await cmsApi.updateMedia(media.id, { title: nextTitle.trim() });
      notify('Título actualizado');
      await onRefresh();
    } catch (err) {
      notify(err.message, 'error');
    }
  };

  const handleDelete = async (media) => {
    const warn =
      media.playlists_count > 0
        ? `Este archivo se usa en ${media.playlists_count} playlist(s). ¿Eliminar "${media.title}" de todos modos?`
        : `¿Eliminar "${media.title}" de la biblioteca?`;
    if (!window.confirm(warn)) return;

    try {
      await cmsApi.deleteMedia(media.id);
      notify('Archivo eliminado y pantallas notificadas');
      await onRefresh();
    } catch (err) {
      notify(err.message, 'error');
    }
  };

  return (
    <div className="space-y-6">
      {/* Zona Drag & Drop de Subida */}
      <div
        onDragOver={(e) => {
          e.preventDefault();
          setIsDragging(true);
        }}
        onDragLeave={() => setIsDragging(false)}
        onDrop={handleDrop}
        className={`rounded-2xl border-2 border-dashed p-8 text-center transition ${
          isDragging
            ? 'border-indigo-400 bg-indigo-950/30'
            : 'border-slate-800 bg-slate-900/50 hover:border-slate-700'
        }`}
      >
        <input
          ref={fileInputRef}
          type="file"
          multiple
          accept="image/*,video/mp4,video/webm"
          onChange={(e) => processUpload(e.target.files)}
          className="hidden"
        />

        <UploadCloud className="mx-auto h-10 w-10 text-indigo-400 mb-3" />
        <h3 className="text-base font-semibold text-white">
          Arrastra tus imágenes y videos publicitarios aquí
        </h3>
        <p className="mt-1 text-xs text-slate-400">
          Formatos recomendados para Raspberry Pi: Videos MP4 (H.264 720p/1080p) e Imágenes WebP, PNG o JPG. Deduplicación automática por SHA-256.
        </p>

        <div className="mt-4 flex flex-wrap items-center justify-center gap-3">
          <div className="flex items-center gap-2 rounded-lg border border-slate-800 bg-slate-950 px-3 py-1.5 text-xs text-slate-300">
            <Clock className="h-3.5 w-3.5 text-slate-400" />
            <span>Duración inicial imágenes:</span>
            <input
              type="number"
              min={3}
              max={600}
              value={defaultDuration}
              onChange={(e) => setDefaultDuration(Number(e.target.value) || 8)}
              className="w-14 rounded border border-slate-700 bg-slate-900 px-2 py-0.5 text-center text-white"
            />
            <span>seg</span>
          </div>

          <button
            type="button"
            disabled={uploading}
            onClick={() => fileInputRef.current?.click()}
            className="rounded-lg bg-indigo-600 px-4 py-2 text-sm font-semibold text-white hover:bg-indigo-500 disabled:opacity-50 shadow-lg shadow-indigo-600/20"
          >
            {uploading ? `Subiendo (${uploadProgress}%)...` : 'Seleccionar Archivos'}
          </button>
        </div>

        {uploading && (
          <div className="mx-auto mt-4 max-w-md overflow-hidden rounded-full bg-slate-800 h-2">
            <div
              className="h-full bg-indigo-500 transition-all duration-200"
              style={{ width: `${uploadProgress}%` }}
            />
          </div>
        )}
      </div>

      {/* Filtros y Buscador */}
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div className="flex items-center gap-2">
          {[
            { id: 'all', label: `Todos (${mediaList.length})` },
            {
              id: 'video',
              label: `Videos (${mediaList.filter((m) => m.media_type === 'video').length})`,
            },
            {
              id: 'image',
              label: `Imágenes (${mediaList.filter((m) => m.media_type === 'image').length})`,
            },
          ].map((tab) => (
            <button
              key={tab.id}
              onClick={() => setFilterType(tab.id)}
              className={`rounded-lg px-3.5 py-2 text-sm font-medium transition ${
                filterType === tab.id
                  ? 'bg-indigo-600 text-white'
                  : 'border border-slate-800 bg-slate-900 text-slate-400 hover:text-white'
              }`}
            >
              {tab.label}
            </button>
          ))}
        </div>

        <div className="relative w-full sm:w-72">
          <Search className="pointer-events-none absolute left-3 top-2.5 h-4 w-4 text-slate-500" />
          <input
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            placeholder="Buscar anuncio por título..."
            className="w-full rounded-lg border border-slate-800 bg-slate-900 pl-9 pr-3 py-2 text-sm text-slate-100 focus:border-indigo-500 focus:outline-none"
          />
        </div>
      </div>

      {/* Galería de Tarjetas Multimedia */}
      {filteredMedia.length === 0 ? (
        <div className="rounded-2xl border border-dashed border-slate-800 bg-slate-900/30 p-12 text-center text-slate-400 text-sm">
          Aún no hay archivos en la biblioteca multimedia con este filtro.
        </div>
      ) : (
        <div className="grid grid-cols-1 gap-5 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4">
          {filteredMedia.map((item) => {
            const isVideo = item.media_type === 'video';
            return (
              <div
                key={item.id}
                className="group flex flex-col overflow-hidden rounded-2xl border border-slate-800 bg-slate-900/70 transition hover:border-slate-700"
              >
                <div
                  onClick={() => setPreviewItem(item)}
                  className="relative aspect-video w-full cursor-pointer overflow-hidden bg-slate-950"
                >
                  {isVideo ? (
                    <video
                      src={item.preview_url}
                      muted
                      preload="metadata"
                      onMouseEnter={(e) => e.currentTarget.play().catch(() => {})}
                      onMouseLeave={(e) => {
                        e.currentTarget.pause();
                        e.currentTarget.currentTime = 0;
                      }}
                      className="h-full w-full object-cover"
                    />
                  ) : (
                    <img
                      src={item.preview_url}
                      alt={item.title}
                      loading="lazy"
                      className="h-full w-full object-cover transition duration-300 group-hover:scale-105"
                    />
                  )}

                  <span
                    className={`absolute left-2.5 top-2.5 inline-flex items-center gap-1 rounded-md px-2 py-0.5 text-[11px] font-semibold backdrop-blur-md ${
                      isVideo
                        ? 'bg-purple-600/80 text-white'
                        : 'bg-emerald-600/80 text-white'
                    }`}
                  >
                    {isVideo ? <Film className="h-3 w-3" /> : <Image className="h-3 w-3" />}
                    {isVideo ? 'VIDEO' : 'IMAGEN'}
                  </span>

                  <div className="absolute inset-0 flex items-center justify-center bg-black/40 opacity-0 transition group-hover:opacity-100">
                    <span className="inline-flex items-center gap-1.5 rounded-full bg-white/90 px-3 py-1 text-xs font-semibold text-slate-900">
                      <Eye className="h-3.5 w-3.5" /> Vista Previa
                    </span>
                  </div>
                </div>

                <div className="flex flex-1 flex-col justify-between p-4 space-y-3">
                  <div>
                    <h4
                      onClick={() => handleRename(item)}
                      title="Clic para renombrar"
                      className="cursor-pointer truncate font-semibold text-slate-100 hover:text-indigo-300"
                    >
                      {item.title}
                    </h4>
                    <p className="mt-0.5 text-xs text-slate-500">
                      {formatBytes(item.file_size_bytes)} • En {item.playlists_count} playlist(s)
                    </p>
                  </div>

                  <div className="flex items-center justify-between border-t border-slate-800/80 pt-3">
                    {!isVideo ? (
                      <label className="flex items-center gap-1.5 text-xs text-slate-400">
                        <Clock className="h-3.5 w-3.5" />
                        <input
                          type="number"
                          min={3}
                          max={600}
                          defaultValue={item.default_duration_sec}
                          onBlur={(e) => handleUpdateDuration(item, e.target.value)}
                          className="w-12 rounded border border-slate-700 bg-slate-950 px-1.5 py-0.5 text-center text-slate-200"
                        />
                        <span>seg</span>
                      </label>
                    ) : (
                      <span className="text-xs text-slate-500">Duración del video</span>
                    )}

                    <button
                      onClick={() => handleDelete(item)}
                      title="Eliminar de la biblioteca"
                      className="rounded-lg p-1.5 text-slate-400 hover:bg-rose-600/20 hover:text-rose-400 transition"
                    >
                      <Trash2 className="h-4 w-4" />
                    </button>
                  </div>
                </div>
              </div>
            );
          })}
        </div>
      )}

      {/* Modal de Vista Previa */}
      {previewItem && (
        <div
          onClick={() => setPreviewItem(null)}
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/85 p-4 backdrop-blur-xs"
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className="w-full max-w-4xl overflow-hidden rounded-2xl border border-slate-800 bg-slate-900 shadow-2xl"
          >
            <div className="flex items-center justify-between border-b border-slate-800 px-5 py-3.5">
              <div>
                <h4 className="font-semibold text-white">{previewItem.title}</h4>
                <p className="text-xs text-slate-400">
                  SHA-256: {previewItem.checksum_sha256.slice(0, 20)}... •{' '}
                  {formatBytes(previewItem.file_size_bytes)}
                </p>
              </div>
              <button
                onClick={() => setPreviewItem(null)}
                className="text-slate-400 hover:text-white"
              >
                <X className="h-5 w-5" />
              </button>
            </div>
            <div className="bg-black flex items-center justify-center max-h-[75vh]">
              {previewItem.media_type === 'video' ? (
                <video
                  src={previewItem.preview_url}
                  controls
                  autoPlay
                  className="max-h-[75vh] w-full object-contain"
                />
              ) : (
                <img
                  src={previewItem.preview_url}
                  alt={previewItem.title}
                  className="max-h-[75vh] w-full object-contain"
                />
              )}
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
