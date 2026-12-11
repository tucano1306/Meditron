'use client'

import { useState } from 'react'
import { Car, Check, ChevronRight, Loader2, Plus, Trash2 } from 'lucide-react'
import { FUEL_LIMITS, gallonsLabel } from '@/lib/fuel'
import { getFloridaDateString } from '@/lib/utils'
import {
  maxVehicleYear, sinceLabel, VEHICLE_LIMITS, vehicleName, wallOf, type Vehicle, type VehicleItem, type VehicleList,
} from '@/lib/vehicle'
import { BottomSheet } from './ui/BottomSheet'
import { useFetchData } from './payment/data'
import { PAY_ACCENT } from './payment/shared'
import { TimeField } from './TimeField'
import { ErrorBox, ghostButton, inputClass, labelClass, primaryButton, Segmented, sendJson } from './fare/shared'
import { TankGallonsInput, tankGallonsOf } from './fuel/TankGallons'
import { AutoSaveBar } from './ui/AutoSaveBar'
import { usePublishExit, useSaveOnExit } from '@/hooks/useSaveOnExit'
import { changedParts, savedMessage, type ChangeField } from '@/lib/auto-save'

// Los vehículos del driver: registrar uno o varios (marca, modelo, año, chapa y
// los galones que le caben al tanque), cuál usa desde cuándo, cambiar de
// vehículo y quitar los que ya no usa. Cada vehículo lleva sus propios tanques;
// un trabajo cuenta con el que estaba en uso cuando se hizo.

type View =
  | { kind: 'list' }
  /** Registrar (vehicle null) o corregir uno */
  | { kind: 'form'; vehicle: VehicleItem | null }
  /** Empezar a usar otro */
  | { kind: 'use'; vehicle: VehicleItem }
  /** Corregir desde cuándo se usa el que está en uso */
  | { kind: 'since'; vehicle: VehicleItem }

interface Since {
  date: string
  time: string
}

const nowSince = (): Since => wallOf(Date.now())

const nameOf = (vehicle: Vehicle) => vehicleName(vehicle) ?? 'Vehículo sin nombre'

/** "ABC1234 · tanque de 28 gal" */
const detailOf = (vehicle: VehicleItem) => [vehicle.plate, vehicle.tankGallons ? `tanque de ${gallonsLabel(vehicle.tankGallons)}` : 'falta el tanque'].filter(Boolean).join(' · ')

interface VehiclesSheetProps {
  readonly onClose: () => void
  /** Se guardó algo: el aviso para mostrar */
  readonly onChanged: (message: string) => void
}

export function VehiclesSheet({ onClose, onChanged }: VehiclesSheetProps) {
  const { data } = useFetchData<VehicleList>('/api/vehicles')
  const [saved, setSaved] = useState<VehicleList | null>(null)
  const [view, setView] = useState<View | null>(null)
  const list = saved ?? data

  if (!list) {
    return (
      <BottomSheet title="Tus vehículos" onClose={onClose}>
        <div className="h-48 animate-pulse rounded-xl bg-ink/[0.05]" />
      </BottomSheet>
    )
  }

  // Sin vehículos se empieza registrando el primero
  const shown: View = view ?? (list.vehicles.length === 0 ? { kind: 'form', vehicle: null } : { kind: 'list' })
  const toList = list.vehicles.length > 0 ? () => setView({ kind: 'list' }) : undefined
  const done = (next: VehicleList, message: string) => {
    onChanged(message)
    // El primer vehículo: listo; si no, se vuelve a la lista
    if (list.vehicles.length === 0) onClose()
    else {
      setSaved(next)
      setView({ kind: 'list' })
    }
  }

  if (shown.kind === 'form') return <VehicleForm list={list} vehicle={shown.vehicle} onClose={onClose} onBack={toList} onDone={done} />
  if (shown.kind === 'use' || shown.kind === 'since') return <SinceForm list={list} view={shown} onClose={onClose} onBack={() => setView({ kind: 'list' })} onDone={done} />
  return <VehicleListView list={list} onClose={onClose} onOpen={setView} />
}

