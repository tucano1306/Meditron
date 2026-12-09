'use client'

import { useState } from 'react'
import { Camera, Gauge, Loader2, PenLine, RotateCcw, X } from 'lucide-react'
import { getFloridaDateString } from '@/lib/utils'
import { addDaysToKey } from '@/lib/date-keys'
import { formatKeyShort } from '@/lib/report-format'
import type { MeterReading } from '@/lib/trip-meter'
import type { TripReminder } from '@/lib/trip-reminder'
import { sendJson } from '../fare/shared'
import { useFetchData } from '../payment/data'
import { draftFromPhoto, emptyDraft, MeterDraftForm, readingLabel, readingOf, useMeterPhoto, type Draft } from './meter-input'
import { FUEL_BADGE, FUEL_BUTTON, FUEL_CARD } from './theme'

// Arriba de Por Pago, solo cuando hace falta: la foto del Trip al terminar un
// trabajo (la última del día es la que vale) o la que faltó la jornada
// anterior, antes de poner el Trip en cero. Se toma desde aquí mismo.

const DISMISSED_KEY = 'meditron_trip_reminder_dismissed'

function reminderKey(reminder: TripReminder): string {
  return reminder.kind === 'update' ? `update:${reminder.date}:${reminder.endedAt}` : `missed:${reminder.date}`
}

function savedDismissed(): string | null {
  try {
    return localStorage.getItem(DISMISSED_KEY)
  } catch {
    return null
  }
}

const chip = 'inline-flex items-center justify-center gap-1.5 rounded-full px-3 py-1.5 text-[12px] font-semibold transition-colors touch-manipulation disabled:opacity-50'
const softChip = `${chip} bg-ink/[0.06] text-ink hover:bg-ink/[0.12]`

interface TripReminderCardProps {
  /** Cambia cuando se guarda algo (un trabajo que termina, una lectura) */
  readonly refreshKey: number
  readonly onChanged: (message: string) => void
}

