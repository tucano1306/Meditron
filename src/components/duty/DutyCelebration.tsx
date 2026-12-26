'use client'

import { useEffect, useState, type ReactNode } from 'react'
import { createPortal } from 'react-dom'
import { CarFront, Check, Clock, Moon, Pause, Play, type LucideIcon } from 'lucide-react'
import { getFloridaDateString } from '@/lib/utils'
import { formatHM } from '@/lib/display'
import { formatKeyShort, formatTime12 } from '@/lib/report-format'
import { addDaysToKey } from '@/lib/date-keys'
import { gallonsLabel } from '@/lib/fuel'
import { dutySeconds, type DutyAction, type DutyChange } from '@/lib/duty'
import { endReading, startReading, type DayMeterSummary, type MeterReading } from '@/lib/trip-meter'
import type { TripReminder } from '@/lib/trip-reminder'
import { floridaDateKey } from '../payment/data'
import { Confetti } from '../guide/Confetti'
import { GUIDE_BACKDROP, GUIDE_DIALOG, GuideCta, GuideRays, GuideSparks } from '../guide/GuideFx'
import { milesLabel, readingLabel } from '../fuel/meter-input'
import { missedDayLabel } from '../fuel/TripReminderCard'
import { TRIP_PLAIN_CHIP, TripReadingCapture, ZERO_READING, type QuickReading } from '../fuel/TripReadingCapture'
import { GasPump } from './GasPump'

// Festejo al ponerse on duty u off duty, al pausar el reloj y al seguir:
// papelitos, rayos, el estado en grande y cuánto estuvo en lo que deja. Al
// empezar o terminar el día, si la compañía registra el Trip del día, la bomba
// de gasolina y el Trip a un toque: al empezar cómo está (en cero o como
// quedó) y al terminar la foto.

interface DutyCelebrationProps {
  readonly change: DutyChange
  /** Compañía elegida que registra el Trip del día (null: sin Trip) */
  readonly tripCompany: { readonly name: string } | null
  /** Se guardó una lectura del Trip */
  readonly onChanged?: (message: string) => void
  readonly onClose: () => void
}

async function getJson<T>(url: string): Promise<T | null> {
  try {
    const json = await fetch(url).then(res => res.json())
    return json.success ? (json.data as T) : null
  } catch {
    return null
  }
}

function Done({ children }: { readonly children: ReactNode }) {
  return (
    <p className="flex items-center gap-2 text-[13px] font-semibold text-emerald-700">
      <span className="flex h-6 w-6 flex-shrink-0 items-center justify-center rounded-full bg-emerald-500 text-white"><Check className="h-3.5 w-3.5" strokeWidth={3} /></span>
      <span className="min-w-0">{children}</span>
    </p>
  )
}