function VehicleListView({ list, onClose, onOpen }: { readonly list: VehicleList; readonly onClose: () => void; readonly onOpen: (view: View) => void }) {
  const active = list.vehicles.filter(v => !v.archived)
  const archived = list.vehicles.filter(v => v.archived)

  const row = (vehicle: VehicleItem) => {
    const current = vehicle.id === list.currentId
    return (
      <div key={vehicle.id} className="flex items-center gap-3 py-3">
        <button type="button" onClick={() => onOpen({ kind: 'form', vehicle })} className="flex min-w-0 flex-1 items-center gap-3 text-left touch-manipulation">
          <span className="flex h-9 w-9 flex-shrink-0 items-center justify-center rounded-lg" style={{ backgroundColor: current ? `${PAY_ACCENT}1a` : 'rgba(55,53,47,0.06)', color: current ? PAY_ACCENT : '#787774' }}>
            <Car className="h-4 w-4" />
          </span>
          <span className="min-w-0 flex-1">
            <span className="flex items-center gap-1.5">
              <span className="truncate text-[14px] font-semibold text-ink">{nameOf(vehicle)}</span>
              {current && <span className="flex-shrink-0 rounded-full bg-emerald-100 px-1.5 py-0.5 text-[10px] font-bold text-emerald-800">EN USO</span>}
            </span>
            <span className="block truncate text-[12px] tabular-nums text-ink-2">{detailOf(vehicle)}</span>
          </span>
        </button>
        {!current && (
          <button type="button" onClick={() => onOpen({ kind: 'use', vehicle })} className="flex-shrink-0 rounded-lg px-3 py-1.5 text-[12px] font-semibold text-white touch-manipulation" style={{ backgroundColor: PAY_ACCENT }}>
            Usar este
          </button>
        )}
      </div>
    )
  }

  const current = list.vehicles.find(v => v.id === list.currentId)
  // El que está en uso va arriba, con desde cuándo
  const others = active.filter(v => v.id !== list.currentId)
  const footer = (
    <>
      <button type="button" onClick={onClose} className={ghostButton}>Cerrar</button>
      {list.vehicles.length < VEHICLE_LIMITS.max && (
        <button type="button" onClick={() => onOpen({ kind: 'form', vehicle: null })} className={primaryButton} style={{ backgroundColor: PAY_ACCENT }}>
          <Plus className="h-4 w-4" /> Agregar vehículo
        </button>
      )}
    </>
  )

  return (
    <BottomSheet title="Tus vehículos" subtitle="Con los que haces los trabajos" onClose={onClose} footer={footer}>
      {current && !current.archived && (
        <div className="border-b border-ink/[0.08] pb-2">
          {row(current)}
          {list.currentSince !== null && (
            <button type="button" onClick={() => onOpen({ kind: 'since', vehicle: current })} className="flex w-full items-center justify-between gap-2 rounded-lg bg-ink/[0.04] px-3 py-2 text-left text-[12px] text-ink-2 touch-manipulation">
              <span>En uso desde el <b className="font-semibold text-ink">{sinceLabel(list.currentSince)}</b></span>
              <ChevronRight className="h-4 w-4 flex-shrink-0 text-ink-3" />
            </button>
          )}
        </div>
      )}
      <div className="divide-y divide-ink/[0.08]">{others.map(row)}</div>
      {archived.length > 0 && (
        <div className="mt-4">
          <div className="text-[11px] font-semibold uppercase tracking-wide text-ink-3">Ya no los usas</div>
          <div className="divide-y divide-ink/[0.08] opacity-80">{archived.map(row)}</div>
        </div>
      )}
      <p className="mt-3 text-[12px] text-ink-2">Cada vehículo lleva sus propios tanques. Cada trabajo cuenta con el vehículo que usabas cuando lo hiciste.</p>
    </BottomSheet>
  )
}

