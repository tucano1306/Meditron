'use client'

import { useState } from 'react'
import { Camera, Check, ExternalLink, Loader2, Trash2, TriangleAlert } from 'lucide-react'
import { FUEL_LIMITS, fuelAddsUp, type FuelExpense } from '@/lib/fuel'
import { fillInstant } from '@/lib/fuel-tanks'
import { vehicleAt, vehicleName, type VehicleList } from '@/lib/vehicle'
import { formatCurrency, getFloridaDateString } from '@/lib/utils'
import { BottomSheet } from '../ui/BottomSheet'
import { TimeField } from '../TimeField'
import { useFetchData } from '../payment/data'
import { FUEL_BUTTON, FUEL_COLOR } from './theme'
import {
  ErrorBox, ghostButton, inputClass, labelClass, Notice, parseAmount, PhotoPicker, primaryButton, Reading, Segmented, sendImages, sendJson,
} from '../fare/shared'
import { compressImage } from '@/lib/image-client'
import { levelFits, TankLevelField } from './TankLevelField'
import { putTankGallons, tankGallonsOf, TankOverflow } from './TankGallons'
import { AutoSaveBar } from '../ui/AutoSaveBar'
import { usePublishExit, useSaveOnExit } from '@/hooks/useSaveOnExit'
import { changedParts, savedMessage, type ChangeField } from '@/lib/auto-save'

// Un ticket de gasolina: escanearlo (la IA lee la fecha, galones, precio y
// total), escribirlo a mano o corregirlo y borrarlo.

interface FuelReading {
  date: string | null
  time: string | null
  station: string | null
  gallons: number | null
  pricePerGallon: number | null
  total: number | null
  fuelType: string | null
}

interface Draft {
  date: string
  time: string
  station: string
  gallons: string
  pricePerGallon: string
  total: string
  fuelType: string
  /** Se llenó el tanque (así se reparte entre los trabajos desde el llenado anterior) */
  fullTank: boolean
  /** A medias: hasta dónde quedó la aguja (null si no se sabe) */
  tankLevel: number | null
  note: string
}

const FUEL_TYPES = ['Regular', 'Plus', 'Premium', 'Diesel']

const TANK_OPTIONS = [
  { value: 'full', label: 'Llené el tanque' },
  { value: 'partial', label: 'Solo una parte' },
] as const

const str = (value: number | string | null | undefined) => (value === null || value === undefined ? '' : String(value))

function draftOf(expense?: FuelExpense | null, reading?: FuelReading | null): Draft {
  const source = expense ?? reading
  return {
    date: source?.date ?? getFloridaDateString(),
    time: source?.time ?? '',
    station: source?.station ?? '',
    gallons: str(source?.gallons),
    pricePerGallon: str(source?.pricePerGallon),
    total: str(source?.total),
    fuelType: source?.fuelType ?? '',
    fullTank: expense?.fullTank ?? true,
    tankLevel: expense?.tankLevel ?? null,
    note: expense?.note ?? '',
  }
}

function bodyOf(draft: Draft) {
  return {
    date: draft.date,
    time: draft.time || null,
    station: draft.station,
    gallons: parseAmount(draft.gallons),
    pricePerGallon: parseAmount(draft.pricePerGallon),
    total: parseAmount(draft.total),
    fuelType: draft.fuelType,
    fullTank: draft.fullTank,
    tankLevel: draft.fullTank ? null : draft.tankLevel,
    note: draft.note,
  }
}

const FUEL_CHANGE_FIELDS: readonly ChangeField<ReturnType<typeof bodyOf>>[] = [
  ['total', 'total'],
  ['gallons', 'galones'],
  ['pricePerGallon', 'precio por galón'],
  [['fullTank', 'tankLevel'], 'tanque'],
  ['date', 'día'],
  ['time', 'hora'],
  ['station', 'estación'],
  ['fuelType', 'tipo'],
  ['note', 'nota'],
]

/** Lo que se manda al cerrar un ticket editado */
interface FuelPatch {
  readonly id: string
  readonly body: ReturnType<typeof bodyOf> & { readonly vehicleId?: string }
  /** Tamaño del tanque escrito aquí (se guarda antes que el ticket) */
  readonly capacity: number | null
  readonly capacityVehicleId: string | null
}

export type FuelSheetMode ={ kind: 'scan' } | { kind: 'manual' } | { kind: 'edit'; expense: FuelExpense }

interface FuelSheetProps {
  readonly mode: FuelSheetMode
  readonly onClose: () => void
  readonly onSaved: (message: string) => void
}

