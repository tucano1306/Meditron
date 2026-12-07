'use client'

import { useEffect, useRef, useState } from 'react'
import { Camera, ChevronLeft, ChevronRight, CornerDownRight, Gauge, ImageIcon, Loader2, PenLine, RotateCcw, X } from 'lucide-react'
import { gallonsLabel } from '@/lib/fuel'
import { addDaysToKey } from '@/lib/date-keys'
import { formatKeyShort, formatTime12 } from '@/lib/report-format'
import {
  endReading, METER_LIMITS, startReading, type DayMeterSummary, type MeterReading, type TripMeasure,
} from '@/lib/trip-meter'
import { CameraCapture, canUseInPageCamera } from '../fare/CameraCapture'
import { parseAmount, sendImages, sendJson } from '../fare/shared'
import { PAY_ACCENT, relativeDayLabel } from '../payment/shared'

// Trip del tablero de la jornada (opcional): el chofer lo pone en cero al
// empezar el día (o sigue como quedó el día anterior) y le toma foto al
// terminarlo; la IA lee la distancia y el promedio, el chofer los revisa y se
// guardan (la foto no). Lo que gastó el carro ese día se reparte entre los
// trabajos del día. Sin las dos lecturas, la gasolina se reparte como siempre.

type Slot = 'start' | 'end'

type Draft = { slot: Slot; miles: string; mpg: string; fromPhoto: boolean }

const SLOT_LABEL: Record<Slot, string> = { start: 'Al empezar', end: 'Al terminar' }

const milesLabel = (n: number) => `${n.toLocaleString('en-US', { maximumFractionDigits: 1 })} mi`

function readingLabel(reading: MeterReading): string {
  return reading.mpg === null ? 'En cero' : `${milesLabel(reading.miles)} · ${reading.mpg} mpg`
}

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

/** Lo que se manda a guardar de lo escrito, o el error */
function readingOf(draft: Draft): { ok: true; reading: MeterReading } | { ok: false; error: string } {
  const distance = parseAmount(draft.miles)
  const atStart = draft.slot === 'start'
  if (distance === null || distance < 0 || distance > METER_LIMITS.miles || (distance === 0 && !atStart)) {
    return { ok: false, error: 'Escribe la distancia que marca el Trip' }
  }
  if (distance === 0) return { ok: true, reading: { miles: 0, mpg: null } }
  const mpg = parseAmount(draft.mpg)
  if (mpg === null || mpg < METER_LIMITS.mpgMin || mpg > METER_LIMITS.mpgMax) return { ok: false, error: 'Escribe el promedio (mpg) que marca el Trip' }
  return { ok: true, reading: { miles: distance, mpg } }
}

