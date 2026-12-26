'use client'

import { useEffect, useState } from 'react'
import { Camera, ChevronLeft, ChevronRight, CornerDownRight, Gauge, Loader2, PenLine, RotateCcw, X } from 'lucide-react'
import { gallonsLabel } from '@/lib/fuel'
import { addDaysToKey } from '@/lib/date-keys'
import { formatKeyShort, formatTime12 } from '@/lib/report-format'
import { endReading, startReading, type DayMeterSummary, type MeterReading, type TripMeasure } from '@/lib/trip-meter'
import { sendJson } from '../fare/shared'
import { relativeDayLabel } from '../payment/shared'
import {
  draftFromPhoto, emptyDraft, MeterDraftForm, milesLabel, readingLabel, readingOf, SLOT_LABEL, useMeterPhoto,
  type Draft, type Slot,
} from './meter-input'
import { FUEL_BADGE, FUEL_BUTTON, FUEL_CARD } from './theme'
import { shownColor } from '@/lib/display'

// Trip del tablero de la jornada (opcional): el chofer lo pone en cero al
// empezar el día (o sigue como quedó el día anterior) y le toma foto al
// terminarlo; la IA lee la distancia y el promedio, el chofer los revisa y se
// guardan (la foto no). Lo que gastó el carro ese día se reparte entre los
// trabajos del día. Sin las dos lecturas, la gasolina se reparte como siempre.

/** `canContinue`: hay cómo quedó el Trip el día anterior para seguir desde ahí */
function measureNote(measure: TripMeasure, jobs: number, canContinue: boolean): string {
  switch (measure.status) {
    case 'none': return canContinue
      ? 'Al empezar el día pon el Trip en cero o, si no lo pones, toca «Sigue como quedó»; al terminar, tómale foto: lo que gastó el carro se reparte entre los trabajos del día. Si no lo haces, se calcula como siempre.'
      : 'Pon el Trip en cero al empezar el día y tómale foto al terminar: lo que gastó el carro se reparte entre los trabajos del día. Si no lo haces, se calcula como siempre.'
    case 'start': return 'Al terminar el día, tómale foto al Trip.'
    case 'end': return canContinue
      ? '¿Cómo estaba el Trip al empezar el día? Si lo pusiste en cero, toca «En cero»; si no, «Sigue como quedó». Mientras, se calcula como siempre.'
      : '¿Cómo estaba el Trip al empezar el día? Si lo pusiste en cero, toca «En cero». Mientras, se calcula como siempre.'
    case 'ok': return jobs > 0
      ? 'Se reparte entre los trabajos del día según sus millas (o su tiempo). Lo que costó lo dicen tus tickets.'
      : 'Todavía no hay trabajos cerrados este día con el vehículo: se reparte cuando los cierres.'
    case 'mismatch': return 'Estas lecturas no cuadran (¿se puso el Trip en cero a medio día?). Revísalas; mientras, se calcula como siempre.'
    case 'imprecise': return 'El Trip llevaba muchas millas y el redondeo del tablero da mucho error: este día se calcula como siempre. La próxima vez ponlo en cero al empezar.'
  }
}

const chip = 'inline-flex items-center gap-1 rounded-full px-2.5 py-1.5 text-[12px] font-semibold transition-colors touch-manipulation disabled:opacity-50'
const softChip = `${chip} bg-ink/[0.06] text-ink hover:bg-ink/[0.12]`
const dayButton = 'rounded-lg p-1.5 text-ink-2 hover:bg-ink/[0.06] disabled:opacity-30 touch-manipulation'

interface DayMeterCardProps {
  /** Hoy en Florida (YYYY-MM-DD) */
  readonly today: string
  /** Se guardó o borró una lectura (la gasolina de los trabajos cambia) */
  readonly onChanged: (message: string) => void
}

