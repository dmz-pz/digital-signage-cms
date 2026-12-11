import React, { useMemo, useState } from 'react';
import {
  Monitor,
  Tv,
  ScanBarcode,
  Plus,
  RefreshCw,
  RotateCcw,
  Volume2,
  VolumeX,
  Edit3,
  Trash2,
  CheckSquare,
  Square,
  X,
  Info,
  ShieldAlert,
  ShieldCheck,
  ShieldBan,
  KeyRound,
  Check,
  Ban,
} from 'lucide-react';
import { cmsApi, formatRelativeTime } from '../api.js';

const QUEUE_DEPARTMENTS = [
  { value: '', label: 'Sin forzar (usar URL local)' },
  { value: 'all', label: 'Todos los departamentos (Multi-Cola)' },
  { value: 'carniceria', label: 'Carnicería' },
  { value: 'charcuteria', label: 'Charcutería' },
  { value: 'pescaderia', label: 'Pescadería' },
  { value: 'fruteria', label: 'Frutería' },
];

const EMPTY_FORM = {
  name: '',
  device_code: '',
  ip_address: '',
  device_type: 'price_checker',
  queue_department: '',
  zone: '',
  assigned_playlist_id: '',
  audio_enabled: false,
  notes: '',
};

export default function ScreensView({ devices, playlists, onRefresh, notify }) {
  const [typeFilter, setTypeFilter] = useState('all');
  const [selectedIds, setSelectedIds] = useState([]);
  const [bulkPlaylistId, setBulkPlaylistId] = useState('');
  const [pendingPlaylists, setPendingPlaylists] = useState({});
  const [editingDevice, setEditingDevice] = useState(null);
  const [showModal, setShowModal] = useState(false);
  const [showConnectionHelp, setShowConnectionHelp] = useState(false);
  const [form, setForm] = useState(EMPTY_FORM);
  const [saving, setSaving] = useState(false);

  const pendingDevices = useMemo(
    () => devices.filter((d) => d.auth_status === 'pending'),
    [devices]
  );
  const approvedDevices = useMemo(
    () => devices.filter((d) => (d.auth_status || 'approved') === 'approved'),
    [devices]
  );
  const blockedDevices = useMemo(
    () => devices.filter((d) => d.auth_status === 'blocked'),
    [devices]
  );

  const filteredDevices = useMemo(() => {
    if (typeFilter === 'blocked') return blockedDevices;
    return approvedDevices.filter((d) => {
      if (typeFilter === 'price_checker') return d.device_type === 'price_checker';
      if (typeFilter === 'turn_display') return d.device_type === 'turn_display';
      if (typeFilter === 'unassigned') return !d.assigned_playlist_id;
      return true;
    });
  }, [approvedDevices, blockedDevices, typeFilter]);

  const toggleSelect = (id) => {
    setSelectedIds((prev) =>
      prev.includes(id) ? prev.filter((item) => item !== id) : [...prev, id]
    );
  };

  const toggleSelectAll = () => {
    if (selectedIds.length === filteredDevices.length) {
      setSelectedIds([]);
    } else {
      setSelectedIds(filteredDevices.map((d) => d.id));
    }
  };

  const openCreateModal = () => {
    setEditingDevice(null);
    setForm(EMPTY_FORM);
    setShowModal(true);
  };

  const openEditModal = (device) => {
    setEditingDevice(device);
    setForm({
      name: device.name || '',
      device_code: device.device_code || '',
      ip_address: device.ip_address || '',
      device_type: device.device_type || 'price_checker',
      queue_department: device.queue_department || '',
      zone: device.zone || '',
      assigned_playlist_id: device.assigned_playlist_id ? String(device.assigned_playlist_id) : '',
      audio_enabled: Boolean(device.audio_enabled),
      notes: device.notes || '',
    });
    setShowModal(true);
  };

  const handleSaveDevice = async (e) => {
    e.preventDefault();
    setSaving(true);
    try {
      const payload = {
        name: form.name.trim(),
        device_code: form.device_code.trim(),
        ip_address: form.ip_address.trim() || null,
        device_type: form.device_type,
        queue_department:
          form.device_type === 'turn_display' ? form.queue_department || null : null,
        zone: form.zone.trim() || null,
        assigned_playlist_id: form.assigned_playlist_id ? Number(form.assigned_playlist_id) : null,
        audio_enabled: Boolean(form.audio_enabled),
        notes: form.notes.trim() || null,
      };

      if (editingDevice) {
        await cmsApi.updateDevice(editingDevice.id, payload);
        notify('Pantalla actualizada y notificada en tiempo real');
      } else {
        await cmsApi.createDevice(payload);
        notify('Pantalla pre-registrada (vinculará el token del primer equipo que conecte)');
      }
      setShowModal(false);
      await onRefresh();
    } catch (err) {
      notify(err.message, 'error');
    } finally {
      setSaving(false);
    }
  };

  const handleApproveDevice = async (device) => {
    try {
      const chosenPl = pendingPlaylists[device.id];
      const cleanName = device.name.replace(/^Solicitud\s+/i, '');
      const payload = {
        name: cleanName,
        ...(chosenPl ? { assigned_playlist_id: Number(chosenPl) } : {}),
      };
      await cmsApi.approveDevice(device.id, payload);
      notify(`Dispositivo "${cleanName}" aprobado y sincronizando en vivo`);
      await onRefresh();
    } catch (err) {
      notify(err.message, 'error');
    }
  };

  const handleBlockDevice = async (device) => {
    try {
      await cmsApi.blockDevice(device.id);
      notify(`Acceso bloqueado para "${device.name}"`);
      await onRefresh();
    } catch (err) {
      notify(err.message, 'error');
    }
  };

  const handleResetToken = async (device) => {
    if (
      !window.confirm(
        `¿Desvincular el navegador actual de "${device.name}"? El próximo equipo que abra ?device=${device.device_code} reclamará este registro.`
      )
    )
      return;
    try {
      await cmsApi.resetDeviceToken(device.id);
      notify('Token desvinculado; listo para emparejar el nuevo navegador');
      setShowModal(false);
      await onRefresh();
    } catch (err) {
      notify(err.message, 'error');
    }
  };

  const handleQuickPlaylistChange = async (device, val) => {
    try {
      await cmsApi.updateDevice(device.id, {
        assigned_playlist_id: val ? Number(val) : null,
      });
      notify(`Playlist actualizada para "${device.name}"`);
      await onRefresh();
    } catch (err) {
      notify(err.message, 'error');
    }
  };

  const handleQuickDeptChange = async (device, dept) => {
    try {
      await cmsApi.updateDevice(device.id, {
        queue_department: dept || null,
      });
      notify(`Departamento de turnos actualizado para "${device.name}"`);
      await onRefresh();
    } catch (err) {
      notify(err.message, 'error');
    }
  };

  const handleToggleAudio = async (device) => {
    try {
      await cmsApi.updateDevice(device.id, {
        audio_enabled: !device.audio_enabled,
      });
      notify(`Audio ${!device.audio_enabled ? 'activado' : 'silenciado'} en "${device.name}"`);
      await onRefresh();
    } catch (err) {
      notify(err.message, 'error');
    }
  };

  const handleBulkAssign = async () => {
    if (selectedIds.length === 0) return;
    try {
      const res = await cmsApi.bulkAssignDevices({
        device_ids: selectedIds,
        playlist_id: bulkPlaylistId ? Number(bulkPlaylistId) : null,
      });
      notify(
        `Playlist asignada a ${res.updated} pantallas (${res.notified_live} sincronizando en vivo)`
      );
      setSelectedIds([]);
      await onRefresh();
    } catch (err) {
      notify(err.message, 'error');
    }
  };

  const handleForceSync = async (device) => {
    try {
      const res = await cmsApi.syncDevice(device.id);
      notify(
        res.notified_live
          ? `Orden de sincronización enviada a "${device.name}"`
          : `La pantalla no tiene canal SSE abierto ahora; sincronizará al reconectarse`
      );
    } catch (err) {
      notify(err.message, 'error');
    }
  };

  const handleForceReload = async (device) => {
    try {
      const res = await cmsApi.reloadDevice(device.id);
      notify(
        res.notified_live
          ? `Recargando navegador remoto de "${device.name}"`
          : `La pantalla está desconectada actualmente`
      );
    } catch (err) {
      notify(err.message, 'error');
    }
  };

  const handleDelete = async (device) => {
    if (!window.confirm(`¿Eliminar definitivamente "${device.name}" (${device.device_code})?`))
      return;
    try {
      await cmsApi.deleteDevice(device.id);
      notify('Registro eliminado');
      await onRefresh();
    } catch (err) {
      notify(err.message, 'error');
    }
  };

  return (
    <div className="space-y-6">
      {/* COLA DE SOLICITUDES PENDIENTES DE AUTORIZACIÓN */}
      {pendingDevices.length > 0 && (
        <div className="rounded-2xl border border-amber-500/40 bg-amber-950/20 p-5 space-y-4 shadow-lg shadow-amber-950/20">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2.5">
              <div className="flex h-9 w-9 items-center justify-center rounded-xl bg-amber-500/20 text-amber-400">
                <ShieldAlert className="h-5 w-5" />
              </div>
              <div>
                <h3 className="text-sm font-bold text-amber-200">
                  Solicitudes de Acceso Pendientes ({pendingDevices.length})
                </h3>
                <p className="text-xs text-amber-300/75">
                  Estos navegadores abrieron la interfaz en la red pero NO reciben publicidad ni turnos hasta que los autorices.
                </p>
              </div>
            </div>
          </div>

          <div className="grid grid-cols-1 gap-3 xl:grid-cols-2">
            {pendingDevices.map((req) => {
              const isTurn = req.device_type === 'turn_display';
              return (
                <div
                  key={req.id}
                  className="flex flex-col justify-between gap-3 rounded-xl border border-amber-500/25 bg-slate-900/90 p-4"
                >
                  <div className="flex items-start justify-between gap-3">
                    <div className="space-y-1">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="font-semibold text-white">{req.name}</span>
                        <span
                          className={`rounded-md px-2 py-0.5 text-[10px] font-semibold uppercase ${
                            isTurn
                              ? 'bg-amber-500/20 text-amber-300'
                              : 'bg-sky-500/20 text-sky-300'
                          }`}
                        >
                          {isTurn ? 'Vista /turnos' : 'Verificador /'}
                        </span>
                      </div>
                      <div className="flex flex-wrap items-center gap-x-2 text-xs text-slate-400">
                        <code className="text-slate-200">{req.device_code}</code>
                        <span>•</span>
                        <span>IP: {req.ip_address || 'Local'}</span>
                        {req.user_agent && (
                          <>
                            <span>•</span>
                            <span className="text-indigo-300">{req.user_agent}</span>
                          </>
                        )}
                      </div>
                      {req.notes && (
                        <p className="text-xs font-medium text-amber-400 mt-1">⚠ {req.notes}</p>
                      )}
                    </div>

                    {req.pairing_code && (
                      <div className="shrink-0 rounded-lg border border-amber-500/30 bg-slate-950 px-2.5 py-1.5 text-center">
                        <span className="block text-[9px] uppercase tracking-wider text-slate-400">
                          PIN Pantalla
                        </span>
                        <code className="font-mono text-sm font-bold text-amber-300">
                          {req.pairing_code}
                        </code>
                      </div>
                    )}
                  </div>

                  <div className="flex flex-wrap items-center justify-between gap-2 border-t border-slate-800 pt-3">
                    <select
                      value={pendingPlaylists[req.id] || ''}
                      onChange={(e) =>
                        setPendingPlaylists((prev) => ({ ...prev, [req.id]: e.target.value }))
                      }
                      className="flex-1 min-w-[170px] rounded-lg border border-slate-700 bg-slate-950 px-2.5 py-1.5 text-xs text-slate-200 focus:border-indigo-500 focus:outline-none"
                    >
                      <option value="">— Aprobar sin Playlist aún —</option>
                      {playlists.map((pl) => (
                        <option key={pl.id} value={pl.id}>
                          Asignar: {pl.name}
                        </option>
                      ))}
                    </select>

                    <div className="flex items-center gap-1.5">
                      <button
                        onClick={() => handleApproveDevice(req)}
                        className="inline-flex items-center gap-1.5 rounded-lg bg-emerald-600 px-3 py-1.5 text-xs font-semibold text-white hover:bg-emerald-500 transition"
                      >
                        <Check className="h-3.5 w-3.5" /> Aprobar
                      </button>
                      <button
                        onClick={() => handleBlockDevice(req)}
                        className="inline-flex items-center gap-1.5 rounded-lg bg-rose-600/20 border border-rose-500/30 px-3 py-1.5 text-xs font-semibold text-rose-300 hover:bg-rose-600 hover:text-white transition"
                      >
                        <Ban className="h-3.5 w-3.5" /> Bloquear
                      </button>
                      <button
                        onClick={() => handleDelete(req)}
                        title="Descartar solicitud"
                        className="rounded-lg bg-slate-800 p-1.5 text-slate-400 hover:text-white"
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                      </button>
                    </div>
                  </div>
                </div>
              );
            })}
          </div>
        </div>
      )}

      {/* Cabecera y Filtros */}
      <div className="flex flex-col gap-4 lg:flex-row lg:items-center lg:justify-between">
        <div className="flex flex-wrap items-center gap-2">
          {[
            { id: 'all', label: `Autorizadas (${approvedDevices.length})` },
            {
              id: 'price_checker',
              label: `Verificadores (${approvedDevices.filter((d) => d.device_type === 'price_checker').length})`,
            },
            {
              id: 'turn_display',
              label: `Pantallas /turnos (${approvedDevices.filter((d) => d.device_type === 'turn_display').length})`,
            },
            {
              id: 'unassigned',
              label: `Sin Playlist (${approvedDevices.filter((d) => !d.assigned_playlist_id).length})`,
            },
            ...(blockedDevices.length > 0
              ? [{ id: 'blocked', label: `Bloqueadas (${blockedDevices.length})` }]
              : []),
          ].map((tab) => (
            <button
              key={tab.id}
              onClick={() => setTypeFilter(tab.id)}
              className={`rounded-lg px-3.5 py-2 text-sm font-medium transition ${
                typeFilter === tab.id
                  ? tab.id === 'blocked'
                    ? 'bg-rose-600 text-white'
                    : 'bg-indigo-600 text-white shadow-sm shadow-indigo-500/20'
                  : 'bg-slate-900 text-slate-400 hover:bg-slate-800 hover:text-slate-200 border border-slate-800'
              }`}
            >
              {tab.label}
            </button>
          ))}
        </div>

        <div className="flex items-center gap-2.5">
          <button
            onClick={() => setShowConnectionHelp((v) => !v)}
            className="inline-flex items-center gap-2 rounded-lg border border-slate-700 bg-slate-900 px-3.5 py-2 text-sm font-medium text-slate-300 hover:bg-slate-800"
          >
            <Info className="h-4 w-4 text-indigo-400" />
            Seguridad y Vinculación
          </button>
          <button
            onClick={openCreateModal}
            className="inline-flex items-center gap-2 rounded-lg bg-indigo-600 px-4 py-2 text-sm font-semibold text-white hover:bg-indigo-500 shadow-lg shadow-indigo-600/20"
          >
            <Plus className="h-4 w-4" />
            Pre-registrar Pantalla
          </button>
        </div>
      </div>

      {/* Guía rápida de seguridad y vinculación */}
      {showConnectionHelp && (
        <div className="rounded-xl border border-indigo-500/30 bg-indigo-950/25 p-4 text-sm text-slate-300 space-y-2">
          <div className="flex items-center justify-between">
            <h4 className="font-semibold text-indigo-300">
              ¿Cómo funciona la protección contra dispositivos no autorizados?
            </h4>
            <button
              onClick={() => setShowConnectionHelp(false)}
              className="text-slate-400 hover:text-white"
            >
              <X className="h-4 w-4" />
            </button>
          </div>
          <ul className="list-disc pl-5 space-y-1 text-xs text-slate-400">
            <li>
              <strong>Cola de Aprobación:</strong> Cualquier navegador nuevo que abra la URL en la red
              queda en estado <em>Pendiente</em> (en <code>/turnos</code> muestra una pantalla de espera
              con su PIN de 6 caracteres, y en <code>/</code> solo consulta precios sin descargar publicidad).
            </li>
            <li>
              <strong>Token Anti-Suplantación:</strong> Al aprobar una Orange Pi, su navegador queda
              enlazado mediante un <code>device_token</code> criptográfico único. Si otro equipo en la
              red intenta abrir la misma URL <code>?device=TV-CARNICERIA-01</code>, el servidor bloquea
              la suplantación y lo envía a Solicitudes Pendientes.
            </li>
            <li>
              <strong>Pre-registro desde el Dashboard:</strong> Si creas aquí primero{' '}
              <code>VERIF-PASILLO-01</code>, la primera Orange Pi que abra esa URL quedará autorizada y
              sellada con su token automáticamente.
            </li>
          </ul>
        </div>
      )}

      {/* Barra de Asignación Masiva */}
      {selectedIds.length > 0 && typeFilter !== 'blocked' && (
        <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-indigo-500/40 bg-indigo-950/40 px-4 py-3">
          <span className="text-sm font-medium text-indigo-200">
            {selectedIds.length} pantalla(s) seleccionada(s)
          </span>
          <div className="flex flex-wrap items-center gap-2.5">
            <select
              value={bulkPlaylistId}
              onChange={(e) => setBulkPlaylistId(e.target.value)}
              className="rounded-lg border border-slate-700 bg-slate-900 px-3 py-1.5 text-sm text-slate-100 focus:border-indigo-500 focus:outline-none"
            >
              <option value="">— Quitar Playlist asignada —</option>
              {playlists.map((pl) => (
                <option key={pl.id} value={pl.id}>
                  {pl.name} (v{pl.version})
                </option>
              ))}
            </select>
            <button
              onClick={handleBulkAssign}
              className="rounded-lg bg-indigo-600 px-3.5 py-1.5 text-sm font-semibold text-white hover:bg-indigo-500"
            >
              Aplicar a Seleccionadas
            </button>
            <button
              onClick={() => setSelectedIds([])}
              className="rounded-lg border border-slate-700 px-3 py-1.5 text-xs text-slate-300 hover:bg-slate-800"
            >
              Cancelar
            </button>
          </div>
        </div>
      )}

      {/* Tabla de Dispositivos */}
      {filteredDevices.length === 0 ? (
        <div className="rounded-2xl border border-dashed border-slate-800 bg-slate-900/40 p-12 text-center">
          <Monitor className="mx-auto h-12 w-12 text-slate-600 mb-3" />
          <h3 className="text-lg font-semibold text-slate-200">
            {typeFilter === 'blocked'
              ? 'No hay dispositivos bloqueados'
              : 'No hay pantallas autorizadas en esta vista'}
          </h3>
          <p className="mt-1 text-sm text-slate-400 max-w-md mx-auto">
            {pendingDevices.length > 0
              ? 'Revisa la sección amarilla superior para aprobar las pantallas que están esperando autorización.'
              : 'Cuando una Orange Pi abra la interfaz en la red aparecerá arriba como Solicitud Pendiente para que la autorices.'}
          </p>
        </div>
      ) : (
        <div className="overflow-hidden rounded-2xl border border-slate-800 bg-slate-900/60">
          <div className="overflow-x-auto">
            <table className="w-full text-left text-sm">
              <thead className="border-b border-slate-800 bg-slate-900/90 text-xs uppercase tracking-wider text-slate-400">
                <tr>
                  <th className="px-4 py-3.5 w-10">
                    <button onClick={toggleSelectAll} className="text-slate-400 hover:text-white">
                      {selectedIds.length === filteredDevices.length &&
                      filteredDevices.length > 0 ? (
                        <CheckSquare className="h-4 w-4 text-indigo-400" />
                      ) : (
                        <Square className="h-4 w-4" />
                      )}
                    </button>
                  </th>
                  <th className="px-4 py-3.5">Pantalla / Dispositivo</th>
                  <th className="px-4 py-3.5">Tipo y Cola</th>
                  <th className="px-4 py-3.5">Playlist Asignada</th>
                  <th className="px-4 py-3.5">Sincronización</th>
                  <th className="px-4 py-3.5 text-right">Acciones</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-800/70">
                {filteredDevices.map((dev) => {
                  const isSelected = selectedIds.includes(dev.id);
                  const isTurnDisplay = dev.device_type === 'turn_display';
                  const isBlocked = dev.auth_status === 'blocked';
                  return (
                    <tr
                      key={dev.id}
                      className={`transition hover:bg-slate-800/40 ${
                        isSelected ? 'bg-indigo-950/20' : ''
                      }`}
                    >
                      <td className="px-4 py-4">
                        <button
                          onClick={() => toggleSelect(dev.id)}
                          className="text-slate-400 hover:text-white"
                        >
                          {isSelected ? (
                            <CheckSquare className="h-4 w-4 text-indigo-400" />
                          ) : (
                            <Square className="h-4 w-4" />
                          )}
                        </button>
                      </td>

                      <td className="px-4 py-4">
                        <div className="flex items-start gap-3">
                          <div
                            className={`mt-0.5 flex h-9 w-9 shrink-0 items-center justify-center rounded-lg border ${
                              isBlocked
                                ? 'border-rose-500/30 bg-rose-500/10 text-rose-400'
                                : isTurnDisplay
                                ? 'border-amber-500/30 bg-amber-500/10 text-amber-400'
                                : 'border-sky-500/30 bg-sky-500/10 text-sky-400'
                            }`}
                          >
                            {isBlocked ? (
                              <ShieldBan className="h-4 w-4" />
                            ) : isTurnDisplay ? (
                              <Tv className="h-4 w-4" />
                            ) : (
                              <ScanBarcode className="h-4 w-4" />
                            )}
                          </div>
                          <div>
                            <div className="flex flex-wrap items-center gap-2">
                              <span className="font-semibold text-slate-100">{dev.name}</span>
                              {isBlocked ? (
                                <span className="rounded-full border border-rose-500/30 bg-rose-500/15 px-2 py-0.5 text-[11px] font-medium text-rose-300">
                                  Bloqueado
                                </span>
                              ) : (
                                <span
                                  className={`inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[11px] font-medium ${
                                    dev.is_online
                                      ? 'bg-emerald-500/15 text-emerald-300 border border-emerald-500/30'
                                      : 'bg-slate-800 text-slate-400 border border-slate-700'
                                  }`}
                                >
                                  <span
                                    className={`h-1.5 w-1.5 rounded-full ${
                                      dev.is_online
                                        ? 'bg-emerald-400 animate-pulse'
                                        : 'bg-slate-500'
                                    }`}
                                  />
                                  {dev.is_online ? 'Online' : 'Offline'}
                                </span>
                              )}

                              {dev.has_token && !isBlocked && (
                                <span
                                  title="Token criptográfico vinculado a este navegador"
                                  className="inline-flex items-center gap-1 text-[11px] text-emerald-400/80"
                                >
                                  <ShieldCheck className="h-3.5 w-3.5" />
                                </span>
                              )}
                            </div>
                            <div className="mt-0.5 flex flex-wrap items-center gap-x-2 text-xs text-slate-400">
                              <code className="text-slate-300">{dev.device_code}</code>
                              <span>•</span>
                              <span>IP: {dev.ip_address || 'Sin reportar'}</span>
                              {dev.user_agent && (
                                <>
                                  <span>•</span>
                                  <span>{dev.user_agent}</span>
                                </>
                              )}
                              {dev.zone && (
                                <>
                                  <span>•</span>
                                  <span className="text-indigo-300">{dev.zone}</span>
                                </>
                              )}
                            </div>
                          </div>
                        </div>
                      </td>

                      <td className="px-4 py-4">
                        {isTurnDisplay ? (
                          <div className="space-y-1.5">
                            <span className="inline-block text-xs font-medium text-amber-300">
                              Pantalla /turnos
                            </span>
                            <select
                              disabled={isBlocked}
                              value={dev.queue_department || ''}
                              onChange={(e) => handleQuickDeptChange(dev, e.target.value)}
                              className="block w-44 rounded-lg border border-slate-700 bg-slate-950 px-2.5 py-1 text-xs text-slate-200 focus:border-indigo-500 focus:outline-none disabled:opacity-50"
                            >
                              {QUEUE_DEPARTMENTS.map((d) => (
                                <option key={d.value} value={d.value}>
                                  {d.label}
                                </option>
                              ))}
                            </select>
                          </div>
                        ) : (
                          <div>
                            <span className="inline-block text-xs font-medium text-sky-300">
                              Verificador de Precio
                            </span>
                            <p className="text-[11px] text-slate-500">Publicidad en reposo</p>
                          </div>
                        )}
                      </td>

                      <td className="px-4 py-4">
                        <select
                          disabled={isBlocked}
                          value={dev.assigned_playlist_id || ''}
                          onChange={(e) => handleQuickPlaylistChange(dev, e.target.value)}
                          className="w-56 rounded-lg border border-slate-700 bg-slate-950 px-3 py-1.5 text-xs font-medium text-slate-100 focus:border-indigo-500 focus:outline-none disabled:opacity-50"
                        >
                          <option value="">— Sin Playlist asignada —</option>
                          {playlists.map((pl) => (
                            <option key={pl.id} value={pl.id}>
                              {pl.name} (v{pl.version} • {pl.items_count} ítems)
                            </option>
                          ))}
                        </select>
                      </td>

                      <td className="px-4 py-4">
                        {isBlocked ? (
                          <span className="text-xs text-rose-400">Acceso revocado</span>
                        ) : (
                          <div className="w-36 space-y-1">
                            <div className="flex items-center justify-between text-xs">
                              <span
                                className={
                                  dev.sync_status === 'synced'
                                    ? 'text-emerald-400'
                                    : dev.sync_status === 'syncing'
                                    ? 'text-amber-300'
                                    : 'text-slate-400'
                                }
                              >
                                {dev.sync_status === 'synced'
                                  ? `Sincronizado${
                                      dev.reported_playlist_version
                                        ? ` v${dev.reported_playlist_version}`
                                        : ''
                                    }`
                                  : dev.sync_status === 'syncing'
                                  ? `Descargando ${dev.sync_progress}%`
                                  : 'Pendiente'}
                              </span>
                            </div>
                            <div className="h-1.5 w-full overflow-hidden rounded-full bg-slate-800">
                              <div
                                className={`h-full transition-all duration-300 ${
                                  dev.sync_status === 'synced'
                                    ? 'bg-emerald-500'
                                    : dev.sync_status === 'syncing'
                                    ? 'bg-amber-400'
                                    : 'bg-slate-600'
                                }`}
                                style={{
                                  width: `${
                                    dev.sync_status === 'synced' ? 100 : dev.sync_progress || 15
                                  }%`,
                                }}
                              />
                            </div>
                            <p className="text-[11px] text-slate-500">
                              Visto: {formatRelativeTime(dev.last_seen)}
                            </p>
                          </div>
                        )}
                      </td>

                      <td className="px-4 py-4">
                        <div className="flex items-center justify-end gap-1.5">
                          {isBlocked ? (
                            <button
                              onClick={() => handleApproveDevice(dev)}
                              className="inline-flex items-center gap-1 rounded-lg bg-emerald-600 px-3 py-1.5 text-xs font-semibold text-white hover:bg-emerald-500"
                            >
                              <Check className="h-3.5 w-3.5" /> Desbloquear
                            </button>
                          ) : (
                            <>
                              <button
                                onClick={() => handleToggleAudio(dev)}
                                title={
                                  dev.audio_enabled
                                    ? 'Audio activado (clic para silenciar)'
                                    : 'Silenciado (clic para activar audio)'
                                }
                                className={`rounded-lg p-2 transition ${
                                  dev.audio_enabled
                                    ? 'bg-indigo-500/20 text-indigo-300 hover:bg-indigo-500/30'
                                    : 'bg-slate-800 text-slate-400 hover:text-slate-200'
                                }`}
                              >
                                {dev.audio_enabled ? (
                                  <Volume2 className="h-4 w-4" />
                                ) : (
                                  <VolumeX className="h-4 w-4" />
                                )}
                              </button>

                              <button
                                onClick={() => handleForceSync(dev)}
                                title="Sincronizar Playlist ahora"
                                className="rounded-lg bg-slate-800 p-2 text-slate-300 hover:bg-indigo-600 hover:text-white transition"
                              >
                                <RefreshCw className="h-4 w-4" />
                              </button>

                              <button
                                onClick={() => handleForceReload(dev)}
                                title="Forzar recarga remota"
                                className="rounded-lg bg-slate-800 p-2 text-slate-300 hover:bg-amber-600 hover:text-white transition"
                              >
                                <RotateCcw className="h-4 w-4" />
                              </button>

                              <button
                                onClick={() => openEditModal(dev)}
                                title="Editar pantalla / Seguridad"
                                className="rounded-lg bg-slate-800 p-2 text-slate-300 hover:bg-slate-700 hover:text-white transition"
                              >
                                <Edit3 className="h-4 w-4" />
                              </button>

                              <button
                                onClick={() => handleBlockDevice(dev)}
                                title="Revocar autorización (Bloquear)"
                                className="rounded-lg bg-slate-800 p-2 text-slate-400 hover:bg-amber-600 hover:text-white transition"
                              >
                                <Ban className="h-4 w-4" />
                              </button>
                            </>
                          )}

                          <button
                            onClick={() => handleDelete(dev)}
                            title="Eliminar definitivamente"
                            className="rounded-lg bg-slate-800 p-2 text-slate-400 hover:bg-rose-600 hover:text-white transition"
                          >
                            <Trash2 className="h-4 w-4" />
                          </button>
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* Modal Crear / Editar Pantalla */}
      {showModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 p-4 backdrop-blur-xs">
          <div className="w-full max-w-lg rounded-2xl border border-slate-800 bg-slate-900 p-6 shadow-2xl">
            <div className="flex items-center justify-between border-b border-slate-800 pb-3">
              <h3 className="text-lg font-semibold text-white">
                {editingDevice ? 'Configurar Pantalla' : 'Pre-registrar Pantalla Autorizada'}
              </h3>
              <button
                onClick={() => setShowModal(false)}
                className="text-slate-400 hover:text-white"
              >
                <X className="h-5 w-5" />
              </button>
            </div>

            <form onSubmit={handleSaveDevice} className="mt-4 space-y-4">
              <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                <div>
                  <label className="block text-xs font-medium text-slate-400 mb-1">
                    Nombre descriptivo *
                  </label>
                  <input
                    required
                    value={form.name}
                    onChange={(e) => setForm({ ...form, name: e.target.value })}
                    placeholder="Ej: Verificador Pasillo Licores"
                    className="w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-sm text-white focus:border-indigo-500 focus:outline-none"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-400 mb-1">
                    Código Único (device_code) *
                  </label>
                  <input
                    required
                    value={form.device_code}
                    onChange={(e) => setForm({ ...form, device_code: e.target.value })}
                    placeholder="Ej: VERIF-LICORES-01"
                    className="w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-sm text-white focus:border-indigo-500 focus:outline-none"
                  />
                </div>
              </div>

              <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                <div>
                  <label className="block text-xs font-medium text-slate-400 mb-1">
                    Dirección IP (opcional)
                  </label>
                  <input
                    value={form.ip_address}
                    onChange={(e) => setForm({ ...form, ip_address: e.target.value })}
                    placeholder="Ej: 192.168.15.110"
                    className="w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-sm text-white focus:border-indigo-500 focus:outline-none"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-400 mb-1">
                    Zona / Pasillo
                  </label>
                  <input
                    value={form.zone}
                    onChange={(e) => setForm({ ...form, zone: e.target.value })}
                    placeholder="Ej: Carnicería, Entrada..."
                    className="w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-sm text-white focus:border-indigo-500 focus:outline-none"
                  />
                </div>
              </div>

              <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                <div>
                  <label className="block text-xs font-medium text-slate-400 mb-1">
                    Tipo de Dispositivo
                  </label>
                  <select
                    value={form.device_type}
                    onChange={(e) => setForm({ ...form, device_type: e.target.value })}
                    className="w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-sm text-white focus:border-indigo-500 focus:outline-none"
                  >
                    <option value="price_checker">Verificador de Precio (/)</option>
                    <option value="turn_display">Pantalla de Turnos (/turnos)</option>
                  </select>
                </div>

                {form.device_type === 'turn_display' ? (
                  <div>
                    <label className="block text-xs font-medium text-slate-400 mb-1">
                      Departamento de Cola
                    </label>
                    <select
                      value={form.queue_department}
                      onChange={(e) => setForm({ ...form, queue_department: e.target.value })}
                      className="w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-sm text-white focus:border-indigo-500 focus:outline-none"
                    >
                      {QUEUE_DEPARTMENTS.map((d) => (
                        <option key={d.value} value={d.value}>
                          {d.label}
                        </option>
                      ))}
                    </select>
                  </div>
                ) : (
                  <div>
                    <label className="block text-xs font-medium text-slate-400 mb-1">
                      Playlist Publicitaria
                    </label>
                    <select
                      value={form.assigned_playlist_id}
                      onChange={(e) => setForm({ ...form, assigned_playlist_id: e.target.value })}
                      className="w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-sm text-white focus:border-indigo-500 focus:outline-none"
                    >
                      <option value="">— Sin asignar —</option>
                      {playlists.map((pl) => (
                        <option key={pl.id} value={pl.id}>
                          {pl.name}
                        </option>
                      ))}
                    </select>
                  </div>
                )}
              </div>

              {form.device_type === 'turn_display' && (
                <div>
                  <label className="block text-xs font-medium text-slate-400 mb-1">
                    Playlist Publicitaria (70% izquierdo de la pantalla)
                  </label>
                  <select
                    value={form.assigned_playlist_id}
                    onChange={(e) => setForm({ ...form, assigned_playlist_id: e.target.value })}
                    className="w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-sm text-white focus:border-indigo-500 focus:outline-none"
                  >
                    <option value="">— Sin asignar —</option>
                    {playlists.map((pl) => (
                      <option key={pl.id} value={pl.id}>
                        {pl.name}
                      </option>
                    ))}
                  </select>
                </div>
              )}

              <label className="flex items-center gap-2.5 pt-1 text-sm text-slate-300 cursor-pointer">
                <input
                  type="checkbox"
                  checked={form.audio_enabled}
                  onChange={(e) => setForm({ ...form, audio_enabled: e.target.checked })}
                  className="h-4 w-4 rounded border-slate-700 bg-slate-950 text-indigo-600"
                />
                Habilitar reproducción con audio en videos publicitarios
              </label>

              {editingDevice?.has_token && (
                <div className="flex items-center justify-between rounded-xl border border-slate-800 bg-slate-950/70 p-3 text-xs">
                  <div className="flex items-center gap-2 text-emerald-300">
                    <KeyRound className="h-4 w-4" />
                    <span>Navegador vinculado con token único</span>
                  </div>
                  <button
                    type="button"
                    onClick={() => handleResetToken(editingDevice)}
                    className="rounded-lg border border-amber-500/30 bg-amber-500/10 px-2.5 py-1 text-amber-300 hover:bg-amber-500/20"
                  >
                    Desvincular Token
                  </button>
                </div>
              )}

              <div className="flex justify-end gap-2.5 border-t border-slate-800 pt-4">
                <button
                  type="button"
                  onClick={() => setShowModal(false)}
                  className="rounded-lg border border-slate-700 px-4 py-2 text-sm text-slate-300 hover:bg-slate-800"
                >
                  Cancelar
                </button>
                <button
                  type="submit"
                  disabled={saving}
                  className="rounded-lg bg-indigo-600 px-4 py-2 text-sm font-semibold text-white hover:bg-indigo-500 disabled:opacity-50"
                >
                  {saving ? 'Guardando...' : 'Guardar Pantalla'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}