/** Al ponerse on duty: cómo empieza el Trip hoy (antes, la foto que faltó de la jornada anterior) */
function OnDutyTrip({ onChanged }: { readonly onChanged?: (message: string) => void }) {
  const today = getFloridaDateString()
  const [loaded, setLoaded] = useState<{ summary: DayMeterSummary | null; reminder: TripReminder | null } | null>(null)
  /** Lo que faltó de la jornada anterior ya se tomó: hoy puede seguir desde ahí */
  const [carry, setCarry] = useState<MeterReading | null>(null)
  const [done, setDone] = useState<MeterReading | null>(null)
  const [skipMissed, setSkipMissed] = useState(false)

  useEffect(() => {
    let cancelled = false
    void Promise.all([getJson<DayMeterSummary>(`/api/fuel/meter?date=${today}`), getJson<TripReminder | null>('/api/fuel/meter/reminder')])
      .then(([summary, reminder]) => { if (!cancelled) setLoaded({ summary, reminder }) })
    return () => { cancelled = true }
  }, [today])

  if (!loaded) return <div className="h-16 animate-pulse rounded-xl bg-ink/[0.05]" />

  const started = done ?? (loaded.summary ? startReading(loaded.summary.values) : null)
  if (started) return <Done>Trip de hoy: {readingLabel(started)}</Done>

  const missed = loaded.reminder?.kind === 'missed' && !carry && !skipMissed ? loaded.reminder : null
  if (missed) {
    return (
      <div className="space-y-2">
        <p className="text-[13px] font-semibold text-ink">Te faltó la foto del Trip {missedDayLabel(missed.date, today)}: tómala antes de ponerlo en cero.</p>
        <TripReadingCapture
          date={missed.date}
          slot="end"
          extra={<button type="button" onClick={() => setSkipMissed(true)} className={TRIP_PLAIN_CHIP}>Ya lo puse en cero</button>}
          onSaved={reading => {
            setCarry(reading)
            onChanged?.(`Trip guardado · ${readingLabel(reading)}`)
          }}
        />
      </div>
    )
  }

  // Si no se pone en cero, hoy sigue como quedó (la foto de recién o la última del final)
  const previous = loaded.summary?.previous ?? null
  const from = carry ?? (skipMissed ? null : previous?.reading ?? null)
  const fromLabel = carry ? '' : previous && previous.date !== addDaysToKey(today, -1) ? ` el ${formatKeyShort(previous.date)}` : ' ayer'
  const quick: QuickReading[] = [
    ...(from ? [{ key: 'carry', label: `Sigue como quedó${fromLabel}`, reading: from, primary: true }] : []),
    { key: 'zero', label: 'En cero', reading: ZERO_READING, primary: !from },
  ]
  return (
    <div className="space-y-2">
      <p className="text-[13px] font-semibold text-ink">¿Cómo está el Trip al salir?</p>
      <TripReadingCapture
        date={today}
        slot="start"
        quick={quick}
        onSaved={reading => {
          setDone(reading)
          onChanged?.(reading.mpg === null ? 'Trip de hoy en cero' : `Trip de hoy · ${readingLabel(reading)}`)
        }}
      />
    </div>
  )
}

/** Al ponerse off duty: la foto del Trip de la jornada que termina */
function OffDutyTrip({ date, onChanged }: { readonly date: string; readonly onChanged?: (message: string) => void }) {
  const [summary, setSummary] = useState<DayMeterSummary | null>(null)
  const [saved, setSaved] = useState<{ reading: MeterReading; summary: DayMeterSummary } | null>(null)

  useEffect(() => {
    let cancelled = false
    void getJson<DayMeterSummary>(`/api/fuel/meter?date=${date}`).then(data => { if (!cancelled) setSummary(data) })
    return () => { cancelled = true }
  }, [date])

  if (saved) {
    const { measure } = saved.summary
    return (
      <Done>
        {measure.status === 'ok'
          ? `En el día: ${milesLabel(measure.miles)} · ${measure.mpg} mpg · ${gallonsLabel(measure.gallons)}`
          : `Trip guardado · ${readingLabel(saved.reading)}`}
      </Done>
    )
  }

  const end = summary ? endReading(summary.values) : null
  const noStart = summary !== null && startReading(summary.values) === null
  return (
    <div className="space-y-2">
      <p className="text-[13px] font-semibold text-ink">
        Tómale foto al Trip{date !== getFloridaDateString() ? ` del ${formatKeyShort(date)}` : ''} antes de apagar el carro.
      </p>
      {end && <p className="text-[12px] text-ink-2">Ya tiene una foto ({readingLabel(end)}): la nueva la reemplaza.</p>}
      {noStart && <p className="text-[12px] text-amber-700">No anotaste cómo empezó el Trip: complétalo en Gasolina.</p>}
      <TripReadingCapture
        date={date}
        slot="end"
        onSaved={(reading, next) => {
          setSaved({ reading, summary: next })
          onChanged?.(`Trip guardado · ${readingLabel(reading)}`)
        }}
      />
    </div>
  )
}

type Tone = 'on' | 'off' | 'pause'

const SPAN_TONES: Record<Tone, { box: string; label: string }> = {
  on: { box: 'bg-emerald-50 ring-emerald-100', label: 'text-emerald-700' },
  off: { box: 'bg-brand/[0.06] ring-brand/10', label: 'text-brand' },
  pause: { box: 'bg-amber-50 ring-amber-100', label: 'text-amber-700' },
}

