'use client'

import { useEffect, useState } from 'react'
import { Loader2, Power } from 'lucide-react'
import { getFloridaDateString } from '@/lib/utils'
import { formatHM } from '@/lib/display'
import { formatKeyShort, formatTime12 } from '@/lib/report-format'
import { dutySeconds, type DutyChange } from '@/lib/duty'
import { useDuty } from '@/hooks/useDuty'
import { floridaDateKey } from '../payment/data'
import { DutyCelebration } from './lazy'

// Botón grande de on duty / off duty (Por Hora y Por Pago). Cada cambio abre
// un festejo; si la compañía elegida registra el Trip del día, con la bomba
// de gasolina y el Trip a un toque.

interface DutyButtonProps {
  /** Compañía elegida que registra el Trip del día (null: sin Trip) */
  readonly tripCompany: { readonly name: string } | null
  /** Se guardó una lectura del Trip desde el festejo */
  readonly onChanged?: (message: string) => void
}

export function DutyButton({ tripCompany, onChanged }: DutyButtonProps) {
  const { since, busy, error, toggle } = useDuty(true)
  const [shown, setShown] = useState<{ change: DutyChange; tripCompany: DutyButtonProps['tripCompany'] } | null>(null)
  const [now, setNow] = useState(() => Date.now())

  // El tiempo on duty se pone al día cada medio minuto
  useEffect(() => {
    if (!since) return
    const id = setInterval(() => setNow(Date.now()), 30_000)
    return () => clearInterval(id)
  }, [since])

  if (since === undefined) return <div className="h-[84px] animate-pulse rounded-2xl bg-ink/[0.08]" />

  const onDuty = since !== null
  const today = getFloridaDateString()
  const sinceDay = since ? floridaDateKey(since) : today
  // On duty desde otro día: quizá se le olvidó ponerse off duty
  const stale = onDuty && sinceDay !== today

  const change = async () => {
    const result = await toggle()
    if (!result) return
    setNow(Date.now())
    setShown({ change: result, tripCompany })
  }

  let headline = 'Ponte ON DUTY'
  let detail = 'Toca cuando empieces tu día'
  if (since) {
    headline = stale ? `Desde el ${formatKeyShort(sinceDay)} · ${formatTime12(since)}` : `Desde las ${formatTime12(since)}`
    detail = stale ? '¿Se te olvidó ponerte OFF DUTY? Toca aquí' : `${formatHM(dutySeconds(since, now))} trabajando · toca para OFF DUTY`
  }

  return (
    <div>
      <button
        type="button"
        role="switch"
        aria-checked={onDuty}
        aria-label={onDuty ? 'Estás on duty: toca para ponerte off duty' : 'Estás off duty: toca para ponerte on duty'}
        onClick={change}
        disabled={busy}
        className={`relative flex w-full items-center gap-3 overflow-hidden rounded-2xl px-4 py-3.5 text-left text-white transition-transform active:scale-[0.99] disabled:opacity-90 touch-manipulation ${
          onDuty
            ? 'bg-gradient-to-r from-emerald-500 to-teal-600 shadow-[0_12px_28px_-12px_rgba(16,185,129,0.8)]'
            : 'bg-gradient-to-r from-[#171433] to-[#2d2569] shadow-[0_12px_28px_-14px_rgba(45,37,105,0.9)]'
        }`}
      >
        <span aria-hidden className="absolute inset-y-0 left-0 w-1/3 bg-gradient-to-r from-transparent via-white/15 to-transparent animate-guide-shine" />

        <span className={`relative flex h-11 w-11 flex-shrink-0 items-center justify-center rounded-full ${onDuty ? 'bg-white/20' : 'bg-brand-gradient animate-guide-glow'}`}>
          {onDuty ? (
            <>
              <span aria-hidden className="absolute inset-0 rounded-full bg-white/30 animate-guide-ring" />
              <span className="h-3.5 w-3.5 rounded-full bg-white" />
            </>
          ) : (
            <Power className="h-5 w-5" strokeWidth={2.5} />
          )}
        </span>

        <span className="relative min-w-0 flex-1">
          <span className="flex items-center gap-1.5 text-[11px] font-bold uppercase tracking-wider text-white/70">
            {onDuty ? 'On duty' : 'Off duty'}
            {tripCompany && <span className="rounded-full bg-white/15 px-1.5 py-0.5 text-[10px] font-semibold normal-case tracking-normal text-white">⛽ Trip del día</span>}
          </span>
          <span className="block truncate text-[17px] font-extrabold leading-tight">{headline}</span>
          <span className={`block truncate text-[12px] ${stale ? 'font-semibold text-amber-100' : 'text-white/75'}`}>{detail}</span>
        </span>

        {/* Interruptor */}
        <span className={`relative h-8 w-14 flex-shrink-0 rounded-full transition-colors ${onDuty ? 'bg-white/35' : 'bg-white/15'}`}>
          <span className={`absolute top-1 flex h-6 w-6 items-center justify-center rounded-full bg-white shadow transition-transform ${onDuty ? 'translate-x-7' : 'translate-x-1'}`}>
            {busy && <Loader2 className="h-3.5 w-3.5 animate-spin text-ink-2" />}
          </span>
        </span>
      </button>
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
