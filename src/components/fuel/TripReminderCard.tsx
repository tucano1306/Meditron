'use client'

import { useState } from 'react'
import { Gauge, Loader2, RotateCcw, X } from 'lucide-react'
import { getFloridaDateString } from '@/lib/utils'
import { addDaysToKey } from '@/lib/date-keys'
import { formatKeyShort } from '@/lib/report-format'
import type { MeterReading } from '@/lib/trip-meter'
import type { TripReminder } from '@/lib/trip-reminder'
import { useFetchData } from '../payment/data'
import { readingLabel } from './meter-input'
import { saveTripReading, TRIP_PLAIN_CHIP, TripReadingCapture, ZERO_READING } from './TripReadingCapture'
import { FUEL_BADGE, FUEL_CARD } from './theme'

// Arriba de Por Pago, solo cuando hace falta (y solo si alguna compañía
// registra el Trip del día): la foto del Trip al terminar un trabajo (la
// última del día es la que vale) o la que faltó la jornada anterior, antes
// de poner el Trip en cero. Se toma desde aquí mismo.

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

/** "de ayer" o "del lun 7 dic" */
export function missedDayLabel(date: string, today: string): string {
  return date === addDaysToKey(today, -1) ? 'de ayer' : `del ${formatKeyShort(date)}`
}

interface TripReminderCardProps {
  /** Cambia cuando se guarda algo (un trabajo que termina, una lectura) */
  readonly refreshKey: number
  readonly onChanged: (message: string) => void
}

export function TripReminderCard({ refreshKey, onChanged }: TripReminderCardProps) {
  const today = getFloridaDateString()
  const { data: reminder } = useFetchData<TripReminder | null>(`/api/fuel/meter/reminder?r=${refreshKey}`)
  const [dismissed, setDismissed] = useState<string | null>(savedDismissed)
  /** Se guardó el final de la jornada que faltó: falta decir cómo empieza hoy */
  const [carryOver, setCarryOver] = useState<MeterReading | null>(null)
  const [zeroing, setZeroing] = useState(false)
  const [error, setError] = useState<string | null>(null)

  const visible = carryOver !== null || (reminder !== null && dismissed !== reminderKey(reminder))
  if (!visible) return null

  const dismiss = () => {
    if (!reminder) return
    const key = reminderKey(reminder)
    setDismissed(key)
    try { localStorage.setItem(DISMISSED_KEY, key) } catch { /* sin almacenamiento */ }
  }

  // Ya se puso en cero: lo de la jornada anterior se perdió y hoy empieza en cero
  const alreadyZero = async () => {
    setZeroing(true)
    setError(null)
    const result = await saveTripReading(today, 'start', ZERO_READING)
    setZeroing(false)
    if (!result.ok) setError(result.error)
    else onChanged('Trip de hoy en cero')
  }

  let title = '¿Terminaste el día? Tómale foto al Trip'
  let note = 'Si sigues trabajando, la última foto del día es la que vale.'
  if (carryOver) {
    title = '¿Y hoy?'
    note = 'Si no pones el Trip en cero, hoy sigue desde esta foto.'
  } else if (reminder?.kind === 'missed') {
    title = `Te faltó la foto del Trip ${missedDayLabel(reminder.date, today)}`
    note = 'Tómala antes de ponerlo en cero: el Trip todavía guarda cómo quedó.'
  } else if (reminder?.kind === 'update' && reminder.end) {
    title = 'Terminaste otro trabajo: actualiza la foto del Trip'
    note = `La anterior: ${readingLabel(reminder.end)}.`
  }

  return (
    <section className={`${FUEL_CARD} px-4 py-3 animate-fade-in`} aria-live="polite">
      <div className="flex items-start gap-3">
        <span className={`h-9 w-9 ${FUEL_BADGE}`}><Gauge className="h-4 w-4" /></span>
        <div className="min-w-0 flex-1">
          <p className="text-[14px] font-bold leading-snug text-ink">{title}</p>
          <p className="mt-0.5 text-[12px] text-ink-2">{note}</p>
        </div>
        {!carryOver && reminder?.kind === 'update' && (
          <button type="button" onClick={dismiss} aria-label="Ahora no" className="-mr-1.5 -mt-1 rounded-lg p-1.5 text-ink-3 hover:bg-ink/[0.06] hover:text-ink">
            <X className="h-4 w-4" />
          </button>
        )}
      </div>

      <div className="mt-3">
        {carryOver ? (
          <TripReadingCapture
            key="today"
            date={today}
            slot="start"
            quickOnly
            quick={[
              { key: 'carry', label: 'Sigue sin ponerlo en cero', reading: carryOver, primary: true },
              { key: 'zero', label: <><RotateCcw className="h-3.5 w-3.5" /> Lo pongo en cero</>, reading: ZERO_READING },
            ]}
            extra={<button type="button" onClick={() => setCarryOver(null)} className={TRIP_PLAIN_CHIP}>Después</button>}
            onSaved={reading => {
              setCarryOver(null)
              onChanged(reading.mpg === null ? 'Trip de hoy en cero' : 'Trip de hoy sigue como quedó')
            }}
          />
        ) : reminder && (
          <TripReadingCapture
            key={reminderKey(reminder)}
            date={reminder.date}
            slot="end"
            extra={reminder.kind === 'missed' && (
              <button type="button" onClick={alreadyZero} disabled={zeroing} className={TRIP_PLAIN_CHIP}>
                {zeroing && <Loader2 className="h-3.5 w-3.5 animate-spin" />} Ya lo puse en cero
              </button>
            )}
            onSaved={reading => {
              if (reminder.kind === 'missed') setCarryOver(reading)
              onChanged(`Trip guardado · ${readingLabel(reading)}`)
            }}
          />
        )}
      </div>

      {error && <p role="alert" className="mt-2 rounded-lg border border-[#fecaca] bg-[#fef2f2] px-3 py-2 text-[12px] text-[#dc2626]">{error}</p>}
    </section>
  )
}
