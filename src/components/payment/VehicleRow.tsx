'use client'

import { useState } from 'react'
import { Bus, Check, ChevronDown, Loader2, X } from 'lucide-react'
import { TEXT_LIMITS } from '@/lib/input'
import { vehicleLabel, vehicleOptions, vehicleValueOf, type PaymentJob } from '@/lib/payment-jobs'
import { patchPaymentJob, useFetchData } from './data'

// El vehículo del trabajo, siempre a la vista: al tocarlo sale la lista (los
// de siempre y los que el chofer escribió antes) y se guarda al elegir. Con
// «Agregar otro tipo» se escribe uno nuevo.

const OTHER = '__other'

/** Tipos de vehículo que el chofer escribió antes, aparte de los de la lista */
export function useVehicleTypes(): string[] {
  return useFetchData<string[]>('/api/payment/vehicles').data ?? []
}

interface VehicleRowProps {
  readonly job: PaymentJob
  /** Se guardó: el trabajo como quedó y el aviso */
  readonly onSaved: (job: PaymentJob, message: string) => void
}

export function VehicleRow({ job, onSaved }: VehicleRowProps) {
  const options = vehicleOptions(useVehicleTypes(), job.vehicle)
  const [typing, setTyping] = useState(false)
  const [text, setText] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const label = vehicleLabel(job.vehicle)

  const save = async (value: string | null) => {
    setBusy(true)
    setError(null)
    try {
      const updated = await patchPaymentJob(job.id, { vehicle: value })
      onSaved(updated, value ? `Vehículo: ${vehicleLabel(value)}` : 'Vehículo quitado')
      setTyping(false)
      setText('')
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Error de conexión')
    } finally {
      setBusy(false)
    }
  }

  const pick = (value: string) => {
    if (value === OTHER) {
      setTyping(true)
      return
    }
    if (value !== (job.vehicle ?? '')) void save(value || null)
  }

  const typed = vehicleValueOf(text)

  return (
    <div>
      <div className="relative flex items-start gap-3 py-2.5 transition-[filter] active:brightness-95">
        <span className="mt-0.5 text-ink-3"><Bus className="h-4 w-4" /></span>
        <span className="w-28 flex-shrink-0 text-[13px] text-ink-2">Vehículo</span>
        <span className={`min-w-0 flex-1 break-words text-[14px] ${label ? 'text-ink' : 'text-ink-3'}`}>{label ?? 'Toca para elegir el vehículo'}</span>
        {busy ? <Loader2 className="mt-1 h-3.5 w-3.5 flex-shrink-0 animate-spin text-ink-3" /> : <ChevronDown aria-hidden className="mt-1 h-3.5 w-3.5 flex-shrink-0 text-ink-4" />}
        {/* La lista del teléfono, sobre toda la fila: se abre al tocar cualquier parte */}
        <select
          aria-label="Vehículo del trabajo"
          value={job.vehicle ?? ''}
          disabled={busy}
          onChange={e => pick(e.target.value)}
          className="absolute inset-0 h-full w-full cursor-pointer appearance-none opacity-0 disabled:cursor-wait"
        >
          <option value="">Sin vehículo</option>
          {options.map(o => <option key={o.value} value={o.value}>{o.label}</option>)}
          <option value={OTHER}>+ Agregar otro tipo…</option>
        </select>
      </div>

      {typing && (
        <form
          onSubmit={e => {
            e.preventDefault()
            if (typed) void save(typed)
          }}
          className="flex items-center gap-2 pb-3 pl-7"
        >
          <input
            autoFocus
            value={text}
            maxLength={TEXT_LIMITS.vehicle}
            onChange={e => setText(e.target.value)}
            placeholder="Ej: Escalade, Limo Stretch"
            aria-label="Otro tipo de vehículo"
            className="min-w-0 flex-1 rounded-lg border border-ink/[0.16] bg-white px-3 py-2 text-ink placeholder:text-ink-4 focus:border-brand focus:outline-none"
            style={{ fontSize: '16px' }}
          />
          <button
            type="submit"
            disabled={!typed || busy}
            className="inline-flex flex-shrink-0 items-center gap-1 rounded-lg bg-brand-gradient px-3 py-2 text-[13px] font-semibold text-white disabled:opacity-50 touch-manipulation"
          >
            <Check className="h-4 w-4" /> Guardar
          </button>
          <button
            type="button"
            onClick={() => { setTyping(false); setText('') }}
            aria-label="Cancelar"
            className="flex-shrink-0 rounded-lg p-2 text-ink-3 hover:bg-ink/[0.05] touch-manipulation"
          >
            <X className="h-4 w-4" />
          </button>
        </form>
      )}
      {error && <p className="pb-2 pl-7 text-[12px] text-red-600">{error}</p>}
    </div>
  )
}
