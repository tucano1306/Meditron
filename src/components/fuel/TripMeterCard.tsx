'use client'

import { useRef, useState } from 'react'
import { Camera, ChevronDown, Gauge, ImageIcon, Loader2, PenLine, RotateCcw, X } from 'lucide-react'
import { gallonsLabel } from '@/lib/fuel'
import { jobUsesVehicle, type PaymentJob } from '@/lib/payment-jobs'
import {
  endReading, measureTrip, METER_LIMITS, startReading, type MeterReading, type TripMeasure, type TripMeterValues,
} from '@/lib/trip-meter'
import { offersDrivingTools } from '@/lib/work-profiles'
import { useProfile } from '@/hooks/useProfile'
import { CameraCapture, canUseInPageCamera } from '../fare/CameraCapture'
import { parseAmount, sendImages } from '../fare/shared'
import { patchJob } from '../payment/JobQuickCard'
import { PAY_ACCENT } from '../payment/shared'

// Trip del tablero de un trabajo (opcional): el chofer lo pone en cero al
// empezar y le toma foto al terminar; la IA lee la distancia y el promedio, el
// chofer los revisa y se guardan (la foto no). Con eso la gasolina del trabajo
// se reparte según lo que gastó el carro. Sin las dos lecturas, como siempre.

type Slot = 'start' | 'end'

type Draft = { slot: Slot; miles: string; mpg: string; fromPhoto: boolean }

const SLOT_LABEL: Record<Slot, string> = { start: 'Al empezar', end: 'Al terminar' }

const miles = (n: number) => `${n.toLocaleString('en-US', { maximumFractionDigits: 1 })} mi`

function readingLabel(reading: MeterReading): string {
  return reading.mpg === null ? 'En cero' : `${miles(reading.miles)} · ${reading.mpg} mpg`
}

function measureNote(measure: TripMeasure): string {
  switch (measure.status) {
    case 'none': return 'Pon el Trip en cero al empezar y tómale foto al terminar: la gasolina de este trabajo sale más exacta. Si no lo haces, se calcula como siempre.'
    case 'start': return 'Al terminar, tómale foto al Trip.'
    case 'end': return '¿Cómo estaba el Trip al empezar? Si lo pusiste en cero, toca «En cero». Mientras, se calcula como siempre.'
    case 'ok': return `El carro marcó ${miles(measure.miles)} y ${gallonsLabel(measure.gallons)} (${measure.mpg} mpg). La gasolina se reparte con esto; lo que costó lo dicen tus tickets.`
    case 'mismatch': return 'Estas lecturas no cuadran (¿se puso el Trip en cero a medio trabajo?). Revísalas; mientras, se calcula como siempre.'
    case 'imprecise': return 'El Trip llevaba muchas millas y el redondeo del tablero da mucho error: este trabajo se calcula como siempre. La próxima vez ponlo en cero al empezar.'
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

interface TripMeterCardProps {
  readonly job: PaymentJob
  /** Se guardó o borró una lectura: el trabajo como quedó y el aviso */
  readonly onSaved: (job: PaymentJob, message: string) => void
}

export function TripMeterCard({ job, onSaved }: TripMeterCardProps) {
  const profile = useProfile()
  const drives = !profile || offersDrivingTools(profile.workType)
  if (!drives || !jobUsesVehicle(job)) return null
  return <TripMeterBody job={job} onSaved={onSaved} />
}

function TripMeterBody({ job, onSaved }: TripMeterCardProps) {
  const values: TripMeterValues = job.meter
  const measure = measureTrip(values)
  const closed = job.closedAt !== null
  // Cerrado y sin lecturas: queda a un toque (por si lo puso en cero y se le olvidó la foto)
  const [open, setOpen] = useState(!closed || measure.status !== 'none')
  const [draft, setDraft] = useState<Draft | null>(null)
  const [busy, setBusy] = useState<Slot | null>(null)
  const [reading, setReading] = useState<Slot | null>(null)
  const [camera, setCamera] = useState<Slot | null>(null)
  const [error, setError] = useState<string | null>(null)
  const cameraInput = useRef<HTMLInputElement>(null)
  const galleryInput = useRef<HTMLInputElement>(null)
  const photoSlot = useRef<Slot>('end')

  const save = async (slot: Slot, value: MeterReading | null) => {
    setBusy(slot)
    setError(null)
    try {
      const updated = await patchJob(job.id, { meter: { [slot]: value } })
      setDraft(null)
      onSaved(updated, value === null ? `Trip ${SLOT_LABEL[slot].toLowerCase()} quitado` : `Trip ${SLOT_LABEL[slot].toLowerCase()} guardado`)
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Error de conexión')
    } finally {
      setBusy(null)
    }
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

  if (!open) {
    return (
      <button
        type="button"
        onClick={() => setOpen(true)}
        className="flex w-full items-center gap-2 rounded-xl border border-dashed border-[rgba(55,53,47,0.2)] px-4 py-2.5 text-left text-[13px] text-[#787774] hover:bg-[rgba(55,53,47,0.03)] touch-manipulation"
      >
        <Gauge className="h-4 w-4 flex-shrink-0" style={{ color: PAY_ACCENT }} />
        <span className="min-w-0 flex-1"><span className="font-semibold text-[#37352f]">Trip del tablero</span> · opcional</span>
        <ChevronDown className="h-4 w-4 flex-shrink-0" />
      </button>
    )
  }

  const rows: { slot: Slot; value: MeterReading | null }[] = [
    { slot: 'start', value: startReading(values) },
    { slot: 'end', value: endReading(values) },
  ]

  return (
    <div className="rounded-xl border border-[rgba(55,53,47,0.09)] px-4 py-3">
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

      <div className="flex items-center justify-between gap-3">
        <span className="inline-flex items-center gap-1.5 text-[13px] font-semibold text-[#37352f]">
          <Gauge className="h-4 w-4" style={{ color: PAY_ACCENT }} /> Trip del tablero
          <span className="font-normal text-[#9b9a97]">· opcional</span>
        </span>
        {measure.status === 'ok' && <span className="text-[12px] font-semibold tabular-nums text-[#37352f]">{gallonsLabel(measure.gallons)}</span>}
      </div>

      <div className="mt-2 divide-y divide-[rgba(55,53,47,0.08)]">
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

      {error && <p role="alert" className="mt-1 rounded-lg border border-[#fecaca] bg-[#fef2f2] px-3 py-2 text-[12px] text-[#dc2626]">{error}</p>}
      <p className={`mt-1 text-[11px] ${measure.status === 'mismatch' || measure.status === 'imprecise' ? 'text-amber-700' : 'text-[#9b9a97]'}`}>{measureNote(measure)}</p>
    </div>
  )
}
