'use client'

import { TriangleAlert } from 'lucide-react'
import { FUEL_LIMITS, gallonsLabel, type TankInfo } from '@/lib/fuel'
import { inputClass, parseAmount, sendJson } from '../fare/shared'

// Los galones que le caben al tanque del vehículo: leerlos, guardarlos solos
// (al echar gasolina) y avisar si se echó más de lo que cabe.

/** Galones válidos para el tanque, o null */
export function tankGallonsOf(text: string): number | null {
  const n = parseAmount(text)
  return n !== null && n >= FUEL_LIMITS.tankMin && n <= FUEL_LIMITS.tankMax ? Math.round(n * 10) / 10 : null
}

/** Guarda solo los galones del tanque de ese vehículo (sin él: el que está en uso, o uno nuevo si no tiene) */
export async function putTankGallons(gallons: number | null, vehicleId: string | null): Promise<{ ok: true; info: TankInfo } | { ok: false; error: string }> {
  const result = await sendJson<TankInfo>('/api/fuel/tank', 'PUT', { gallons, vehicleId })
  return result.ok ? { ok: true, info: result.data } : { ok: false, error: result.error }
}

/** Aviso si alguna vez le echaste más de lo que cabe */
export function TankOverflow({ capacity, gallons }: { readonly capacity: number | null; readonly gallons: number | null }) {
  if (capacity === null || gallons === null || gallons <= capacity + 0.5) return null
  return (
    <p className="flex items-start gap-1.5 text-[12px] text-amber-800">
      <TriangleAlert className="mt-0.5 h-3.5 w-3.5 flex-shrink-0" />
      Le echaste {gallonsLabel(gallons)} y al tanque le caben {gallonsLabel(capacity)}: revisa los galones o el tamaño del tanque.
    </p>
  )
}

/** Input de los galones del tanque (sin guardar) */
export function TankGallonsInput({ value, onChange }: { readonly value: string; readonly onChange: (value: string) => void }) {
  return (
    <div className="relative">
      <input
        type="number"
        inputMode="decimal"
        step="0.1"
        min={FUEL_LIMITS.tankMin}
        max={FUEL_LIMITS.tankMax}
        value={value}
        onChange={e => onChange(e.target.value)}
        placeholder="Ej: 28"
        aria-label="Galones que le caben al tanque"
        className={`${inputClass} mt-0 pr-12 tabular-nums`}
        style={{ fontSize: '16px' }}
      />
      <span className="pointer-events-none absolute right-3 top-1/2 -translate-y-1/2 text-[13px] text-[#9b9a97]">gal</span>
    </div>
  )
}