export function TripReminderCard({ refreshKey, onChanged }: TripReminderCardProps) {
  const today = getFloridaDateString()
  const { data: reminder } = useFetchData<TripReminder | null>(`/api/fuel/meter/reminder?r=${refreshKey}`)
  const [dismissed, setDismissed] = useState<string | null>(savedDismissed)
  const [draft, setDraft] = useState<Draft | null>(null)
  const [reading, setReading] = useState(false)
  const [busy, setBusy] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)
  /** Se guardó el final de la jornada que faltó: falta decir cómo empieza hoy */
  const [carryOver, setCarryOver] = useState<MeterReading | null>(null)

  const read = async (file: File) => {
    setReading(true)
    setError(null)
    const result = await draftFromPhoto('end', file)
    setReading(false)
    setError(result.error)
    setDraft(result.draft)
  }
  const photo = useMeterPhoto((_slot, file) => { void read(file) })

  const visible = carryOver !== null || (reminder !== null && dismissed !== reminderKey(reminder))

  const dismiss = () => {
    if (!reminder) return
    const key = reminderKey(reminder)
    setDismissed(key)
    try { localStorage.setItem(DISMISSED_KEY, key) } catch { /* sin almacenamiento */ }
  }

  const put = async (tag: string, body: Record<string, unknown>): Promise<boolean> => {
    setBusy(tag)
    setError(null)
    const result = await sendJson<unknown>('/api/fuel/meter', 'PUT', body)
    setBusy(null)
    if (!result.ok) setError(result.error)
    return result.ok
  }

  const saveEnd = async () => {
    if (!draft || !reminder) return
    const parsed = readingOf(draft)
    if (!parsed.ok) {
      setError(parsed.error)
      return
    }
    if (!(await put('end', { date: reminder.date, end: parsed.reading }))) return
    setDraft(null)
    if (reminder.kind === 'missed') setCarryOver(parsed.reading)
    onChanged(`Trip guardado · ${readingLabel(parsed.reading)}`)
  }

  // Cómo empieza hoy: sigue desde la foto que se acaba de tomar o desde cero
  const startToday = async (start: MeterReading) => {
    if (!(await put('start', { date: today, start }))) return
    setCarryOver(null)
    onChanged(start.mpg === null ? 'Trip de hoy en cero' : 'Trip de hoy sigue como quedó')
  }

  const missedDay = reminder?.kind === 'missed'
    ? (reminder.date === addDaysToKey(today, -1) ? 'de ayer' : `del ${formatKeyShort(reminder.date)}`)
    : ''

  let title = '¿Terminaste el día? Tómale foto al Trip'
  let note = 'Si sigues trabajando, la última foto del día es la que vale.'
  if (carryOver) {
    title = '¿Y hoy?'
    note = 'Si no pones el Trip en cero, hoy sigue desde esta foto.'
  } else if (reminder?.kind === 'missed') {
    title = `Te faltó la foto del Trip ${missedDay}`
    note = 'Tómala antes de ponerlo en cero: el Trip todavía guarda cómo quedó.'
  } else if (reminder?.kind === 'update' && reminder.end) {
    title = 'Terminaste otro trabajo: actualiza la foto del Trip'
    note = `La anterior: ${readingLabel(reminder.end)}.`
  }

  // La cámara queda montada aunque la tarjeta se esconda mientras se usa
  return (
    <>
    {photo.elements}
    {visible && (
    <section className={`${FUEL_CARD} px-4 py-3 animate-fade-in`} aria-live="polite">
      <div className="flex items-start gap-3">
        <span className={`h-9 w-9 ${FUEL_BADGE}`}><Gauge className="h-4 w-4" /></span>
        <div className="min-w-0 flex-1">
          <p className="text-[14px] font-bold leading-snug text-ink">{title}</p>
          <p className="mt-0.5 text-[12px] text-ink-2">{note}</p>
        </div>
        {!carryOver && reminder?.kind === 'update' && !draft && !reading && (
          <button type="button" onClick={dismiss} aria-label="Ahora no" className="-mr-1.5 -mt-1 rounded-lg p-1.5 text-ink-3 hover:bg-ink/[0.06] hover:text-ink">
            <X className="h-4 w-4" />
          </button>
        )}
      </div>

      {carryOver ? (
        <div className="mt-3 flex flex-wrap gap-2">
          <button type="button" onClick={() => startToday(carryOver)} disabled={busy !== null} className={`${chip} ${FUEL_BUTTON}`}>
            {busy === 'start' && <Loader2 className="h-3.5 w-3.5 animate-spin" />} Sigue sin ponerlo en cero
          </button>
          <button type="button" onClick={() => startToday({ miles: 0, mpg: null })} disabled={busy !== null} className={softChip}>
            <RotateCcw className="h-3.5 w-3.5" /> Lo pongo en cero
          </button>
          <button type="button" onClick={() => setCarryOver(null)} disabled={busy !== null} className={`${chip} text-ink-2 hover:bg-ink/[0.06]`}>
            Después
          </button>
        </div>
      ) : reading ? (
        <p className="mt-3 inline-flex items-center gap-1.5 text-[12px] text-ink-2"><Loader2 className="h-3.5 w-3.5 animate-spin" /> Leyendo el tablero…</p>
      ) : draft ? (
        <MeterDraftForm
          draft={draft}
          onChange={setDraft}
          saving={busy === 'end'}
          disabled={busy !== null}
          onSubmit={saveEnd}
          onCancel={() => { setDraft(null); setError(null) }}
          onPickGallery={() => photo.pickGallery('end')}
        />
      ) : (
        <div className="mt-3 flex flex-wrap items-center gap-2">
          <button type="button" onClick={() => { setError(null); photo.takePhoto('end') }} className={`${chip} ${FUEL_BUTTON}`}>
            <Camera className="h-3.5 w-3.5" /> Foto del Trip
          </button>
          <button type="button" onClick={() => { setError(null); setDraft(emptyDraft('end')) }} aria-label="Escribir a mano" className={softChip}>
            <PenLine className="h-3.5 w-3.5" />
          </button>
          {reminder?.kind === 'missed' && (
            <button
              type="button"
              onClick={async () => { if (await put('start', { date: today, start: { miles: 0, mpg: null } })) onChanged('Trip de hoy en cero') }}
              disabled={busy !== null}
              className={`${chip} text-ink-2 hover:bg-ink/[0.06]`}
            >
              {busy === 'start' && <Loader2 className="h-3.5 w-3.5 animate-spin" />} Ya lo puse en cero
            </button>
          )}
        </div>
      )}

      {error && <p role="alert" className="mt-2 rounded-lg border border-[#fecaca] bg-[#fef2f2] px-3 py-2 text-[12px] text-[#dc2626]">{error}</p>}
    </section>
    )}
    </>
  )
}