const chip = 'inline-flex items-center gap-1 rounded-full px-2.5 py-1.5 text-[12px] font-semibold transition-colors touch-manipulation disabled:opacity-50'
const softChip = `${chip} bg-[rgba(55,53,47,0.06)] text-[#37352f] hover:bg-[rgba(55,53,47,0.12)]`
const fieldClass = 'mt-1 w-full rounded-lg border border-[rgba(55,53,47,0.16)] bg-white px-2.5 py-2 text-[#37352f] tabular-nums placeholder:text-[#b4b4b0] focus:border-[#37352f] focus:outline-none'
const dayButton = 'rounded-lg p-1.5 text-[#787774] hover:bg-[rgba(55,53,47,0.06)] disabled:opacity-30 touch-manipulation'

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
  const [camera, setCamera] = useState<Slot | null>(null)
  const [error, setError] = useState<string | null>(null)
  const cameraInput = useRef<HTMLInputElement>(null)
  const galleryInput = useRef<HTMLInputElement>(null)
  const photoSlot = useRef<Slot>('end')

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
    const result = await sendImages<{ miles: number | null; mpg: number | null }>('/api/fuel/meter/read', 'photo', [file], {})
    setReading(null)
    if (!result.ok) {
      setError(result.error)
      setDraft({ slot, miles: '', mpg: '', fromPhoto: false })
      return
    }
    setDraft({ slot, miles: result.data.miles === null ? '' : String(result.data.miles), mpg: result.data.mpg === null ? '' : String(result.data.mpg), fromPhoto: true })
  }

  const takePhoto = (slot: Slot) => {
    photoSlot.current = slot
    setError(null)
    if (canUseInPageCamera()) setCamera(slot)
    else cameraInput.current?.click()
  }

  const pickGallery = (slot: Slot) => {
    photoSlot.current = slot
    galleryInput.current?.click()
  }

  const onPicked = (input: HTMLInputElement) => {
    const file = input.files?.[0]
    input.value = ''
    if (file) void read(photoSlot.current, file)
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
    <section className="rounded-2xl border border-[rgba(55,53,47,0.09)] bg-white px-4 py-3">
      <input ref={cameraInput} type="file" accept="image/*" capture="environment" className="hidden" onChange={e => onPicked(e.currentTarget)} />
      <input ref={galleryInput} type="file" accept="image/*" className="hidden" onChange={e => onPicked(e.currentTarget)} />
      {camera && (
        <CameraCapture
          hint="Que se lean la distancia y el promedio (mpg)"
          onCapture={file => { setCamera(null); void read(camera, file) }}
          onFallback={() => { setCamera(null); cameraInput.current?.click() }}
          onClose={() => setCamera(null)}
        />
      )}

      <div className="flex items-center justify-between gap-2">
        <span className="inline-flex min-w-0 items-center gap-1.5 text-[13px] font-semibold text-[#37352f]">
          <Gauge className="h-4 w-4 flex-shrink-0" style={{ color: PAY_ACCENT }} />
          <span className="truncate">Trip del día</span>
          <span className="font-normal text-[#9b9a97]">· opcional</span>
        </span>
        <span className="inline-flex flex-shrink-0 items-center">
          <button type="button" onClick={() => goTo(addDaysToKey(date, -1))} aria-label="Día anterior" className={dayButton}>
            <ChevronLeft className="h-4 w-4" />
          </button>
          <span className="min-w-[3.5rem] text-center text-[12px] font-semibold text-[#37352f]">{relativeDayLabel(date, today, formatKeyShort(date))}</span>
          <button type="button" onClick={() => goTo(addDaysToKey(date, 1))} disabled={date >= today} aria-label="Día siguiente" className={dayButton}>
            <ChevronRight className="h-4 w-4" />
          </button>
        </span>
      </div>

      {!shown ? (
        <div className="mt-2 h-20 animate-pulse rounded-lg bg-[rgba(55,53,47,0.05)]" />
      ) : (
        <>
          <div className="mt-1 divide-y divide-[rgba(55,53,47,0.08)]">
            {rows.map(({ slot, value }) => (
              <div key={slot} className="py-2">
                <div className="flex min-h-[32px] items-center gap-2">
                  <span className="w-[5.5rem] flex-shrink-0 text-[12px] text-[#787774]">{SLOT_LABEL[slot]}</span>
                  {reading === slot ? (
                    <span className="inline-flex items-center gap-1.5 text-[12px] text-[#787774]"><Loader2 className="h-3.5 w-3.5 animate-spin" /> Leyendo el tablero…</span>
                  ) : value ? (
                    <>
                      <span className="min-w-0 flex-1 text-[13px] font-semibold tabular-nums text-[#37352f]">{readingLabel(value)}</span>
                      <button type="button" onClick={() => save(slot, null)} disabled={busy !== null} aria-label={`Quitar el Trip ${SLOT_LABEL[slot].toLowerCase()}`} className="rounded-lg p-1.5 text-[#9b9a97] hover:bg-[rgba(55,53,47,0.06)] hover:text-[#37352f] disabled:opacity-50">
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
                      <button type="button" onClick={() => takePhoto(slot)} disabled={busy !== null || reading !== null} className={`${chip} text-white`} style={{ backgroundColor: PAY_ACCENT }}>
                        <Camera className="h-3.5 w-3.5" /> Foto
                      </button>
                      <button type="button" onClick={() => { setError(null); setDraft({ slot, miles: '', mpg: '', fromPhoto: false }) }} disabled={busy !== null} aria-label="Escribir a mano" className={softChip}>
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
                    className="mt-1 flex w-full items-center gap-1.5 rounded-lg bg-[rgba(55,53,47,0.04)] px-2.5 py-1.5 text-left text-[12px] text-[#37352f] hover:bg-[rgba(55,53,47,0.08)] disabled:opacity-50 touch-manipulation"
                  >
                    <CornerDownRight className="h-3.5 w-3.5 flex-shrink-0 text-[#787774]" />
                    <span className="min-w-0 flex-1 truncate">
                      <span className="font-semibold">Sigue como quedó {previousDay}</span>
                      <span className="tabular-nums text-[#787774]"> · {readingLabel(previous.reading)}</span>
                    </span>
                  </button>
                )}

                {draft?.slot === slot && reading === null && (
                  <div className="mt-1.5 space-y-2">
                    <div className="grid grid-cols-2 gap-2">
                      <label className="block text-[11px] font-medium text-[#787774]">
                        Distancia (mi)
                        <input type="text" inputMode="decimal" value={draft.miles} onChange={e => setDraft({ ...draft, miles: e.target.value })} placeholder="123.4" className={fieldClass} style={{ fontSize: '16px' }} />
                      </label>
                      <label className="block text-[11px] font-medium text-[#787774]">
                        Promedio (mpg)
                        <input type="text" inputMode="decimal" value={draft.mpg} onChange={e => setDraft({ ...draft, mpg: e.target.value })} placeholder="20.6" disabled={slot === 'start' && parseAmount(draft.miles) === 0} className={`${fieldClass} disabled:bg-[rgba(55,53,47,0.04)]`} style={{ fontSize: '16px' }} />
                      </label>
                    </div>
                    <p className="text-[11px] text-[#787774]">
                      {draft.fromPhoto ? 'Leído de la foto: revisa que sea igual al tablero.' : 'Como lo marca el Trip.'}
                      {!draft.fromPhoto && (
                        <button type="button" onClick={() => pickGallery(slot)} className="ml-1 inline-flex items-center gap-1 font-semibold text-[#37352f] underline-offset-2 hover:underline">
                          <ImageIcon className="h-3 w-3" /> Elegir foto
                        </button>
                      )}
                    </p>
                    <div className="flex gap-2">
                      <button type="button" onClick={submit} disabled={busy !== null} className="flex flex-1 items-center justify-center gap-1.5 rounded-lg py-2 text-[13px] font-semibold text-white disabled:opacity-60 touch-manipulation" style={{ backgroundColor: PAY_ACCENT }}>
                        {busy === slot && <Loader2 className="h-3.5 w-3.5 animate-spin" />} Guardar
                      </button>
                      <button type="button" onClick={() => { setDraft(null); setError(null) }} className="rounded-lg px-3 py-2 text-[13px] font-semibold text-[#787774] hover:bg-[rgba(55,53,47,0.06)]">
                        Cancelar
                      </button>
                    </div>
                  </div>
                )}
              </div>
            ))}
          </div>

          {/* Lo que marcó el carro en el día y la parte de cada trabajo */}
          {measure?.status === 'ok' && (
            <div className="mt-1 rounded-xl bg-[rgba(55,53,47,0.04)] px-3 py-2.5">
              <div className="flex items-baseline justify-between gap-2 text-[13px] tabular-nums text-[#37352f]">
                <span><span className="text-[#787774]">En el día:</span> <span className="font-semibold">{milesLabel(measure.miles)} · {measure.mpg} mpg</span></span>
                <span className="font-bold">{gallonsLabel(measure.gallons)}</span>
              </div>
              {shown.jobs.length > 0 && (
                <ul className="mt-1.5 space-y-1 border-t border-[rgba(55,53,47,0.08)] pt-1.5">
                  {shown.jobs.map(job => (
                    <li key={`${job.kind}-${job.id}`} className="flex items-center gap-2 text-[12px] tabular-nums text-[#787774]">
                      <span className="h-2 w-2 flex-shrink-0 rounded-full" style={{ backgroundColor: job.color ?? '#9b9a97' }} />
                      <span className="min-w-0 flex-1 truncate">
                        {job.name ?? 'Trabajo'}{job.jobNumber ? ` #${job.jobNumber}` : ''} · {formatTime12(job.startTime)}
                      </span>
                      {job.gallons !== null && <span className="flex-shrink-0 font-semibold text-[#37352f]">{gallonsLabel(job.gallons)}</span>}
                    </li>
                  ))}
                </ul>
              )}
            </div>
          )}

          {error && <p role="alert" className="mt-2 rounded-lg border border-[#fecaca] bg-[#fef2f2] px-3 py-2 text-[12px] text-[#dc2626]">{error}</p>}
          {measure && <p className={`mt-1.5 text-[11px] ${warn ? 'text-amber-700' : 'text-[#9b9a97]'}`}>{measureNote(measure, shown.jobs.length, canContinue)}</p>}
        </>
      )}
    </section>
  )
}
