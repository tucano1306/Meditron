'use client'

import { useState } from 'react'
import { Check, Loader2, TriangleAlert } from 'lucide-react'
import { FUEL_LIMITS, gallonsLabel, type TankInfo } from '@/lib/fuel'
import { PAY_ACCENT } from '../payment/shared'
import { inputClass, parseAmount, sendJson } from '../fare/shared'

// Cuántos galones le caben al tanque del vehículo. Con eso, la aguja de cada
// recarga a medias dice cuánto se gastó aunque no se llene el tanque.

/** Galones válidos para el tanque, o null */
export function tankGallonsOf(text: string): number | null {
  const n = parseAmount(text)
  return n !== null && n >= FUEL_LIMITS.tankMin && n <= FUEL_LIMITS.tankMax ? Math.round(n * 10) / 10 : null
}

export async function saveTankGallons(gallons: number | null): Promise<{ ok: true; info: TankInfo } | { ok: false; error: string }> {
  const result = await sendJson<TankInfo>('/api/fuel/tank', 'PUT', { gallons })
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
export function TankGallonsInput({ value, onChange, autoFocus }: { readonly value: string; readonly onChange: (value: string) => void; readonly autoFocus?: boolean }) {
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
        autoFocus={autoFocus}
        className={`${inputClass} mt-0 pr-12 tabular-nums`}
        style={{ fontSize: '16px' }}
      />
      <span className="pointer-events-none absolute right-3 top-1/2 -translate-y-1/2 text-[13px] text-[#9b9a97]">gal</span>
    </div>
  )
}

/** El tamaño del tanque en Gasolina por trabajo: se pide si falta y se puede cambiar */
export function TankSize({ info, onSaved }: { readonly info: TankInfo; readonly onSaved: () => void }) {
  const [editing, setEditing] = useState(false)
  const [text, setText] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const gallons = tankGallonsOf(text)

  const save = async () => {
    if (gallons === null || busy) return
    setBusy(true)
    setError(null)
    const result = await saveTankGallons(gallons)
    setBusy(false)
    if (!result.ok) {
      setError(result.error)
      return
    }
    setEditing(false)
    onSaved()
  }

  if (info.gallons !== null && !editing) {
    return (
      <div className="space-y-1">
        <div className="flex items-center justify-between gap-2 text-[12px] text-[#787774]">
          <span>Al tanque le caben <b className="font-semibold text-[#37352f] tabular-nums">{gallonsLabel(info.gallons)}</b></span>
          <button type="button" onClick={() => { setText(String(info.gallons)); setEditing(true) }} className="rounded-md px-1.5 py-0.5 font-semibold hover:bg-[rgba(55,53,47,0.06)]" style={{ color: PAY_ACCENT }}>
            Cambiar
          </button>
        </div>
        <TankOverflow capacity={info.gallons} gallons={info.largestFill} />
      </div>
    )
  }

  return (
    <div className="space-y-1.5 rounded-xl bg-[rgba(55,53,47,0.04)] p-3">
      <div className="text-[13px] font-semibold text-[#37352f]">¿Cuántos galones le caben al tanque?</div>
      <p className="text-[12px] text-[#787774]">
        Con eso, cuando no lo llenes, la aguja dice cuánto gastaste. Lo dice el manual o buscando «fuel tank capacity» y el modelo.
      </p>
      <div className="flex gap-2">
        <div className="flex-1"><TankGallonsInput value={text} onChange={setText} autoFocus={editing} /></div>
        <button type="button" onClick={save} disabled={gallons === null || busy} className="flex items-center gap-1.5 rounded-lg px-3 text-[13px] font-semibold text-white disabled:opacity-50" style={{ backgroundColor: PAY_ACCENT }}>
          {busy ? <Loader2 className="h-4 w-4 animate-spin" /> : <Check className="h-4 w-4" />} Guardar
        </button>
        {editing && (
          <button type="button" onClick={() => setEditing(false)} disabled={busy} className="rounded-lg px-2 text-[13px] font-semibold text-[#787774] hover:bg-[rgba(55,53,47,0.06)]">
            Cancelar
          </button>
        )}
      </div>
      {info.largestFill !== null && gallons !== null && <TankOverflow capacity={gallons} gallons={info.largestFill} />}
      {error && <p className="text-[12px] text-red-600">{error}</p>}
    </div>
  )
}