/** Día y hora desde cuándo se usa un vehículo */
function SinceFields({ value, onChange }: { readonly value: Since; readonly onChange: (value: Since) => void }) {
  return (
    <div className="grid grid-cols-2 gap-3">
      <label className={labelClass}>
        Desde el día
        <input type="date" value={value.date} max={getFloridaDateString()} onChange={e => onChange({ ...value, date: e.target.value })} className={inputClass} style={{ fontSize: '16px' }} />
      </label>
      <div className={labelClass}>
        A la hora <span className="font-normal text-ink-3">(opcional)</span>
        <TimeField value={value.time} onChange={time => onChange({ ...value, time })} title="¿Desde qué hora lo usas?" accent={PAY_ACCENT} className={inputClass} />
      </div>
    </div>
  )
}

const sinceBody = (since: Since) => ({ date: since.date, time: since.time || null })

interface StepProps {
  readonly list: VehicleList
  readonly onClose: () => void
  readonly onBack?: () => void
  readonly onDone: (list: VehicleList, message: string) => void
}

/** Empezar a usar otro vehículo, o corregir desde cuándo se usa el que está en uso */
function SinceForm({ list, view, onClose, onBack, onDone }: StepProps & { readonly view: Extract<View, { kind: 'use' | 'since' }> }) {
  const { vehicle } = view
  const [since, setSince] = useState<Since>(() => (view.kind === 'since' && list.currentSince !== null ? wallOf(list.currentSince) : nowSince()))
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const name = nameOf(vehicle)

  const save = async () => {
    setBusy(true)
    setError(null)
    const result = await sendJson<VehicleList>(`/api/vehicles/${vehicle.id}`, 'PATCH', { action: view.kind, since: sinceBody(since) })
    setBusy(false)
    if (!result.ok) {
      setError(result.error)
      return
    }
    onDone(result.data, view.kind === 'use' ? `Ahora usas el ${name}` : 'Fecha guardada')
  }

  // Corregir desde cuándo lo usa no tiene botón Guardar: se guarda al volver o cerrar
  const correcting = view.kind === 'since'
  const [initial] = useState(since)
  const changes = correcting && JSON.stringify(sinceBody(initial)) !== JSON.stringify(sinceBody(since)) ? ['desde cuándo lo usas'] : []
  const editExit = useSaveOnExit<Since, VehicleList>({
    save: async value => {
      const result = await sendJson<VehicleList>(`/api/vehicles/${vehicle.id}`, 'PATCH', { action: 'since', since: sinceBody(value) })
      if (!result.ok) throw new Error(result.error)
      return result.data
    },
  })
  usePublishExit(correcting ? editExit.exitRef : undefined, { changes, blocked: since.date ? null : 'Elige el día', draft: since })
  const back = onBack ?? onClose
  const leave = () => {
    void editExit.leave(saved => (saved ? onDone(saved, savedMessage(changes)) : back()))
  }

  if (correcting) {
    return (
      <BottomSheet
        title={`Desde cuándo usas el ${name}`}
        onClose={leave}
        onBack={leave}
        locked={editExit.saving}
        footer={(
          <AutoSaveBar
            changes={changes}
            saving={editExit.saving}
            blocked={since.date ? null : 'Elige el día'}
            problem={editExit.problem}
            onDiscard={() => editExit.discard(back)}
            onKeepEditing={editExit.dismiss}
          />
        )}
      >
        <div className="space-y-4">
          <p className="text-[13px] text-ink-2">
            Los trabajos desde ese momento cuentan con este vehículo y sus tanques; los de antes se quedan con el que usabas.
          </p>
          <SinceFields value={since} onChange={setSince} />
        </div>
      </BottomSheet>
    )
  }

  const footer = (
    <>
      <button type="button" onClick={onBack} disabled={busy} className={ghostButton}>Atrás</button>
      <button type="button" onClick={save} disabled={busy || !since.date} className={primaryButton} style={{ backgroundColor: PAY_ACCENT }}>
        {busy ? <Loader2 className="h-4 w-4 animate-spin" /> : <Check className="h-4 w-4" />}
        Usar este vehículo
      </button>
    </>
  )

  return (
    <BottomSheet title={`Usar el ${name}`} onClose={onClose} onBack={onBack} footer={footer} locked={busy}>
      <div className="space-y-4">
        {error && <ErrorBox text={error} />}
        <p className="text-[13px] text-ink-2">
          Los trabajos desde ese momento cuentan con este vehículo y sus tanques; los de antes se quedan con el que usabas.
        </p>
        <SinceFields value={since} onChange={setSince} />
      </div>
    </BottomSheet>
  )
}

