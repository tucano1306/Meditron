'use client'

import { useState } from 'react'
import { Loader2, Pause, Play, Power } from 'lucide-react'
import { formatDuration, getFloridaDateString } from '@/lib/utils'
import { formatHM } from '@/lib/display'
import { formatKeyShort, formatTime12 } from '@/lib/report-format'
import { dutySeconds, workedSecondsOf, type DutyAction, type DutyChange, type DutyState } from '@/lib/duty'
import { useDuty } from '@/hooks/useDuty'
import { useNow } from '@/hooks/useNow'
import { floridaDateKey } from '../payment/data'
import { DutyCelebration } from './lazy'

// Botón grande de on duty / off duty (Por Hora y Por Pago), con la pausa del
// reloj (en casa entre dos trabajos: el tiempo no cuenta hasta que siga).
// On duty, el tiempo trabajado corre en vivo, segundo a segundo; en pausa se
// queda parado y corre el de la pausa. Cada cambio abre un festejo; al empezar
// o terminar el día, si la compañía elegida registra el Trip del día, con la
// bomba de gasolina y el Trip.

interface DutyButtonProps {
  /** Compañía elegida que registra el Trip del día (null: sin Trip) */
  readonly tripCompany: { readonly name: string } | null
  /** Se guardó una lectura del Trip desde el festejo */
  readonly onChanged?: (message: string) => void
}

/** "Desde las 8:31 AM", o con el día si no es hoy (`word`: "desde" en minúscula, dentro de una frase) */
function sinceLabel(iso: string, today: string, word = 'Desde'): string {
  const day = floridaDateKey(iso)
  return day === today ? `${word} las ${formatTime12(iso)}` : `${word} el ${formatKeyShort(day)} · ${formatTime12(iso)}`
}

/**
 * Lo trabajado on duty sin las pausas, como el cronómetro: "05:12:34",
 * corriendo cada segundo (en pausa no avanza). Solo esto se vuelve a pintar
 * cada segundo, no la tarjeta entera.
 */
function WorkedClock({ state }: { readonly state: DutyState }) {
  const now = useNow(1000)
  return <>{formatDuration(workedSecondsOf(state, now))}</>
}

/** Cuánto lleva la pausa de ahora, corriendo cada segundo: "00:12:34" */
function PauseClock({ since }: { readonly since: string }) {
  const now = useNow(1000)
  return <>{formatDuration(dutySeconds(since, now))}</>
}

/** Colores lisos (estilo «Fintech moderna»): azul de noche fuera de turno,
 *  verde en turno y naranja en pausa; el texto blanco se lee bien en los tres */
const LOOKS = {
  off: 'keep-light bg-[#1e1b4b] shadow-[0_12px_24px_-16px_rgba(30,27,75,0.85)]',
  on: 'keep-light bg-[#047857] shadow-[0_12px_24px_-14px_rgba(4,120,87,0.75)]',
  paused: 'keep-light bg-[#c2410c] shadow-[0_12px_24px_-14px_rgba(194,65,12,0.7)]',
} as const