export function DayMeterCard({ today, onChanged }: DayMeterCardProps) {
  const [date, setDate] = useState(today)
  const [summary, setSummary] = useState<DayMeterSummary | null>(null)
  const [draft, setDraft] = useState<Draft | null>(null)
  const [busy, setBusy] = useState<Slot | null>(null)
  const [reading, setReading] = useState<Slot | null>(null)
  const [error, setError] = useState<string | null>(null)

  useEffect(() => {
    let cancelled = false
    fetch(`/api/fuel/meter?date=${date}`)
      .then(res => res.json())
      .then(json => { if (!cancelled && json.success) setSummary(json.data) })
      .catch(() => undefined)
    return () => { cancelled = true }
  }, [date])

  // Mientras llega otro día no se muestra el anterior
  const shown = summary?.date === date ? summary : null

  const goTo = (next: string) => {
    setDate(next)
    setDraft(null)
    setError(null)
  }

  const save = async (slot: Slot, value: MeterReading | null) => {
    setBusy(slot)
    setError(null)
    const result = await sendJson<DayMeterSummary>('/api/fuel/meter', 'PUT', { date, [slot]: value })
    setBusy(null)
    if (!result.ok) {
      setError(result.error)
      return
    }
    setSummary(result.data)
    setDraft(null)
    onChanged(value === null ? `Trip ${SLOT_LABEL[slot].toLowerCase()} quitado` : `Trip ${SLOT_LABEL[slot].toLowerCase()} guardado`)
  }

  // La IA lee la foto y los números quedan escritos para revisarlos antes de guardar
  const read = async (slot: Slot, file: File) => {
    setReading(slot)
    setError(null)
    const result = await draftFromPhoto(slot, file)
    setReading(null)
    setError(result.error)
    setDraft(result.draft)
  }

  const photo = useMeterPhoto((slot, file) => { void read(slot, file) })

  const takePhoto = (slot: Slot) => {
    setError(null)
    photo.takePhoto(slot)
  }

  const submit = () => {
    if (!draft) return
    const parsed = readingOf(draft)
    if (!parsed.ok) {
      setError(parsed.error)
      return
    }
    void save(draft.slot, parsed.reading)
  }

  const measure = shown?.measure ?? null
  const rows: { slot: Slot; value: MeterReading | null }[] = shown
    ? [{ slot: 'start', value: startReading(shown.values) }, { slot: 'end', value: endReading(shown.values) }]
    : []
  const warn = measure?.status === 'mismatch' || measure?.status === 'imprecise'
  // Si no se puso en cero, el día empieza como quedó el Trip la jornada anterior
  const previous = shown?.previous ?? null
  const canContinue = previous !== null && rows[0]?.value === null
  const previousDay = !previous ? '' : previous.date !== addDaysToKey(date, -1) ? `el ${formatKeyShort(previous.date)}` : date === today ? 'ayer' : 'el día anterior'

  return (
    <section className={`${FUEL_CARD} px-4 py-3`}>
      {photo.elements}

      <div className="flex items-center justify-between gap-2">
        <span className="inline-flex min-w-0 items-center gap-2 text-[14px] font-bold text-ink">
          <span className={`h-8 w-8 ${FUEL_BADGE}`}><Gauge className="h-4 w-4" /></span>
          <span className="truncate">Trip del día</span>
          <span className="text-[13px] font-normal text-ink-3">· opcional</span>
        </span>
        <span className="inline-flex flex-shrink-0 items-center">
          <button type="button" onClick={() => goTo(addDaysToKey(date, -1))} aria-label="Día anterior" className={dayButton}>
            <ChevronLeft className="h-4 w-4" />
          </button>
          <span className="min-w-[3.5rem] text-center text-[12px] font-semibold text-ink">{relativeDayLabel(date, today, formatKeyShort(date))}</span>
          <button type="button" onClick={() => goTo(addDaysToKey(date, 1))} disabled={date >= today} aria-label="Día siguiente" className={dayButton}>
            <ChevronRight className="h-4 w-4" />
          </button>
        </span>
      </div>

      {!shown ? (
        <div className="mt-2 h-20 animate-pulse rounded-lg bg-ink/[0.05]" />
      ) : (
        <>
          <div className="mt-1 divide-y divide-ink/[0.08]">
            {rows.map(({ slot, value }) => (
              <div key={slot} className="py-2">
                <div className="flex min-h-[32px] items-center gap-2">
                  <span className="w-[5.5rem] flex-shrink-0 text-[12px] text-ink-2">{SLOT_LABEL[slot]}</span>
                  {reading === slot ? (
                    <span className="inline-flex items-center gap-1.5 text-[12px] text-ink-2"><Loader2 className="h-3.5 w-3.5 animate-spin" /> Leyendo el tablero…</span>
                  ) : value ? (
                    <>
                      <span className="min-w-0 flex-1 text-[13px] font-semibold tabular-nums text-ink">{readingLabel(value)}</span>
                      <button type="button" onClick={() => save(slot, null)} disabled={busy !== null} aria-label={`Quitar el Trip ${SLOT_LABEL[slot].toLowerCase()}`} className="rounded-lg p-1.5 text-ink-3 hover:bg-ink/[0.06] hover:text-ink disabled:opacity-50">
                        {busy === slot ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <X className="h-3.5 w-3.5" />}
                      </button>
                    </>
                  ) : draft?.slot !== slot && (
                    <div className="flex min-w-0 flex-1 flex-wrap justify-end gap-1.5">
                      {slot === 'start' && (
                        <button type="button" onClick={() => save('start', { miles: 0, mpg: null })} disabled={busy !== null} className={softChip}>
                          {busy === 'start' ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <RotateCcw className="h-3.5 w-3.5" />} En cero
                        </button>
                      )}
                      <button type="button" onClick={() => takePhoto(slot)} disabled={busy !== null || reading !== null} className={`${chip} ${FUEL_BUTTON}`}>
                        <Camera className="h-3.5 w-3.5" /> Foto
                      </button>
                      <button type="button" onClick={() => { setError(null); setDraft(emptyDraft(slot)) }} disabled={busy !== null} aria-label="Escribir a mano" className={softChip}>
                        <PenLine className="h-3.5 w-3.5" />
                      </button>
                    </div>
                  )}
                </div>

                {slot === 'start' && canContinue && previous && draft?.slot !== slot && reading !== slot && (
                  <button
                    type="button"
                    onClick={() => save('start', previous.reading)}
                    disabled={busy !== null}
                    className="mt-1 flex w-full items-center gap-1.5 rounded-lg bg-ink/[0.04] px-2.5 py-1.5 text-left text-[12px] text-ink hover:bg-ink/[0.08] disabled:opacity-50 touch-manipulation"
                  >
                    <CornerDownRight className="h-3.5 w-3.5 flex-shrink-0 text-ink-2" />
                    <span className="min-w-0 flex-1 truncate">
                      <span className="font-semibold">Sigue como quedó {previousDay}</span>
                      <span className="tabular-nums text-ink-2"> · {readingLabel(previous.reading)}</span>
                    </span>
                  </button>
                )}

                {draft?.slot === slot && reading === null && (
                  <MeterDraftForm
                    draft={draft}
                    onChange={setDraft}
                    saving={busy === slot}
                    disabled={busy !== null}
                    onSubmit={submit}
                    onCancel={() => { setDraft(null); setError(null) }}
                    onPickGallery={() => photo.pickGallery(slot)}
                  />
                )}
              </div>
            ))}
          </div>

          {/* Lo que marcó el carro en el día y la parte de cada trabajo */}
          {measure?.status === 'ok' && (
            <div className="mt-1 rounded-xl bg-brand-soft px-3 py-2.5 ring-1 ring-brand/10">
              <div className="flex items-baseline justify-between gap-2 text-[13px] tabular-nums text-ink">
                <span><span className="text-ink-2">En el día:</span> <span className="font-semibold">{milesLabel(measure.miles)} · {measure.mpg} mpg</span></span>
                <span className="font-bold">{gallonsLabel(measure.gallons)}</span>
              </div>
              {shown.jobs.length > 0 && (
                <ul className="mt-1.5 space-y-1 border-t border-brand/15 pt-1.5">
                  {shown.jobs.map(job => (
                    <li key={`${job.kind}-${job.id}`} className="flex items-center gap-2 text-[12px] tabular-nums text-ink-2">
                      <span className="h-2 w-2 flex-shrink-0 rounded-full" style={{ backgroundColor: shownColor(job.color ?? '#9b9a97') }} />
                      <span className="min-w-0 flex-1 truncate">
                        {job.name ?? 'Trabajo'}{job.jobNumber ? ` #${job.jobNumber}` : ''} · {formatTime12(job.startTime)}
                      </span>
                      {job.gallons !== null && <span className="flex-shrink-0 font-semibold text-ink">{gallonsLabel(job.gallons)}</span>}
                    </li>
                  ))}
                </ul>
              )}
            </div>
          )}

          {error && <p role="alert" className="mt-2 rounded-lg border border-[#fecaca] bg-[#fef2f2] px-3 py-2 text-[12px] text-[#dc2626]">{error}</p>}
          {measure && <p className={`mt-1.5 text-[11px] ${warn ? 'text-amber-700' : 'text-ink-3'}`}>{measureNote(measure, shown.jobs.length, canContinue)}</p>}
        </>
      )}
    </section>
  )
}