export function FuelSheet({ mode, onClose, onSaved }: FuelSheetProps) {
  const editing = mode.kind === 'edit' ? mode.expense : null
  const [step, setStep] = useState<'pick' | 'reading' | 'form'>(mode.kind === 'scan' ? 'pick' : 'form')
  const [receipt, setReceipt] = useState<File | null>(null)
  const [draft, setDraft] = useState<Draft>(() => draftOf(editing))
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState<'save' | 'delete' | null>(null)
  const [confirmDelete, setConfirmDelete] = useState(false)
  const set = (patch: Partial<Draft>) => setDraft(d => ({ ...d, ...patch }))

  const total = parseAmount(draft.total)
  const gallons = parseAmount(draft.gallons)
  const price = parseAmount(draft.pricePerGallon)
  const addsUp = total !== null ? fuelAddsUp({ gallons, pricePerGallon: price, total }) : null
  // Un total en dólares cerrados ($15, $60) casi siempre es un pago adelantado: la bomba corta antes de llenar
  const roundTotal = total !== null && total > 0 && Number.isInteger(total)

  // El vehículo al que se le echó: el que eligió o, si no, el que estaba en uso a esa hora
  const fleet = useFetchData<VehicleList>('/api/vehicles').data
  const [pickedVehicle, setPickedVehicle] = useState<string | null>(editing?.vehicleId ?? null)
  const vehicleId = pickedVehicle ?? (fleet ? vehicleAt(fleet.uses, fillInstant(draft.date, draft.time || null)) : null)
  const vehicle = fleet?.vehicles.find(v => v.id === vehicleId) ?? null
  const vehicleChoices = fleet?.vehicles.filter(v => !v.archived || v.id === vehicleId) ?? []
  // El tamaño de su tanque (para la aguja); si no está guardado, se escribe aquí y se guarda con el ticket
  const capacitySaved = !fleet || (vehicle !== null && vehicle.tankGallons !== null)
  const [capacityText, setCapacityText] = useState('')
  const capacity = vehicle?.tankGallons ?? tankGallonsOf(capacityText)
  // Galones que entraron: los del ticket o total ÷ precio
  const bought = gallons !== null && gallons > 0 ? gallons : (total !== null && price !== null && price > 0 ? Math.round((total / price) * 1000) / 1000 : null)
  const level = draft.fullTank ? null : draft.tankLevel
  let levelProblem: string | null = null
  if (level !== null && capacity === null) levelProblem = 'Escribe cuántos galones le caben al tanque.'
  else if (level !== null && bought === null) levelProblem = 'Para usar la aguja, escribe los galones (o el precio por galón).'
  else if (level !== null && !levelFits(level, capacity, bought)) levelProblem = 'La aguja no puede quedar más abajo de lo que echaste: revisa la aguja o los galones.'

  const canSave = total !== null && total > 0 && total <= FUEL_LIMITS.total && Boolean(draft.date) && levelProblem === null && busy === null

  // Corregir un ticket no tiene botón Guardar: se guarda al cerrar
  const [initial] = useState(draft)
  const newCapacity = !capacitySaved ? tankGallonsOf(capacityText) : null
  const changes = editing
    ? [
        ...changedParts(bodyOf(initial), bodyOf(draft), FUEL_CHANGE_FIELDS),
        ...(pickedVehicle !== null && pickedVehicle !== (editing.vehicleId ?? null) ? ['vehículo'] : []),
        ...(newCapacity !== null ? ['tamaño del tanque'] : []),
      ]
    : []
  let blocked: string | null = levelProblem
  if (total === null || total <= 0 || total > FUEL_LIMITS.total) blocked = 'Escribe el total pagado'
  else if (!draft.date) blocked = 'Revisa el día'
  const editExit = useSaveOnExit<FuelPatch, string>({
    save: async (patch, parts) => {
      // El tamaño del tanque escrito aquí se guarda primero (lo usa la aguja)
      if (patch.capacity !== null) {
        const saved = await putTankGallons(patch.capacity, patch.capacityVehicleId)
        if (!saved.ok) throw new Error(saved.error)
      }
      const result = await sendJson<FuelExpense>(`/api/fuel/${patch.id}`, 'PATCH', patch.body)
      if (!result.ok) throw new Error(result.error)
      return savedMessage(parts)
    },
    onHide: patch => {
      fetch(`/api/fuel/${patch.id}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(patch.body),
        keepalive: true,
      }).catch(() => { /* al volver se guarda al cerrar */ })
    },
  })
  usePublishExit(editing ? editExit.exitRef : undefined, {
    changes,
    blocked,
    draft: {
      id: editing?.id ?? '',
      body: { ...bodyOf(draft), ...(vehicle ? { vehicleId: vehicle.id } : {}) },
      capacity: newCapacity,
      capacityVehicleId: vehicle?.id ?? null,
    },
  })
  const close = () => {
    if (!editing) { onClose(); return }
    void editExit.leave(message => (message ? onSaved(message) : onClose()))
  }

  const read = async (files: File[]) => {
    const file = files[0]
    if (!file) return
    setStep('reading')
    setError(null)
    // La foto se prepara una vez (reducida a JPEG): se lee y se guarda esa
    let photo: File
    try {
      const { blob } = await compressImage(file)
      photo = new File([blob], 'ticket.jpg', { type: blob.type || 'image/jpeg' })
    } catch (e) {
      // No se pudo abrir la foto: se sigue a mano y se guarda sin ella
      setReceipt(null)
      setError(e instanceof Error ? e.message : 'No se pudo abrir la foto')
      setDraft(draftOf())
      setStep('form')
      return
    }
    setReceipt(photo)
    const result = await sendImages<FuelReading>('/api/fuel/read', 'receipt', [photo], {})
    if (!result.ok) {
      // Se puede seguir a mano con la foto guardada
      setError(result.error)
      setDraft(draftOf())
    } else {
      setDraft(draftOf(null, result.data))
    }
    setStep('form')
  }

  const save = async () => {
    if (!canSave) return
    setBusy('save')
    setError(null)
    // El tamaño del tanque escrito aquí se guarda primero (lo usa la aguja); sin vehículos, registra el primero
    const newCapacity = !capacitySaved ? tankGallonsOf(capacityText) : null
    if (newCapacity !== null) {
      const saved = await putTankGallons(newCapacity, vehicle?.id ?? null)
      if (!saved.ok) {
        setBusy(null)
        setError(saved.error)
        return
      }
    }
    // Sin vehículo elegido (no tiene ninguno), el servidor pone el que esté en uso a esa hora
    const body = { ...bodyOf(draft), ...(vehicle ? { vehicleId: vehicle.id } : {}) }
    let result: { ok: true } | { ok: false; error: string }
    if (editing) {
      result = await sendJson<FuelExpense>(`/api/fuel/${editing.id}`, 'PATCH', body)
    } else {
      try {
        const form = new FormData()
        form.append('data', JSON.stringify(body))
        if (receipt) form.append('receipt', receipt, 'ticket.jpg')
        const res = await fetch('/api/fuel', { method: 'POST', body: form })
        const json = await res.json().catch(() => null) as { success?: boolean; error?: string } | null
        result = json?.success ? { ok: true as const } : { ok: false as const, error: json?.error || 'No se pudo guardar el ticket' }
      } catch {
        result = { ok: false as const, error: 'Error de conexión' }
      }
    }
    setBusy(null)
    if (!result.ok) {
      setError(result.error)
      return
    }
    onSaved(editing ? 'Ticket actualizado' : `Gasolina guardada · ${formatCurrency(total ?? 0)}`)
  }

  const remove = async () => {
    if (!editing) return
    setBusy('delete')
    const result = await sendJson(`/api/fuel/${editing.id}`, 'DELETE')
    setBusy(null)
    if (!result.ok) {
      setError(result.error)
      setConfirmDelete(false)
      return
    }
    onSaved('Ticket borrado')
  }

  const editFooter = editing ? (
    <AutoSaveBar
      changes={changes}
      saving={editExit.saving}
      blocked={blocked}
      problem={editExit.problem}
      onDiscard={() => editExit.discard(onClose)}
      onKeepEditing={editExit.dismiss}
    />
  ) : null
  const footer = step === 'form' ? editFooter ?? (
    <>
      <button type="button" onClick={onClose} disabled={busy !== null} className={ghostButton}>Cancelar</button>
      <button type="button" onClick={save} disabled={!canSave} className={`${primaryButton} ${FUEL_BUTTON}`}>
        {busy === 'save' ? <Loader2 className="h-4 w-4 animate-spin" /> : <Check className="h-4 w-4" />}
        {busy === 'save' ? 'Guardando…' : 'Guardar'}
      </button>
    </>
  ) : undefined

  return (
    <BottomSheet
      title={editing ? 'Ticket de gasolina' : mode.kind === 'scan' ? 'Escanear ticket' : 'Agregar gasolina'}
      subtitle={editing?.station ?? undefined}
      onClose={close}
      footer={footer}
      locked={busy !== null || step === 'reading' || editExit.saving}
    >
      {step === 'pick' && (
        <div className="space-y-4">
          <p className="text-[13px] text-ink-2">Toma una foto del ticket. La app lee la fecha, los galones, el precio y el total.</p>
          <PhotoPicker camera files={[]} max={1} title="Tomar foto del ticket" hint="Apunta al ticket y toca el botón" icon={<Camera className="h-5 w-5" />} onChange={read} />
          <button type="button" onClick={() => setStep('form')} className="w-full rounded-xl py-2.5 text-[13px] font-semibold text-ink-2 hover:bg-ink/[0.05]">
            Escribirlo a mano
          </button>
        </div>
      )}

      {step === 'reading' && <Reading text="Leyendo el ticket…" />}

      {step === 'form' && (
        <div className="space-y-4">
          {error && <ErrorBox text={error} />}

          <label className={labelClass}>
            Total pagado
            <div className="relative">
              <span className="pointer-events-none absolute left-3 top-1/2 mt-0.5 -translate-y-1/2 text-ink-3">$</span>
              <input type="number" inputMode="decimal" step="0.01" min="0" value={draft.total} onChange={e => set({ total: e.target.value })} placeholder="0.00" className={`${inputClass} pl-7 text-[22px] font-bold tabular-nums`} style={{ fontSize: '22px' }} autoFocus={mode.kind === 'manual'} />
            </div>
          </label>

          <div className="grid grid-cols-2 gap-3">
            <label className={labelClass}>
              Galones
              <input type="number" inputMode="decimal" step="0.001" min="0" value={draft.gallons} onChange={e => set({ gallons: e.target.value })} placeholder="0.000" className={`${inputClass} tabular-nums`} style={{ fontSize: '16px' }} />
            </label>
            <label className={labelClass}>
              Precio por galón
              <div className="relative">
                <span className="pointer-events-none absolute left-3 top-1/2 mt-0.5 -translate-y-1/2 text-ink-3">$</span>
                <input type="number" inputMode="decimal" step="0.001" min="0" value={draft.pricePerGallon} onChange={e => set({ pricePerGallon: e.target.value })} placeholder="0.000" className={`${inputClass} pl-7 tabular-nums`} style={{ fontSize: '16px' }} />
              </div>
            </label>
          </div>
          {addsUp === false && gallons !== null && price !== null && (
            <Notice tone="warn" icon={<TriangleAlert className="h-4 w-4" />}>
              {gallons} gal × ${price} = {formatCurrency(gallons * price)}, no coincide con el total. Revisa el ticket.
            </Notice>
          )}
          <TankOverflow capacity={vehicle?.tankGallons ?? null} gallons={bought} />

          {/* Con varios vehículos: a cuál se le echó (cada uno lleva sus tanques) */}
          {vehicleChoices.length > 1 && (
            <div>
              <div className={labelClass}>Vehículo</div>
              <div className="mt-1.5 flex flex-wrap gap-1.5" role="radiogroup" aria-label="Vehículo">
                {vehicleChoices.map(choice => {
                  const active = choice.id === vehicleId
                  return (
                    <button key={choice.id} type="button" role="radio" aria-checked={active} onClick={() => setPickedVehicle(choice.id)} className={`rounded-full px-3 py-1.5 text-[12px] font-semibold transition-colors touch-manipulation ${active ? 'bg-brand-gradient text-white' : 'bg-ink/[0.06] text-ink hover:bg-ink/[0.12]'}`}>
                      {vehicleName(choice) ?? 'Sin nombre'}{choice.plate ? ` · ${choice.plate}` : ''}
                    </button>
                  )
                })}
              </div>
            </div>
          )}

          <div className="space-y-1.5">
            <Segmented
              label="¿Llenaste el tanque?"
              value={draft.fullTank ? 'full' : 'partial'}
              options={TANK_OPTIONS}
              onChange={value => set({ fullTank: value === 'full' })}
            />
            {draft.fullTank && roundTotal && (
              <Notice tone="warn" icon={<TriangleAlert className="h-4 w-4" />}>
                ¿Seguro que se llenó? Un total redondo ({formatCurrency(total ?? 0)}) suele ser un pago por adelantado que corta antes de llenar. Si no se llenó, elige «Solo una parte».
              </Notice>
            )}
            {draft.fullTank ? (
              <p className="text-[12px] text-ink-2">Con el tanque lleno, la app sabe exacto lo que gastaste desde la vez anterior y lo reparte entre esos trabajos.</p>
            ) : (
              <TankLevelField
                level={draft.tankLevel}
                onChange={tankLevel => set({ tankLevel })}
                capacity={capacity}
                capacityText={capacityText}
                onCapacityText={setCapacityText}
                gallons={bought}
                capacitySaved={capacitySaved}
              />
            )}
            {levelProblem && <p className="text-[12px] font-medium text-red-600">{levelProblem}</p>}
          </div>

          <div className="grid grid-cols-2 gap-3">
            <label className={labelClass}>
              Día
              <input type="date" value={draft.date} max={getFloridaDateString()} onChange={e => set({ date: e.target.value })} className={inputClass} style={{ fontSize: '16px' }} />
            </label>
            <div className={labelClass}>
              Hora <span className="font-normal text-ink-3">(opcional)</span>
              <TimeField value={draft.time} onChange={time => set({ time })} title="¿A qué hora echaste gasolina?" accent={FUEL_COLOR} className={inputClass} />
            </div>
          </div>
          {draft.fullTank && !draft.time && (
            <p className="-mt-2 text-[12px] text-ink-3">Con la hora, la app sabe qué trabajos de ese día fueron antes y después de llenar.</p>
          )}

          <label className={labelClass}>
            Estación <span className="font-normal text-ink-3">(opcional)</span>
            <input value={draft.station} maxLength={FUEL_LIMITS.station} onChange={e => set({ station: e.target.value })} placeholder="Ej: Shell, Miami" className={inputClass} style={{ fontSize: '16px' }} />
          </label>

          <div>
            <div className={labelClass}>Tipo <span className="font-normal text-ink-3">(opcional)</span></div>
            <div className="mt-1.5 flex flex-wrap gap-1.5">
              {FUEL_TYPES.map(type => {
                const active = draft.fuelType.toLowerCase() === type.toLowerCase()
                return (
                  <button key={type} type="button" onClick={() => set({ fuelType: active ? '' : type })} className={`rounded-full px-3 py-1.5 text-[12px] font-semibold transition-colors touch-manipulation ${active ? 'bg-brand-gradient text-white' : 'bg-ink/[0.06] text-ink hover:bg-ink/[0.12]'}`}>
                    {type}
                  </button>
                )
              })}
              {draft.fuelType && !FUEL_TYPES.some(t => t.toLowerCase() === draft.fuelType.toLowerCase()) && (
                <span className="rounded-full bg-brand-gradient px-3 py-1.5 text-[12px] font-semibold text-white">{draft.fuelType}</span>
              )}
            </div>
          </div>

          <label className={labelClass}>
            Nota <span className="font-normal text-ink-3">(opcional)</span>
            <input value={draft.note} maxLength={FUEL_LIMITS.note} onChange={e => set({ note: e.target.value })} placeholder="Ej: viaje a Orlando" className={inputClass} style={{ fontSize: '16px' }} />
          </label>

          {receipt && !editing && <p className="text-[12px] text-ink-2">Se guarda con la foto del ticket.</p>}
          {editing?.hasReceipt && (
            <a href={`/api/fuel/${editing.id}/receipt`} target="_blank" rel="noopener noreferrer" className="flex items-center gap-1.5 text-[13px] font-semibold text-brand">
              <ExternalLink className="h-4 w-4" /> Ver la foto del ticket
            </a>
          )}

          {editing && (confirmDelete ? (
            <div className="space-y-2 rounded-xl border border-red-200 bg-red-50 p-3">
              <p className="text-[13px] text-red-800">¿Borrar este ticket de {formatCurrency(editing.total)}? No se puede deshacer.</p>
              <div className="flex gap-2">
                <button type="button" onClick={remove} disabled={busy !== null} className="flex-1 rounded-lg bg-red-600 py-2.5 text-[14px] font-semibold text-white hover:bg-red-700 disabled:opacity-60">
                  {busy === 'delete' ? 'Borrando…' : 'Sí, borrar'}
                </button>
                <button type="button" onClick={() => setConfirmDelete(false)} className="rounded-lg px-4 py-2.5 text-[14px] font-semibold text-ink-2 hover:bg-white">Cancelar</button>
              </div>
            </div>
          ) : (
            <button type="button" onClick={() => setConfirmDelete(true)} className="flex w-full items-center justify-center gap-2 rounded-xl py-2.5 text-[14px] font-semibold text-[#dc2626] hover:bg-[#fef2f2]">
              <Trash2 className="h-4 w-4" /> Borrar ticket
            </button>
          ))}
        </div>
      )}
    </BottomSheet>
  )
}