export function DutyButton({ tripCompany, onChanged }: DutyButtonProps) {
  const { state, busy, error, act } = useDuty(true)
  const [shown, setShown] = useState<{ change: DutyChange; tripCompany: DutyButtonProps['tripCompany'] } | null>(null)
  const since = state?.onDutySince ?? null

  if (!state) return <div className="h-[84px] animate-pulse rounded-2xl bg-ink/[0.08]" />

  const onDuty = since !== null
  const pausedAt = onDuty ? state.pausedAt : null
  const today = getFloridaDateString()
  // On duty desde otro día: quizá se le olvidó ponerse off duty
  const stale = since !== null && floridaDateKey(since) !== today
  const look = pausedAt ? 'paused' : onDuty ? 'on' : 'off'

  const run = async (action: DutyAction) => {
    const result = await act(action)
    if (!result) return
    // Si ya estaba así (otro teléfono), solo se pone al día el botón
    if (result.action) setShown({ change: result, tripCompany })
  }

  let kicker = 'Off duty'
  let detail = 'Toca cuando empieces tu día'
  if (since && pausedAt) {
    kicker = 'En pausa'
    detail = `Parado ${sinceLabel(pausedAt, today, 'desde')}`
  } else if (since) {
    kicker = 'On duty'
    detail = stale ? '¿Se te olvidó ponerte OFF DUTY? Toca aquí' : sinceLabel(since, today)
  }

  return (
    <div>
      <div className={`relative overflow-hidden rounded-2xl text-white ${LOOKS[look]}`}>
        <span aria-hidden className="pointer-events-none absolute inset-y-0 left-0 w-1/3 bg-gradient-to-r from-transparent via-white/15 to-transparent animate-guide-shine" />

        <button
          type="button"
          role="switch"
          aria-checked={onDuty}
          aria-label={onDuty ? `Estás ${pausedAt ? 'en pausa' : 'on duty'}: toca para ponerte off duty` : 'Estás off duty: toca para ponerte on duty'}
          onClick={() => run(onDuty ? 'off' : 'on')}
          disabled={busy !== null}
          className="relative flex w-full items-center gap-3 px-4 py-3.5 text-left transition-transform active:scale-[0.99] disabled:opacity-90 touch-manipulation"
        >
          <span className={`relative flex h-11 w-11 flex-shrink-0 items-center justify-center rounded-full ${onDuty ? 'bg-white/20' : 'bg-brand-gradient animate-guide-glow'}`}>
            {pausedAt && <Pause className="h-5 w-5" strokeWidth={2.5} fill="currentColor" />}
            {onDuty && !pausedAt && (
              <>
                <span aria-hidden className="absolute inset-0 rounded-full bg-white/30 animate-guide-ring" />
                <span className="h-3.5 w-3.5 rounded-full bg-white" />
              </>
            )}
            {!onDuty && <Power className="h-5 w-5" strokeWidth={2.5} />}
          </span>

          <span className="relative min-w-0 flex-1">
            <span className="flex items-center gap-1.5 text-[11px] font-bold uppercase tracking-wider text-white/75">
              {kicker}
              {tripCompany && <span className="rounded-full bg-white/15 px-1.5 py-0.5 text-[10px] font-semibold normal-case tracking-normal text-white">⛽ Trip del día</span>}
            </span>
            {onDuty ? (
              // Lo trabajado, corriendo en vivo (en pausa, parado)
              <span role="timer" className={`my-0.5 block font-mono text-[26px] font-bold leading-none tracking-tight tabular-nums ${pausedAt ? 'text-white/70' : ''}`}>
                <WorkedClock state={state} />
              </span>
            ) : (
              <span className="block truncate text-[17px] font-extrabold leading-tight">Ponte ON DUTY</span>
            )}
            {/* En dos líneas si no cabe (p. ej. el aviso de ayer), sin cortarlo */}
            <span className={`line-clamp-2 text-[12px] leading-snug ${stale && !pausedAt ? 'font-semibold text-amber-100' : 'text-white/80'}`}>{detail}</span>
          </span>

          {/* Interruptor on / off duty */}
          <span className={`relative h-8 w-14 flex-shrink-0 rounded-full transition-colors ${onDuty ? 'bg-white/35' : 'bg-white/15'}`}>
            <span className={`absolute top-1 flex h-6 w-6 items-center justify-center rounded-full bg-white shadow transition-transform ${onDuty ? 'translate-x-7' : 'translate-x-1'}`}>
              {(busy === 'on' || busy === 'off') && <Loader2 className="h-3.5 w-3.5 animate-spin text-ink-2" />}
            </span>
          </span>
        </button>

        {/* Pausa del reloj: solo on duty */}
        {onDuty && (
          <div className="relative flex items-center gap-3 border-t border-white/15 px-4 py-2.5">
            <button
              type="button"
              onClick={() => run(pausedAt ? 'resume' : 'pause')}
              disabled={busy !== null}
              className={`inline-flex flex-shrink-0 items-center gap-1.5 rounded-full px-3.5 py-2 text-[13px] font-bold transition-transform active:scale-95 disabled:opacity-80 touch-manipulation ${
                pausedAt ? 'bg-white text-orange-700 shadow-md' : 'bg-white/20 text-white ring-1 ring-white/30'
              }`}
            >
              {busy === 'pause' || busy === 'resume' ? (
                <Loader2 className="h-4 w-4 animate-spin" />
              ) : pausedAt ? (
                <Play className="h-4 w-4" strokeWidth={2.5} fill="currentColor" />
              ) : (
                <Pause className="h-4 w-4" strokeWidth={2.5} fill="currentColor" />
              )}
              {pausedAt ? 'Seguir trabajando' : 'Pausar el reloj'}
            </button>
            <span className="min-w-0 flex-1 truncate text-right text-[12px] text-white/80">
              {pausedAt && <><span role="timer" className="font-mono font-semibold tabular-nums text-white"><PauseClock since={pausedAt} /></span> en pausa</>}
              {!pausedAt && (state.pausedSeconds > 0 ? `${formatHM(state.pausedSeconds)} en pausa hoy` : '¿En casa entre trabajos?')}
            </span>
          </div>
        )}
      </div>
      {error && <p role="alert" className="mt-2 rounded-lg border border-[#fecaca] bg-[#fef2f2] px-3 py-2 text-[12px] text-[#dc2626]">{error}</p>}

      {shown && (
        <DutyCelebration
          change={shown.change}
          tripCompany={shown.tripCompany}
          onChanged={onChanged}
          onClose={() => setShown(null)}
        />
      )}
    </div>
  )
}
