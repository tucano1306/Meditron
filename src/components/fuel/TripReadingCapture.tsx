'use client'

import { useState, type ReactNode } from 'react'
import { Camera, Loader2, PenLine } from 'lucide-react'
import type { DayMeterSummary, MeterReading } from '@/lib/trip-meter'
import { sendJson } from '../fare/shared'
import { draftFromPhoto, emptyDraft, MeterDraftForm, readingOf, useMeterPhoto, type Draft, type Slot } from './meter-input'
import { FUEL_BUTTON } from './theme'

// Anotar una lectura del Trip de una jornada desde un aviso: opciones rápidas
// (seguir como quedó, en cero), foto (la IA la lee) o a mano; se revisa y se
// guarda. La usan el recordatorio de arriba y el festejo de on/off duty.

export const TRIP_CHIP = 'inline-flex items-center justify-center gap-1.5 rounded-full px-3 py-1.5 text-[12px] font-semibold transition-colors touch-manipulation disabled:opacity-50'
export const TRIP_SOFT_CHIP = `${TRIP_CHIP} bg-ink/[0.06] text-ink hover:bg-ink/[0.12]`
export const TRIP_PLAIN_CHIP = `${TRIP_CHIP} text-ink-2 hover:bg-ink/[0.06]`

/** En cero: el Trip se puso en cero al empezar */
export const ZERO_READING: MeterReading = { miles: 0, mpg: null }

export function saveTripReading(date: string, slot: Slot, reading: MeterReading) {
  return sendJson<DayMeterSummary>('/api/fuel/meter', 'PUT', { date, [slot]: reading })
}

export interface QuickReading {
  readonly key: string
  readonly label: ReactNode
  readonly reading: MeterReading
  /** El botón que más se usa (morado) */
  readonly primary?: boolean
}

interface TripReadingCaptureProps {
  /** Jornada (YYYY-MM-DD) */
  readonly date: string
  readonly slot: Slot
  readonly onSaved: (reading: MeterReading, summary: DayMeterSummary) => void
  /** Opciones de un toque antes de la foto (al empezar: sigue como quedó, en cero) */
  readonly quick?: readonly QuickReading[]
  /** Sin foto ni a mano: solo las opciones de un toque */
  readonly quickOnly?: boolean
  /** Botones al final (Después, Ya lo puse en cero…) */
  readonly extra?: ReactNode
}

export function TripReadingCapture({ date, slot, onSaved, quick = [], quickOnly = false, extra }: TripReadingCaptureProps) {
  const [draft, setDraft] = useState<Draft | null>(null)
  const [reading, setReading] = useState(false)
  const [busy, setBusy] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)

  const read = async (file: File) => {
    setReading(true)
    setError(null)
    const result = await draftFromPhoto(slot, file)
    setReading(false)
    setError(result.error)
    setDraft(result.draft)
  }
  const photo = useMeterPhoto((_slot, file) => { void read(file) })

  const save = async (tag: string, value: MeterReading) => {
    setBusy(tag)
    setError(null)
    const result = await saveTripReading(date, slot, value)
    setBusy(null)
    if (!result.ok) {
      setError(result.error)
      return
    }
    setDraft(null)
    onSaved(value, result.data)
  }

  const submit = () => {
    if (!draft) return
    const parsed = readingOf(draft)
    if (!parsed.ok) {
      setError(parsed.error)
      return
    }
    void save('draft', parsed.reading)
  }

  const photoIsPrimary = !quick.some(q => q.primary)

  return (
    <div>
      {photo.elements}
      {reading ? (
        <p className="inline-flex items-center gap-1.5 text-[12px] text-ink-2"><Loader2 className="h-3.5 w-3.5 animate-spin" /> Leyendo el tablero…</p>
      ) : draft ? (
        <MeterDraftForm
          draft={draft}
          onChange={setDraft}
          saving={busy === 'draft'}
          disabled={busy !== null}
          onSubmit={submit}
          onCancel={() => { setDraft(null); setError(null) }}
          onPickGallery={() => photo.pickGallery(slot)}
        />
      ) : (
        <div className="flex flex-wrap items-center gap-2">
          {quick.map(q => (
            <button
              key={q.key}
              type="button"
              onClick={() => save(q.key, q.reading)}
              disabled={busy !== null}
              className={q.primary ? `${TRIP_CHIP} ${FUEL_BUTTON}` : TRIP_SOFT_CHIP}
            >
              {busy === q.key && <Loader2 className="h-3.5 w-3.5 animate-spin" />} {q.label}
            </button>
          ))}
          {!quickOnly && (
            <>
              <button
                type="button"
                onClick={() => { setError(null); photo.takePhoto(slot) }}
                disabled={busy !== null}
                className={photoIsPrimary ? `${TRIP_CHIP} ${FUEL_BUTTON}` : TRIP_SOFT_CHIP}
              >
                <Camera className="h-3.5 w-3.5" /> Foto del Trip
              </button>
              <button type="button" onClick={() => { setError(null); setDraft(emptyDraft(slot)) }} disabled={busy !== null} aria-label="Escribir a mano" className={TRIP_SOFT_CHIP}>
                <PenLine className="h-3.5 w-3.5" />
              </button>
            </>
          )}
          {extra}
        </div>
      )}
      {error && <p role="alert" className="mt-2 rounded-lg border border-[#fecaca] bg-[#fef2f2] px-3 py-2 text-[12px] text-[#dc2626]">{error}</p>}
    </div>
  )
}
