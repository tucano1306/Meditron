'use client'

import { useState } from 'react'
import { Check, Loader2 } from 'lucide-react'
import { FUEL_LIMITS } from '@/lib/fuel'
import { maxVehicleYear, VEHICLE_LIMITS, type Vehicle } from '@/lib/vehicle'
import { BottomSheet } from './ui/BottomSheet'
import { useFetchData } from './payment/data'
import { PAY_ACCENT } from './payment/shared'
import { ErrorBox, ghostButton, inputClass, labelClass, primaryButton, sendJson } from './fare/shared'
import { TankGallonsInput, tankGallonsOf } from './fuel/TankGallons'

// Registrar el vehículo: marca, modelo, año, chapa y los galones que le caben al
// tanque. Con el tanque, la aguja de cada recarga a medias dice cuánto se gastó.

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

interface VehicleSheetProps {
  readonly onClose: () => void
  readonly onSaved: (vehicle: Vehicle) => void
}

export function VehicleSheet({ onClose, onSaved }: VehicleSheetProps) {
  const { data, loading } = useFetchData<Vehicle | null>('/api/vehicle')
  if (loading) {
    return (
      <BottomSheet title="Tu vehículo" onClose={onClose}>
        <div className="h-48 animate-pulse rounded-xl bg-[rgba(55,53,47,0.05)]" />
      </BottomSheet>
    )
  }
  return <VehicleForm vehicle={data} onClose={onClose} onSaved={onSaved} />
}

function VehicleForm({ vehicle, onClose, onSaved }: VehicleSheetProps & { readonly vehicle: Vehicle | null }) {
  const [draft, setDraft] = useState<Draft>(() => draftOf(vehicle))
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const set = (patch: Partial<Draft>) => setDraft(d => ({ ...d, ...patch }))

  const tank = tankGallonsOf(draft.tankGallons)
  const year = yearOf(draft.year)
  const canSave = draft.make.trim() !== '' && draft.model.trim() !== '' && tank !== null && year !== 'bad' && !busy

  const save = async () => {
    if (!canSave) return
    setBusy(true)
    setError(null)
    const result = await sendJson<Vehicle>('/api/vehicle', 'PUT', {
      make: draft.make,
      model: draft.model,
      year,
      plate: draft.plate,
      tankGallons: tank,
    })
    setBusy(false)
    if (!result.ok) {
      setError(result.error)
      return
    }
    onSaved(result.data)
  }

  const footer = (
    <>
      <button type="button" onClick={onClose} disabled={busy} className={ghostButton}>Cancelar</button>
      <button type="button" onClick={save} disabled={!canSave} className={primaryButton} style={{ backgroundColor: PAY_ACCENT }}>
        {busy ? <Loader2 className="h-4 w-4 animate-spin" /> : <Check className="h-4 w-4" />}
        {busy ? 'Guardando…' : 'Guardar'}
      </button>
    </>
  )

  return (
    <BottomSheet title="Tu vehículo" subtitle="Con el que haces los trabajos" onClose={onClose} footer={footer} locked={busy}>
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
            Año <span className="font-normal text-[#9b9a97]">(opcional)</span>
            <input type="number" inputMode="numeric" min={VEHICLE_LIMITS.yearMin} max={maxVehicleYear()} value={draft.year} onChange={e => set({ year: e.target.value })} placeholder="Ej: 2021" className={`${inputClass} tabular-nums`} style={{ fontSize: '16px' }} />
          </label>
          <label className={labelClass}>
            Chapa <span className="font-normal text-[#9b9a97]">(opcional)</span>
            <input value={draft.plate} maxLength={VEHICLE_LIMITS.plate} onChange={e => set({ plate: e.target.value.toUpperCase() })} placeholder="Ej: ABC1234" autoComplete="off" autoCapitalize="characters" className={`${inputClass} tabular-nums`} style={{ fontSize: '16px' }} />
          </label>
        </div>
        {year === 'bad' && <p className="-mt-2 text-[12px] text-red-600">El año va de {VEHICLE_LIMITS.yearMin} a {maxVehicleYear()}.</p>}

        <div className={labelClass}>
          Galones que le caben al tanque
          <span className="mb-1 block text-[12px] font-normal text-[#787774]">
            Con eso, cuando no llenes el tanque, la aguja dice cuánto gastaste. Lo dice el manual o buscando «fuel tank capacity» y el modelo.
          </span>
          <TankGallonsInput value={draft.tankGallons} onChange={tankGallons => set({ tankGallons })} />
          {draft.tankGallons.trim() !== '' && tank === null && (
            <span className="mt-1 block text-[12px] font-normal text-red-600">Van de {FUEL_LIMITS.tankMin} a {FUEL_LIMITS.tankMax} galones.</span>
          )}
        </div>
      </div>
    </BottomSheet>
  )
}