interface Draft {
  make: string
  model: string
  year: string
  plate: string
  tankGallons: string
}

const draftOf = (vehicle: Vehicle | null): Draft => ({
  make: vehicle?.make ?? '',
  model: vehicle?.model ?? '',
  year: vehicle?.year ? String(vehicle.year) : '',
  plate: vehicle?.plate ?? '',
  tankGallons: vehicle?.tankGallons ? String(vehicle.tankGallons) : '',
})

/** Año válido, null si está vacío, o 'bad' si no es un año */
function yearOf(text: string): number | null | 'bad' {
  if (!text.trim()) return null
  const n = Number(text)
  return Number.isInteger(n) && n >= VEHICLE_LIMITS.yearMin && n <= maxVehicleYear() ? n : 'bad'
}

/** Para comparar: "2021" y " 2021" o "28" y "28.0" son lo mismo */
function comparableVehicle(draft: Draft) {
  return { ...draft, year: yearOf(draft.year), tankGallons: tankGallonsOf(draft.tankGallons) ?? draft.tankGallons }
}

const VEHICLE_CHANGE_FIELDS: readonly ChangeField<ReturnType<typeof comparableVehicle>>[] = [
  ['make', 'marca'],
  ['model', 'modelo'],
  ['year', 'año'],
  ['plate', 'chapa'],
  ['tankGallons', 'tanque'],
]

const USE_OPTIONS = [
  { value: 'now', label: 'Sí, lo uso' },
  { value: 'later', label: 'Todavía no' },
] as const