interface Span {
  readonly label: string
  readonly seconds: number
  /** "De 6:57 AM a 9:19 AM" */
  readonly range: string
  readonly note?: string | null
}

/** "De X a Y", o desde qué día si empezó otro día */
function rangeLabel(since: string, until: string): string {
  const fromDay = floridaDateKey(since)
  return fromDay === floridaDateKey(until)
    ? `De ${formatTime12(since)} a ${formatTime12(until)}`
    : `Desde el ${formatKeyShort(fromDay)}, ${formatTime12(since)}`
}

/** Cuánto estuvo en lo que deja: on duty al terminar, off duty al volver, en pausa al seguir */
function DutySpan({ tone, span }: { readonly tone: Tone; readonly span: Span }) {
  const colors = SPAN_TONES[tone]
  return (
    <div className={`mt-4 rounded-2xl px-4 py-3 ring-1 ${colors.box}`}>
      <div className={`flex items-center justify-center gap-1.5 text-[12px] font-bold uppercase tracking-wider ${colors.label}`}>
        <Clock className="h-3.5 w-3.5" strokeWidth={2.5} />
        {span.label}
      </div>
      <div className="mt-0.5 text-[30px] font-extrabold leading-tight tabular-nums text-ink">{formatHM(span.seconds)}</div>
      <div className="text-[12px] text-ink-2">{span.range}</div>
      {span.note && <div className="mt-1 text-[12px] font-semibold text-ink">{span.note}</div>}
    </div>
  )
}

interface Look {
  readonly tone: Tone
  readonly tag: string
  readonly header: string
  readonly Icon: LucideIcon
  readonly iconColor: string
  readonly kickerColor: string
  readonly kicker: string
  readonly title: string
  readonly text: string
  readonly cta: string
  readonly confetti: number
  readonly span: Span | null
}

/** Lo que dice el festejo según lo que cambió */
function lookOf(change: DutyChange, action: DutyAction): Look {
  const t = formatTime12
  const pausedNote = change.paused > 0 ? `Sin contar ${formatHM(change.paused)} en pausa` : null
  switch (action) {
    case 'on':
      return {
        tone: 'on', tag: 'On duty', header: 'bg-gradient-to-br from-emerald-500 via-emerald-600 to-teal-700',
        Icon: CarFront, iconColor: 'text-emerald-600', kickerColor: 'text-emerald-600',
        kicker: `On duty · desde las ${t(change.at)}`, title: '¡Estás ON DUTY!',
        text: 'Que tengas un buen día. Cuando termines, ponte OFF DUTY.', cta: '¡A trabajar!', confetti: 36,
        span: change.previousOffSince
          ? { label: 'Estuviste off duty', seconds: dutySeconds(change.previousOffSince, change.at), range: rangeLabel(change.previousOffSince, change.at) }
          : null,
      }
    case 'off':
      return {
        tone: 'off', tag: 'Off duty', header: 'bg-gradient-to-br from-[#1f1b4d] via-[#33287a] to-[#5b3df5]',
        Icon: Moon, iconColor: 'text-[#33287a]', kickerColor: 'text-brand',
        kicker: `Off duty · desde las ${t(change.workEnd)}`, title: '¡Buen trabajo!',
        text: 'Descansa. Cuando vuelvas a trabajar, ponte ON DUTY.', cta: 'Listo', confetti: 24,
        span: change.previousSince
          ? { label: 'Estuviste on duty', seconds: change.worked, range: rangeLabel(change.previousSince, change.workEnd), note: pausedNote }
          : null,
      }
    case 'pause':
      return {
        tone: 'pause', tag: 'En pausa', header: 'bg-gradient-to-br from-amber-500 via-orange-500 to-orange-600',
        Icon: Pause, iconColor: 'text-orange-600', kickerColor: 'text-orange-600',
        kicker: `En pausa · desde las ${t(change.at)}`, title: 'Reloj en pausa',
        text: 'Descansa entre trabajos: este tiempo no cuenta. Cuando salgas al próximo, toca "Seguir trabajando".', cta: 'Listo', confetti: 16,
        span: change.previousSince
          ? { label: 'Llevas trabajando', seconds: change.worked, range: rangeLabel(change.previousSince, change.at), note: pausedNote }
          : null,
      }
    case 'resume':
      return {
        tone: 'on', tag: 'On duty', header: 'bg-gradient-to-br from-emerald-500 via-emerald-600 to-teal-700',
        Icon: Play, iconColor: 'text-emerald-600', kickerColor: 'text-emerald-600',
        kicker: `On duty · de vuelta a las ${t(change.at)}`, title: '¡De vuelta al trabajo!',
        text: 'El reloj sigue desde donde lo dejaste.', cta: '¡A trabajar!', confetti: 30,
        span: change.previousPausedAt
          ? {
              label: 'Estuviste en pausa',
              seconds: dutySeconds(change.previousPausedAt, change.at),
              range: rangeLabel(change.previousPausedAt, change.at),
              note: `Llevas ${formatHM(change.worked)} trabajando`,
            }
          : null,
      }
  }
}