/** Registrar un vehículo o corregir sus datos; también quitar uno que ya no usa */
function VehicleForm({ list, vehicle, onClose, onBack, onDone }: StepProps & { readonly vehicle: VehicleItem | null }) {
  const [draft, setDraft] = useState<Draft>(() => draftOf(vehicle))
  // Uno nuevo cuando ya tiene otro: ¿lo usa desde ahora o lo registra para después?
  const asksUse = vehicle === null && list.vehicles.length > 0
  const [use, setUse] = useState<'now' | 'later'>('now')
  const [since, setSince] = useState<Since>(nowSince)
  const [busy, setBusy] = useState<'save' | 'remove' | null>(null)
  const [confirmDelete, setConfirmDelete] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const set = (patch: Partial<Draft>) => setDraft(d => ({ ...d, ...patch }))

  const tank = tankGallonsOf(draft.tankGallons)
  const year = yearOf(draft.year)
  const canSave = draft.make.trim() !== '' && draft.model.trim() !== '' && tank !== null && year !== 'bad' && busy === null
  const current = vehicle !== null && vehicle.id === list.currentId

  const save = async () => {
    if (!canSave) return
    setBusy('save')
    setError(null)
    const fields = { make: draft.make, model: draft.model, year, plate: draft.plate, tankGallons: tank }
    const result = vehicle
      ? await sendJson<VehicleList>(`/api/vehicles/${vehicle.id}`, 'PATCH', { action: 'edit', ...fields })
      : await sendJson<VehicleList>('/api/vehicles', 'POST', { ...fields, since: asksUse && use === 'now' ? sinceBody(since) : null })
    setBusy(null)
    if (!result.ok) {
      setError(result.error)
      return
    }
    onDone(result.data, `Vehículo guardado: ${draft.make.trim()} ${draft.model.trim()}`)
  }

  /** Ya no lo usa (con tickets) o se borra (registrado por error), o vuelve a la lista */
  const remove = async (action: 'archive' | 'restore' | 'delete') => {
    if (!vehicle) return
    setBusy('remove')
    setError(null)
    const result = action === 'delete'
      ? await sendJson<VehicleList>(`/api/vehicles/${vehicle.id}`, 'DELETE')
      : await sendJson<VehicleList>(`/api/vehicles/${vehicle.id}`, 'PATCH', { action })
    setBusy(null)
    if (!result.ok) {
      setError(result.error)
      setConfirmDelete(false)
      return
    }
    const name = nameOf(vehicle)
    onDone(result.data, action === 'delete' ? `${name} borrado` : action === 'archive' ? `${name}: ya no lo usas` : `${name} volvió a tu lista`)
  }

  // Corregir un vehículo no tiene botón Guardar: se guarda al volver o cerrar
  const [initial] = useState(draft)
  const changes = vehicle ? changedParts(comparableVehicle(initial), comparableVehicle(draft), VEHICLE_CHANGE_FIELDS) : []
  let blocked: string | null = null
  if (!draft.make.trim()) blocked = 'Escribe la marca'
  else if (!draft.model.trim()) blocked = 'Escribe el modelo'
  else if (year === 'bad') blocked = 'Revisa el año'
  else if (tank === null) blocked = 'Escribe los galones que le caben al tanque'
  const editExit = useSaveOnExit<{ id: string; fields: Record<string, unknown> }, VehicleList>({
    save: async ({ id, fields }) => {
      const result = await sendJson<VehicleList>(`/api/vehicles/${id}`, 'PATCH', { action: 'edit', ...fields })
      if (!result.ok) throw new Error(result.error)
      return result.data
    },
  })
  usePublishExit(vehicle ? editExit.exitRef : undefined, {
    changes,
    blocked,
    draft: { id: vehicle?.id ?? '', fields: { make: draft.make, model: draft.model, year: year === 'bad' ? null : year, plate: draft.plate, tankGallons: tank } },
  })
  // Desde la lista, la X y la flecha vuelven a la lista
  const back = onBack ?? onClose
  const leave = () => {
    void editExit.leave(saved => (saved ? onDone(saved, savedMessage(changes)) : back()))
  }

  const footer = vehicle ? (
    <AutoSaveBar
      changes={changes}
      saving={editExit.saving}
      blocked={blocked}
      problem={editExit.problem}
      onDiscard={() => editExit.discard(back)}
      onKeepEditing={editExit.dismiss}
    />
  ) : (
    <>
      <button type="button" onClick={onBack ?? onClose} disabled={busy !== null} className={ghostButton}>{onBack ? 'Atrás' : 'Cancelar'}</button>
      <button type="button" onClick={save} disabled={!canSave} className={primaryButton} style={{ backgroundColor: PAY_ACCENT }}>
        {busy === 'save' ? <Loader2 className="h-4 w-4 animate-spin" /> : <Check className="h-4 w-4" />}
        {busy === 'save' ? 'Guardando…' : 'Guardar'}
      </button>
    </>
  )

  let title = 'Tu vehículo'
  if (vehicle) title = nameOf(vehicle)
  else if (list.vehicles.length > 0) title = 'Otro vehículo'

  return (
    <BottomSheet
      title={title}
      subtitle={vehicle ? undefined : 'Con el que haces los trabajos'}
      onClose={vehicle ? leave : onClose}
      onBack={vehicle && onBack ? leave : onBack}
      footer={footer}
      locked={busy !== null || editExit.saving}
    >
      <div className="space-y-4">
        {error && <ErrorBox text={error} />}

        <div className="grid grid-cols-2 gap-3">
          <label className={labelClass}>
            Marca
            <input value={draft.make} maxLength={VEHICLE_LIMITS.make} onChange={e => set({ make: e.target.value })} placeholder="Ej: Chevrolet" autoComplete="off" className={inputClass} style={{ fontSize: '16px' }} />
          </label>
          <label className={labelClass}>
            Modelo
            <input value={draft.model} maxLength={VEHICLE_LIMITS.model} onChange={e => set({ model: e.target.value })} placeholder="Ej: Suburban" autoComplete="off" className={inputClass} style={{ fontSize: '16px' }} />
          </label>
        </div>

        <div className="grid grid-cols-2 gap-3">
          <label className={labelClass}>
            Año <span className="font-normal text-ink-3">(opcional)</span>
            <input type="number" inputMode="numeric" min={VEHICLE_LIMITS.yearMin} max={maxVehicleYear()} value={draft.year} onChange={e => set({ year: e.target.value })} placeholder="Ej: 2021" className={`${inputClass} tabular-nums`} style={{ fontSize: '16px' }} />
          </label>
          <label className={labelClass}>
            Chapa <span className="font-normal text-ink-3">(opcional)</span>
            <input value={draft.plate} maxLength={VEHICLE_LIMITS.plate} onChange={e => set({ plate: e.target.value.toUpperCase() })} placeholder="Ej: ABC1234" autoComplete="off" autoCapitalize="characters" className={`${inputClass} tabular-nums`} style={{ fontSize: '16px' }} />
          </label>
        </div>
        {year === 'bad' && <p className="-mt-2 text-[12px] text-red-600">El año va de {VEHICLE_LIMITS.yearMin} a {maxVehicleYear()}.</p>}

        <div className={labelClass}>
          Galones que le caben al tanque
          <span className="mb-1 block text-[12px] font-normal text-ink-2">
            Con eso, cuando no llenes el tanque, la aguja dice cuánto gastaste. Lo dice el manual o buscando «fuel tank capacity» y el modelo.
          </span>
          <TankGallonsInput value={draft.tankGallons} onChange={tankGallons => set({ tankGallons })} />
          {draft.tankGallons.trim() !== '' && tank === null && (
            <span className="mt-1 block text-[12px] font-normal text-red-600">Van de {FUEL_LIMITS.tankMin} a {FUEL_LIMITS.tankMax} galones.</span>
          )}
          {vehicle && vehicle.tickets > 0 && tank !== null && tank !== vehicle.tankGallons && (
            <span className="mt-1 block text-[12px] font-normal text-amber-800">Cambia los tanques ya anotados de este vehículo: úsalo solo para corregir el tamaño.</span>
          )}
        </div>

        {asksUse && (
          <div className="space-y-2">
            <div className={labelClass}>¿Ya lo estás usando?</div>
            <Segmented label="¿Ya lo estás usando?" value={use} options={USE_OPTIONS} onChange={setUse} />
            {use === 'now'
              ? <SinceFields value={since} onChange={setSince} />
              : <p className="text-[12px] text-ink-2">Queda en tu lista; cuando empieces a usarlo, toca «Usar este».</p>}
          </div>
        )}

        {vehicle && !current && (vehicle.archived ? (
          <button type="button" onClick={() => remove('restore')} disabled={busy !== null} className="w-full rounded-xl py-2.5 text-[14px] font-semibold text-ink hover:bg-ink/[0.05]">
            Volver a ponerlo en la lista
          </button>
        ) : vehicle.tickets > 0 ? (
          <button type="button" onClick={() => remove('archive')} disabled={busy !== null} className="w-full rounded-xl py-2.5 text-[14px] font-semibold text-ink-2 hover:bg-ink/[0.05]">
            Ya no lo uso
          </button>
        ) : confirmDelete ? (
          <div className="space-y-2 rounded-xl border border-red-200 bg-red-50 p-3">
            <p className="text-[13px] text-red-800">¿Borrar el {nameOf(vehicle)}? Los trabajos del tiempo en que lo usaste pasan al vehículo de antes.</p>
            <div className="flex gap-2">
              <button type="button" onClick={() => remove('delete')} disabled={busy !== null} className="flex-1 rounded-lg bg-red-600 py-2.5 text-[14px] font-semibold text-white hover:bg-red-700 disabled:opacity-60">
                {busy === 'remove' ? 'Borrando…' : 'Sí, borrar'}
              </button>
              <button type="button" onClick={() => setConfirmDelete(false)} className="rounded-lg px-4 py-2.5 text-[14px] font-semibold text-ink-2 hover:bg-white">Cancelar</button>
            </div>
          </div>
        ) : (
          <button type="button" onClick={() => setConfirmDelete(true)} className="flex w-full items-center justify-center gap-2 rounded-xl py-2.5 text-[14px] font-semibold text-[#dc2626] hover:bg-[#fef2f2]">
            <Trash2 className="h-4 w-4" /> Borrar vehículo
          </button>
        ))}
      </div>
    </BottomSheet>
  )
}