export function DutyCelebration({ change, tripCompany, onChanged, onClose }: DutyCelebrationProps) {
  const action = change.action ?? (change.onDutySince ? 'on' : 'off')
  const look = lookOf(change, action)
  // El Trip va solo al empezar y al terminar el día
  const trip = action === 'on' || action === 'off' ? tripCompany : null
  // La jornada del Trip al terminar es la del día en que se puso on duty
  const tripDate = change.previousSince ? floridaDateKey(change.previousSince) : getFloridaDateString()

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') onClose() }
    document.addEventListener('keydown', onKey)
    return () => document.removeEventListener('keydown', onKey)
  }, [onClose])

  let text = look.text
  if (trip) text = action === 'on' ? `Trip del día con ${trip.name}: anota cómo está antes de salir.` : `Trip del día con ${trip.name}: la foto del final.`
  const { Icon } = look

  return createPortal(
    <dialog open aria-label={look.title} className={GUIDE_DIALOG}>
      <div className={GUIDE_BACKDROP} />
      <Confetti count={look.confetti} />

      <div className="relative w-full max-w-sm animate-guide-pop">
        <div className="max-h-[88dvh] overflow-y-auto rounded-[28px] bg-white shadow-2xl">
          <div className={`keep-light relative flex h-44 items-center justify-center overflow-hidden ${look.header}`}>
            <GuideRays />
            <GuideSparks />
            <span className="absolute left-4 top-4 rounded-full bg-white/20 px-2.5 py-1 text-[11px] font-extrabold uppercase tracking-wider text-white ring-1 ring-white/30">
              {look.tag}
            </span>
            {trip ? (
              <GasPump />
            ) : (
              <span className="relative flex h-24 w-24 items-center justify-center rounded-full bg-white shadow-xl animate-guide-badge">
                <Icon className={`h-11 w-11 ${look.iconColor}`} strokeWidth={2} fill={action === 'pause' || action === 'resume' ? 'currentColor' : 'none'} />
                {action === 'on' && (
                  <span className="absolute -bottom-1 -right-1 flex h-8 w-8 items-center justify-center rounded-full bg-emerald-500 text-white ring-4 ring-white">
                    <Check className="h-4 w-4" strokeWidth={3} />
                  </span>
                )}
              </span>
            )}
          </div>

          <div className="px-6 pb-6 pt-5 text-center">
            <div className={`text-[12px] font-extrabold uppercase tracking-wider ${look.kickerColor}`}>{look.kicker}</div>
            <h2 className="mt-1 text-[24px] font-extrabold leading-tight tracking-tight text-ink">{look.title}</h2>
            <p className="mt-2 text-[14px] leading-relaxed text-ink-2">{text}</p>

            {look.span && <DutySpan tone={look.tone} span={look.span} />}

            {trip && (
              <div className="mt-4 rounded-2xl bg-brand/[0.05] p-3 text-left ring-1 ring-brand/10">
                {action === 'on' ? <OnDutyTrip onChanged={onChanged} /> : <OffDutyTrip date={tripDate} onChanged={onChanged} />}
              </div>
            )}

            <div className="mt-5">
              <GuideCta onClick={onClose}>{look.cta}</GuideCta>
            </div>
          </div>
        </div>
      </div>
    </dialog>,
    document.body,
  )
}
